//go:build windows

package services

import (
	"os/exec"
	"syscall"
)

// hideConsoleWindow prevents a flashing black CMD window when a Windows GUI app spawns CLI tools.
func hideConsoleWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: 0x08000000, // CREATE_NO_WINDOW
	}
}
