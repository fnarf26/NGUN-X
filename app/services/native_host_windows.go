//go:build windows

package services

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

const (
	winDetachedProcess        = 0x00000008
	winCreateNewProcessGroup  = 0x00000200
)

func prepareDetachedProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: winDetachedProcess | winCreateNewProcessGroup,
	}
}

func registerNativeManifestsOS(dataDir string, chromeJSON, firefoxJSON []byte) error {
	chromePath := filepath.Join(dataDir, NativeHostName+".chrome.json")
	firefoxPath := filepath.Join(dataDir, NativeHostName+".firefox.json")

	if err := os.WriteFile(chromePath, chromeJSON, 0o644); err != nil {
		return err
	}
	if err := os.WriteFile(firefoxPath, firefoxJSON, 0o644); err != nil {
		return err
	}

	chromiumRegKeys := []string{
		`HKCU\Software\Google\Chrome\NativeMessagingHosts\` + NativeHostName,
		`HKCU\Software\Microsoft\Edge\NativeMessagingHosts\` + NativeHostName,
		`HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\` + NativeHostName,
		`HKCU\Software\Vivaldi\NativeMessagingHosts\` + NativeHostName,
	}
	for _, key := range chromiumRegKeys {
		_ = setWindowsRegistryDefault(key, chromePath)
	}

	_ = setWindowsRegistryDefault(`HKCU\Software\Mozilla\NativeMessagingHosts\`+NativeHostName, firefoxPath)
	return nil
}

func setWindowsRegistryDefault(regKey, value string) error {
	cmd := exec.Command("reg", "add", regKey, "/ve", "/t", "REG_SZ", "/d", value, "/f")
	hideConsoleWindow(cmd)
	return cmd.Run()
}
