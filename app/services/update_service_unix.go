//go:build !windows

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

	if strings.HasSuffix(lower, ".tar.gz") {
		exePath, err := os.Executable()
		if err != nil {
			return err
		}
		exePath, _ = filepath.Abs(exePath)
		script := fmt.Sprintf(
			`sleep 1; TMP="$(mktemp -d)"; tar -xzf %q -C "$TMP"; `+
				`BIN="$(find "$TMP" -type f -name 'ngun-x' | head -n 1)"; `+
				`if [ -n "$BIN" ]; then cp -f "$BIN" %q && chmod +x %q; fi; `+
				`rm -rf "$TMP"; nohup %q >/dev/null 2>&1 &`,
			absPath, exePath, exePath, exePath,
		)
		cmd := exec.Command("sh", "-c", script)
		prepareDetachedProcess(cmd)
		return cmd.Start()
	}

	// For .deb / .rpm packages, hand off to the desktop software installer
	cmd := exec.Command("xdg-open", absPath)
	prepareDetachedProcess(cmd)
	return cmd.Start()
}
