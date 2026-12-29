//go:build !windows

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
	if runtime.GOOS == "darwin" {
		return exec.Command("open", targetPath).Start()
	}
	return exec.Command("xdg-open", targetPath).Start()
}

// OpenFolder opens the containing folder and highlights the file when supported.
func OpenFolder(targetPath string) error {
	dir := filepath.Dir(targetPath)
	if runtime.GOOS == "darwin" {
		return exec.Command("open", "-R", targetPath).Start()
	}
	return exec.Command("xdg-open", dir).Start()
}
