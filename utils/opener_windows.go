//go:build windows

package utils

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

// OpenFile opens a downloaded file using the operating system's default application.
func OpenFile(targetPath string) error {
	cleanPath, err := filepath.Abs(filepath.Clean(targetPath))
	if err != nil {
		cleanPath = filepath.Clean(targetPath)
	}
	if _, err := os.Stat(cleanPath); err != nil {
		return fmt.Errorf("file not found: %w", err)
	}
	cmd := exec.Command("cmd", "/c", "start", "", cleanPath)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Start()
}

// OpenFolder opens the exact containing folder in Windows Explorer and selects the file.
// Uses raw CmdLine so `/select,` stays outside quotes even when the path contains spaces.
func OpenFolder(targetPath string) error {
	cleanPath, err := filepath.Abs(filepath.Clean(targetPath))
	if err != nil {
		cleanPath = filepath.Clean(targetPath)
	}

	if info, err := os.Stat(cleanPath); err == nil && !info.IsDir() {
		safe := strings.ReplaceAll(cleanPath, `"`, "")
		cmd := exec.Command("explorer.exe")
		cmd.SysProcAttr = &syscall.SysProcAttr{
			CmdLine: fmt.Sprintf(`explorer.exe /select,"%s"`, safe),
		}
		return cmd.Start()
	}

	dir := cleanPath
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		dir = filepath.Dir(cleanPath)
	}
	if _, err := os.Stat(dir); err != nil {
		return fmt.Errorf("folder not found: %w", err)
	}
	return exec.Command("explorer.exe", dir).Start()
}
