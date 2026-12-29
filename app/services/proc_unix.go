//go:build !windows

package services

import "os/exec"

func hideConsoleWindow(_ *exec.Cmd) {}
