//go:build !windows

package services

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"syscall"
)

func prepareDetachedProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		Setsid: true,
	}
}

func registerNativeManifestsOS(_ string, chromeJSON, firefoxJSON []byte) error {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return err
	}

	var chromiumDirs []string
	var firefoxDir string

	if runtime.GOOS == "darwin" {
		chromiumDirs = []string{
			filepath.Join(home, "Library", "Application Support", "Google", "Chrome", "NativeMessagingHosts"),
			filepath.Join(home, "Library", "Application Support", "Microsoft Edge", "NativeMessagingHosts"),
			filepath.Join(home, "Library", "Application Support", "BraveSoftware", "Brave-Browser", "NativeMessagingHosts"),
		}
		firefoxDir = filepath.Join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts")
	} else {
		chromiumDirs = []string{
			filepath.Join(home, ".config", "google-chrome", "NativeMessagingHosts"),
			filepath.Join(home, ".config", "chromium", "NativeMessagingHosts"),
			filepath.Join(home, ".config", "microsoft-edge", "NativeMessagingHosts"),
			filepath.Join(home, ".config", "BraveSoftware", "Brave-Browser", "NativeMessagingHosts"),
		}
		firefoxDir = filepath.Join(home, ".mozilla", "native-messaging-hosts")
	}

	for _, dir := range chromiumDirs {
		if err := os.MkdirAll(dir, 0o755); err == nil {
			_ = os.WriteFile(filepath.Join(dir, NativeHostName+".json"), chromeJSON, 0o644)
		}
	}
	if err := os.MkdirAll(firefoxDir, 0o755); err == nil {
		_ = os.WriteFile(filepath.Join(firefoxDir, NativeHostName+".json"), firefoxJSON, 0o644)
	}
	return nil
}
