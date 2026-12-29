package services

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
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
	lastError   string
}

// NewMediaToolService constructs a MediaToolService.
func NewMediaToolService(dataDir string, events *EventBus) *MediaToolService {
	return &MediaToolService{
		dataDir: dataDir,
		client:  &http.Client{Timeout: 5 * time.Minute},
		events:  events,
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

	// 1. Portable / bundled beside ngun-x.exe
	if exePath, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exePath)
		candidates = append(candidates,
			filepath.Join(exeDir, fileName),
			filepath.Join(exeDir, "bin", fileName),
		)
	}

	// 2. Managed <DataDir>/bin directory
	if s.dataDir != "" {
		candidates = append(candidates, filepath.Join(s.BinDir(), fileName))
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

// EnsureYtDlpAsync warms up yt-dlp in the background on app startup if missing.
func (s *MediaToolService) EnsureYtDlpAsync() {
	if s.FindYtDlp() != "" {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		_, _ = s.EnsureYtDlp(ctx)
	}()
}

// EnsureYtDlp returns a usable yt-dlp binary path, downloading the official release
// into <DataDir>/bin if not already present on this machine.
func (s *MediaToolService) EnsureYtDlp(ctx context.Context) (string, error) {
	if existing := s.FindYtDlp(); existing != "" {
		return existing, nil
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	// Double-check after acquiring lock in case another goroutine finished downloading
	if existing := s.FindYtDlp(); existing != "" {
		return existing, nil
	}

	downloadURL, fileName, err := ytDlpReleaseAsset()
	if err != nil {
		s.lastError = err.Error()
		return "", err
	}

	if err := os.MkdirAll(s.BinDir(), 0o755); err != nil {
		s.lastError = err.Error()
		return "", fmt.Errorf("create media bin dir: %w", err)
	}

	s.downloading = true
	s.lastError = ""
	s.emitStatusLocked()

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
		s.downloading = false
		s.lastError = dlErr.Error()
		s.emitStatusLocked()
		return "", dlErr
	}

	s.downloading = false
	s.lastError = ""
	s.emitStatusLocked()
	return destPath, nil
}

// UpdateYtDlp forces a fresh download/update of the managed yt-dlp binary.
func (s *MediaToolService) UpdateYtDlp(ctx context.Context) (string, error) {
	downloadURL, fileName, err := ytDlpReleaseAsset()
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	if err := os.MkdirAll(s.BinDir(), 0o755); err != nil {
		return "", err
	}
	s.downloading = true
	s.lastError = ""
	s.emitStatusLocked()

	destPath := filepath.Join(s.BinDir(), fileName)
	tmpPath := destPath + ".tmp"

	if err := s.downloadBinary(ctx, downloadURL, tmpPath); err != nil {
		_ = os.Remove(tmpPath)
		s.downloading = false
		s.lastError = err.Error()
		s.emitStatusLocked()
		return "", err
	}
	if runtime.GOOS != "windows" {
		_ = os.Chmod(tmpPath, 0o755)
	}
	if _, err := os.Stat(destPath); err == nil {
		_ = os.Remove(destPath)
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		_ = os.Remove(tmpPath)
		s.downloading = false
		s.lastError = err.Error()
		s.emitStatusLocked()
		return "", err
	}

	s.downloading = false
	s.lastError = ""
	s.emitStatusLocked()
	return destPath, nil
}

func (s *MediaToolService) emitStatusLocked() {
	if s.events == nil {
		return
	}
	ytPath := s.FindYtDlp()
	ffPath := s.FindFFmpeg()
	s.events.Emit("mediatool:status", MediaToolStatus{
		YtDlpReady:       ytPath != "",
		YtDlpPath:        ytPath,
		YtDlpDownloading: s.downloading,
		FFmpegReady:      ffPath != "",
		FFmpegPath:       ffPath,
		LastError:        s.lastError,
	})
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
