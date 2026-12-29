package services

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const (
	NativeHostName     = "com.ngunx.bridge"
	ChromeExtensionID  = "nenjkjnecookmgfcmnplbapojpbfljfa"
	FirefoxExtensionID = "ngunx-bridge@ngunx.local"
	DefaultBridgeURL   = "http://127.0.0.1:45890"
)

// IsNativeMessagingInvocation detects whether NGUN-X was launched by Chrome/Edge/Brave/Firefox
// as a Native Messaging host (via --native-host, chrome-extension:// origin arg, or manifest path arg).
func IsNativeMessagingInvocation(args []string) bool {
	for _, arg := range args[1:] {
		lower := strings.ToLower(strings.TrimSpace(arg))
		if lower == "--native-host" ||
			strings.HasPrefix(lower, "chrome-extension://") ||
			strings.Contains(lower, NativeHostName) ||
			lower == FirefoxExtensionID {
			return true
		}
	}
	return false
}

// IsRegisterNativeHostInvocation detects whether NGUN-X was invoked solely to register
// Chrome/Edge/Brave/Firefox Native Messaging manifests (e.g. from the Windows installer).
func IsRegisterNativeHostInvocation(args []string) bool {
	for _, arg := range args[1:] {
		if strings.EqualFold(strings.TrimSpace(arg), "--register-native-host") {
			return true
		}
	}
	return false
}

// IsBridgeHealthy checks if an existing NGUN-X instance is actively serving the Localhost Bridge.
func IsBridgeHealthy(bridgeBase string) bool {
	if bridgeBase == "" {
		bridgeBase = DefaultBridgeURL
	}
	client := &http.Client{Timeout: 700 * time.Millisecond}
	resp, err := client.Get(strings.TrimRight(bridgeBase, "/") + "/api/v1/health")
	if err != nil {
		return false
	}
	_ = resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

// WakeExistingMainWindow asks an already-running NGUN-X instance (e.g. silent background daemon)
// to show and bring its main window to the foreground.
func WakeExistingMainWindow(bridgeBase string) bool {
	if bridgeBase == "" {
		bridgeBase = DefaultBridgeURL
	}
	client := &http.Client{Timeout: 1200 * time.Millisecond}
	resp, err := client.Post(strings.TrimRight(bridgeBase, "/")+"/api/v1/windows/show-main", "application/json", strings.NewReader("{}"))
	if err != nil {
		return false
	}
	_ = resp.Body.Close()
	return resp.StatusCode >= 200 && resp.StatusCode < 300
}

// RunNativeMessagingHost handles a Chrome/Firefox Native Messaging stdio exchange,
// starting NGUN-X silently in the background (without showing the main window) if not running.
func RunNativeMessagingHost() error {
	return runNativeMessagingHostIO(os.Stdin, os.Stdout, DefaultBridgeURL, spawnHiddenBackgroundApp)
}

func runNativeMessagingHostIO(
	in io.Reader,
	out io.Writer,
	bridgeBase string,
	spawnFn func() error,
) error {
	// Read 4-byte little-endian length prefix + JSON payload from browser
	var msgLen uint32
	if err := binary.Read(in, binary.LittleEndian, &msgLen); err != nil {
		return err
	}
	if msgLen == 0 || msgLen > 1024*1024 {
		return writeNativeMessage(out, map[string]any{"ok": false, "error": "invalid native message size"})
	}
	raw := make([]byte, msgLen)
	if _, err := io.ReadFull(in, raw); err != nil {
		return err
	}

	if !IsBridgeHealthy(bridgeBase) {
		if err := spawnFn(); err != nil {
			return writeNativeMessage(out, map[string]any{"ok": false, "error": err.Error()})
		}
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			if IsBridgeHealthy(bridgeBase) {
				break
			}
			time.Sleep(120 * time.Millisecond)
		}
	}

	if !IsBridgeHealthy(bridgeBase) {
		return writeNativeMessage(out, map[string]any{
			"ok":    false,
			"error": "NGUN-X background bridge did not start in time",
		})
	}

	return writeNativeMessage(out, map[string]any{
		"ok":     true,
		"bridge": strings.TrimPrefix(strings.TrimPrefix(bridgeBase, "http://"), "https://"),
	})
}

func writeNativeMessage(w io.Writer, payload any) error {
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	if err := binary.Write(w, binary.LittleEndian, uint32(len(data))); err != nil {
		return err
	}
	_, err = w.Write(data)
	return err
}

func spawnHiddenBackgroundApp() error {
	exePath, err := resolvePermanentExecutable()
	if err != nil {
		return err
	}
	cmd := exec.Command(exePath)
	// Do NOT inherit stdio pipes from Chrome/Firefox so the browser sees EOF immediately when host exits
	cmd.Stdin = nil
	cmd.Stdout = nil
	cmd.Stderr = nil

	env := make([]string, 0, len(os.Environ())+1)
	for _, kv := range os.Environ() {
		lower := strings.ToLower(kv)
		if strings.HasPrefix(lower, "ngunx_window_") || strings.HasPrefix(lower, "ngunx_start_hidden=") {
			continue
		}
		env = append(env, kv)
	}
	env = append(env, "NGUNX_START_HIDDEN=1")
	cmd.Env = env
	prepareDetachedProcess(cmd)
	return cmd.Start()
}

func resolvePermanentExecutable() (string, error) {
	exePath, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("resolve executable: %w", err)
	}
	exePath, _ = filepath.Abs(exePath)

	// If launched from `wails dev` (ngun-x-dev.exe), prefer sibling production ngun-x.exe if present
	base := strings.ToLower(filepath.Base(exePath))
	if strings.Contains(base, "-dev") {
		prodName := strings.Replace(filepath.Base(exePath), "-dev", "", 1)
		prodPath := filepath.Join(filepath.Dir(exePath), prodName)
		if info, statErr := os.Stat(prodPath); statErr == nil && !info.IsDir() {
			return prodPath, nil
		}
	}
	return exePath, nil
}

// RegisterNativeMessagingHosts writes Chrome/Edge/Brave and Firefox Native Messaging manifests
// pointing to the current NGUN-X binary so extensions can auto-launch NGUN-X hidden on demand.
func RegisterNativeMessagingHosts(dataDir string) error {
	exePath, err := resolvePermanentExecutable()
	if err != nil {
		return err
	}
	// Never overwrite registration with transient `go test` / `go-build` binaries
	lowerExe := strings.ToLower(exePath)
	if strings.Contains(lowerExe, "go-build") || strings.HasSuffix(lowerExe, ".test.exe") || strings.HasSuffix(lowerExe, ".test") {
		return nil
	}

	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return err
	}

	chromeManifest := map[string]any{
		"name":        NativeHostName,
		"description": "NGUN-X Download Manager Native Bridge Host",
		"path":        exePath,
		"type":        "stdio",
		"allowed_origins": []string{
			fmt.Sprintf("chrome-extension://%s/", ChromeExtensionID),
		},
	}
	firefoxManifest := map[string]any{
		"name":        NativeHostName,
		"description": "NGUN-X Download Manager Native Bridge Host",
		"path":        exePath,
		"type":        "stdio",
		"allowed_extensions": []string{
			FirefoxExtensionID,
		},
	}

	chromeBytes, err := json.MarshalIndent(chromeManifest, "", "  ")
	if err != nil {
		return err
	}
	firefoxBytes, err := json.MarshalIndent(firefoxManifest, "", "  ")
	if err != nil {
		return err
	}

	return registerNativeManifestsOS(dataDir, chromeBytes, firefoxBytes)
}
