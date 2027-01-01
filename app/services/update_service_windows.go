//go:build windows

package services

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func launchPlatformUpdateInstaller(filePath string) error {
	absPath, err := filepath.Abs(filePath)
	if err != nil {
		absPath = filePath
	}
	lower := strings.ToLower(absPath)

	// 1. NSIS Setup .exe: wait briefly for NGUN-X to exit so ngun-x.exe is unlocked, then launch Setup GUI
	if strings.HasSuffix(lower, ".exe") {
		escaped := strings.ReplaceAll(absPath, "'", "''")
		script := fmt.Sprintf("Start-Sleep -Milliseconds 900; Start-Process -FilePath '%s'", escaped)
		cmd := exec.Command("powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-Command", script)
		prepareDetachedProcess(cmd)
		return cmd.Start()
	}

	// 2. Portable .zip fallback: wait for exit, extract ngun-x.exe over current install dir, and relaunch
	if strings.HasSuffix(lower, ".zip") {
		exePath, err := os.Executable()
		if err != nil {
			return err
		}
		installDir := filepath.Dir(exePath)
		escZip := strings.ReplaceAll(absPath, "'", "''")
		escDir := strings.ReplaceAll(installDir, "'", "''")
		escExe := strings.ReplaceAll(exePath, "'", "''")
		script := fmt.Sprintf(
			"Start-Sleep -Milliseconds 1200; "+
				"$tmp = Join-Path $env:TEMP ('ngunx-upd-' + [guid]::NewGuid().ToString('N')); "+
				"Expand-Archive -Path '%s' -DestinationPath $tmp -Force; "+
				"$found = Get-ChildItem -Path $tmp -Filter 'ngun-x.exe' -Recurse | Select-Object -First 1; "+
				"if ($found) { Copy-Item -Path (Join-Path $found.DirectoryName '*') -Destination '%s' -Recurse -Force }; "+
				"Remove-Item -Path $tmp -Recurse -Force -ErrorAction SilentlyContinue; "+
				"Start-Process -FilePath '%s'",
			escZip, escDir, escExe,
		)
		cmd := exec.Command("powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-Command", script)
		prepareDetachedProcess(cmd)
		return cmd.Start()
	}

	return fmt.Errorf("format installer tidak didukung: %s", filepath.Base(absPath))
}
