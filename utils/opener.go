package utils

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

// OpenFile opens a downloaded file using the operating system's default application.
func OpenFile(targetPath string) error {
	if _, err := os.Stat(targetPath); err != nil {
		return fmt.Errorf("file not found: %w", err)
	}
	switch runtime.GOOS {
	case "windows":
		return exec.Command("cmd", "/c", "start", "", targetPath).Start()
	case "darwin":
		return exec.Command("open", targetPath).Start()
	default:
		return exec.Command("xdg-open", targetPath).Start()
	}
}

// OpenFolder opens the containing folder and highlights the file when supported.
func OpenFolder(targetPath string) error {
	dir := filepath.Dir(targetPath)
	switch runtime.GOOS {
	case "windows":
		if _, err := os.Stat(targetPath); err == nil {
			return exec.Command("explorer", "/select,"+targetPath).Start()
		}
		return exec.Command("explorer", dir).Start()
	case "darwin":
		return exec.Command("open", "-R", targetPath).Start()
	default:
		return exec.Command("xdg-open", dir).Start()
	}
}
