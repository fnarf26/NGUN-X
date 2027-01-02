package services

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// MediaToolStatus reports readiness of embedded/auto-provisioned video helper binaries.
type MediaToolStatus struct {
	YtDlpReady       bool   `json:"ytDlpReady"`
	YtDlpPath        string `json:"ytDlpPath"`
	YtDlpDownloading bool   `json:"ytDlpDownloading"`
	FFmpegReady      bool   `json:"ffmpegReady"`
	FFmpegPath       string `json:"ffmpegPath"`
	LastError        string `json:"lastError,omitempty"`
}

// MediaToolService locates or automatically provisions yt-dlp so NGUN-X works on
// any fresh Windows or Linux PC without requiring manual terminal commands.
type MediaToolService struct {
	dataDir string
	client  *http.Client
	events  *EventBus

	mu          sync.Mutex
	downloading bool
	doneCh      chan struct{}
	lastError   string
}

// NewMediaToolService constructs a MediaToolService.
func NewMediaToolService(dataDir string, events *EventBus) *MediaToolService {
	transport := &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   15 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		TLSHandshakeTimeout:   15 * time.Second,
		ResponseHeaderTimeout: 25 * time.Second,
		IdleConnTimeout:       60 * time.Second,
	}
	return &MediaToolService{
		dataDir: dataDir,
		client: &http.Client{
			Transport: transport,
			Timeout:   90 * time.Second,
		},
		events: events,
	}
}

// BinDir returns the managed binary directory inside NGUN-X's user data folder.
func (s *MediaToolService) BinDir() string {
	return filepath.Join(s.dataDir, "bin")
}

// FindYtDlp searches executable dir, managed bin dir, WinGet Links (Windows), and PATH.
func (s *MediaToolService) FindYtDlp() string {
	name := "yt-dlp"
	if runtime.GOOS == "windows" {
		name = "yt-dlp.exe"
	}
	return s.findTool(name, "yt-dlp")
}

// FindFFmpeg searches executable dir, managed bin dir, WinGet Links (Windows), and PATH.
func (s *MediaToolService) FindFFmpeg() string {
	name := "ffmpeg"
	if runtime.GOOS == "windows" {
		name = "ffmpeg.exe"
	}
	return s.findTool(name, "ffmpeg")
}

func (s *MediaToolService) findTool(fileName, cmdName string) string {
	var candidates []string

	// 1. Managed <DataDir>/bin directory first so user-triggered updates take precedence
	// over older bundled binaries shipped beside ngun-x.exe.
	if s.dataDir != "" {
		candidates = append(candidates, filepath.Join(s.BinDir(), fileName))
	}

	// 2. Linux package bundled directory BEFORE /usr/bin (so bundled yt-dlp beats outdated distro /usr/bin/yt-dlp)
	if runtime.GOOS == "linux" {
		candidates = append(candidates, filepath.Join("/usr/share/ngun-x/bin", fileName))
	}

	// 3. Portable / bundled beside ngun-x executable
	if exePath, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exePath)
		candidates = append(candidates,
			filepath.Join(exeDir, fileName),
			filepath.Join(exeDir, "bin", fileName),
		)
	}

	// 3. Windows WinGet Links directory (available immediately without shell restart)
	if runtime.GOOS == "windows" {
		if localAppData := os.Getenv("LOCALAPPDATA"); localAppData != "" {
			candidates = append(candidates, filepath.Join(localAppData, "Microsoft", "WinGet", "Links", fileName))
		}
	}

	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			return c
		}
	}

	// 4. Standard system PATH
	if p, err := exec.LookPath(cmdName); err == nil {
		return p
	}
	return ""
}

// Status returns the current availability of yt-dlp and ffmpeg.
func (s *MediaToolService) Status() MediaToolStatus {
	s.mu.Lock()
	dl := s.downloading
	lastErr := s.lastError
	s.mu.Unlock()

	ytPath := s.FindYtDlp()
	ffPath := s.FindFFmpeg()
	return MediaToolStatus{
		YtDlpReady:       ytPath != "",
		YtDlpPath:        ytPath,
		YtDlpDownloading: dl,
		FFmpegReady:      ffPath != "",
		FFmpegPath:       ffPath,
		LastError:        lastErr,
	}
}

// isManagedPath reports whether p resides inside NGUN-X's managed <DataDir>/bin folder.
func (s *MediaToolService) isManagedPath(p string) bool {
	if s.dataDir == "" || p == "" {
		return false
	}
	cleanBin := filepath.Clean(s.BinDir())
	cleanP := filepath.Clean(p)
	return strings.HasPrefix(strings.ToLower(cleanP), strings.ToLower(cleanBin+string(os.PathSeparator)))
}

// isYtDlpVersionStale returns true when a YYYY.MM.DD yt-dlp version string is older than 90 days
// (common for distro-packaged /usr/bin/yt-dlp on Linux Mint / Ubuntu / Fedora).
func isYtDlpVersionStale(ver string, now time.Time) bool {
	ver = strings.TrimSpace(ver)
	if ver == "" {
		return false
	}
	// Strip suffixes like "2024.04.09.232945" or "2024.04.09-1"
	parts := strings.Split(ver, ".")
	if len(parts) < 3 {
		return false
	}
	day := parts[2]
	if dash := strings.IndexAny(day, "-_ "); dash >= 0 {
		day = day[:dash]
	}
	parsed, err := time.Parse("2006.01.02", fmt.Sprintf("%s.%s.%s", parts[0], parts[1], day))
	if err != nil {
		return false
	}
	return now.Sub(parsed) > 90*24*time.Hour
}

// EnsureYtDlpAsync warms up yt-dlp in the background on app startup if missing, or upgrades
// outdated distro-packaged /usr/bin/yt-dlp into NGUN-X's managed bin dir on Linux.
func (s *MediaToolService) EnsureYtDlpAsync() {
	existing := s.FindYtDlp()
	if existing != "" {
		if s.isManagedPath(existing) || strings.HasPrefix(filepath.Clean(existing), "/usr/share/ngun-x/bin") {
			return
		}
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
			defer cancel()
			ver := s.localYtDlpVersion(ctx, existing)
			if isYtDlpVersionStale(ver, time.Now()) {
				_, _ = s.downloadOrUpdateYtDlp(ctx, true)
			}
		}()
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		_, _ = s.EnsureYtDlp(ctx)
	}()
}

// EnsureYtDlp returns a usable yt-dlp binary path, downloading the official release
// into <DataDir>/bin if not already present on this machine. If a background download
// is already running, it waits for completion instead of failing immediately.
func (s *MediaToolService) EnsureYtDlp(ctx context.Context) (string, error) {
	if existing := s.FindYtDlp(); existing != "" {
		return existing, nil
	}
	return s.downloadOrUpdateYtDlp(ctx, false)
}

// UpdateYtDlp checks whether a newer official yt-dlp release exists and updates the
// managed binary only when needed (avoiding slow redundant 18 MB downloads).
func (s *MediaToolService) UpdateYtDlp(ctx context.Context) (string, error) {
	return s.downloadOrUpdateYtDlp(ctx, true)
}

func (s *MediaToolService) downloadOrUpdateYtDlp(ctx context.Context, forceCheck bool) (string, error) {
	downloadURL, fileName, err := ytDlpReleaseAsset()
	if err != nil {
		return "", err
	}

	// Acquire lock ONLY to check/set downloading state — never hold s.mu across network I/O
	// so Status() and Options UI remain instant and never deadlock.
	s.mu.Lock()
	if s.downloading {
		waitCh := s.doneCh
		s.mu.Unlock()
		if !forceCheck && waitCh != nil {
			select {
			case <-waitCh:
				if existing := s.FindYtDlp(); existing != "" {
					return existing, nil
				}
				s.mu.Lock()
				lastErr := s.lastError
				s.mu.Unlock()
				if lastErr != "" {
					return "", fmt.Errorf("%s", lastErr)
				}
			case <-ctx.Done():
				return "", ctx.Err()
			}
		}
		return s.FindYtDlp(), fmt.Errorf("yt-dlp update is already in progress")
	}
	if !forceCheck {
		if existing := s.FindYtDlp(); existing != "" {
			s.mu.Unlock()
			return existing, nil
		}
	}
	s.downloading = true
	doneCh := make(chan struct{})
	s.doneCh = doneCh
	s.lastError = ""
	s.mu.Unlock()
	s.emitStatus()

	finish := func(dlErr error) {
		s.mu.Lock()
		s.downloading = false
		if s.doneCh == doneCh {
			close(doneCh)
			s.doneCh = nil
		}
		if dlErr != nil {
			s.lastError = dlErr.Error()
		} else {
			s.lastError = ""
		}
		s.mu.Unlock()
		s.emitStatus()
	}

	// Fast version check when updating an existing managed yt-dlp: if already on latest tag, return in ~1s.
	if forceCheck {
		if existing := s.FindYtDlp(); existing != "" && s.isManagedPath(existing) {
			if localVer := s.localYtDlpVersion(ctx, existing); localVer != "" {
				if latestTag, tagErr := s.fetchLatestYtDlpTag(ctx); tagErr == nil && latestTag != "" && strings.EqualFold(localVer, latestTag) {
					finish(nil)
					return existing, nil
				}
			}
		}
	}

	if err := os.MkdirAll(s.BinDir(), 0o755); err != nil {
		wrapped := fmt.Errorf("create media bin dir: %w", err)
		finish(wrapped)
		return "", wrapped
	}

	destPath := filepath.Join(s.BinDir(), fileName)
	tmpPath := destPath + ".tmp"

	dlErr := s.downloadBinary(ctx, downloadURL, tmpPath)
	if dlErr == nil {
		if runtime.GOOS != "windows" {
			_ = os.Chmod(tmpPath, 0o755)
		}
		if _, err := os.Stat(destPath); err == nil {
			_ = os.Remove(destPath)
		}
		if err := os.Rename(tmpPath, destPath); err != nil {
			dlErr = fmt.Errorf("install yt-dlp binary: %w", err)
		}
	}
	if dlErr != nil {
		_ = os.Remove(tmpPath)
		finish(dlErr)
		return "", dlErr
	}

	finish(nil)
	return destPath, nil
}

func (s *MediaToolService) localYtDlpVersion(ctx context.Context, bin string) string {
	vCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(vCtx, bin, "--version")
	cmd.WaitDelay = 1 * time.Second
	hideConsoleWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func (s *MediaToolService) fetchLatestYtDlpTag(ctx context.Context) (string, error) {
	checkCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	checkClient := &http.Client{
		Transport: s.client.Transport,
		Timeout:   12 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	req, err := http.NewRequestWithContext(checkCtx, http.MethodHead, "https://github.com/yt-dlp/yt-dlp/releases/latest", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "NGUN-X/1.0")
	resp, err := checkClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	loc := resp.Header.Get("Location")
	if idx := strings.LastIndex(loc, "/tag/"); idx >= 0 {
		return strings.TrimSpace(loc[idx+5:]), nil
	}
	return "", fmt.Errorf("latest tag not found (HTTP %d)", resp.StatusCode)
}

func (s *MediaToolService) emitStatus() {
	if s.events == nil {
		return
	}
	s.events.Emit("mediatool:status", s.Status())
}

func (s *MediaToolService) downloadBinary(ctx context.Context, url, destPath string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "NGUN-X/1.0")

	resp, err := s.client.Do(req)
	if err != nil {
		return fmt.Errorf("download yt-dlp: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("download yt-dlp HTTP %d", resp.StatusCode)
	}

	out, err := os.Create(destPath)
	if err != nil {
		return fmt.Errorf("create temp yt-dlp file: %w", err)
	}

	buf := make([]byte, 64*1024)
	if _, err := io.CopyBuffer(out, resp.Body, buf); err != nil {
		_ = out.Close()
		return fmt.Errorf("write yt-dlp binary: %w", err)
	}
	if err := out.Sync(); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

func ytDlpReleaseAsset() (downloadURL, localName string, err error) {
	const base = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/"
	switch runtime.GOOS {
	case "windows":
		if runtime.GOARCH == "arm64" {
			return base + "yt-dlp_arm64.exe", "yt-dlp.exe", nil
		}
		return base + "yt-dlp.exe", "yt-dlp.exe", nil
	case "linux":
		if runtime.GOARCH == "arm64" {
			return base + "yt-dlp_linux_aarch64", "yt-dlp", nil
		}
		return base + "yt-dlp_linux", "yt-dlp", nil
	case "darwin":
		return base + "yt-dlp_macos", "yt-dlp", nil
	default:
		return "", "", fmt.Errorf("unsupported OS %s for auto-provisioning yt-dlp", runtime.GOOS)
	}
}
