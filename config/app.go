package config

import (
	"os"
	"path/filepath"
)

// AppConfig holds core application metadata and filesystem paths.
type AppConfig struct {
	Name            string
	Version         string
	DataDir         string
	DefaultSaveDir  string
	BridgeHost      string
	BridgePort      int
	BridgeEnabled   bool
	ProgressTickMs  int
	PersistTickMs   int
}

// DefaultAppConfig resolves OS-appropriate directories for Windows & Linux.
func DefaultAppConfig() AppConfig {
	dataDir := resolveDataDir()
	downloadDir := resolveDownloadDir()

	return AppConfig{
		Name:           "NGUN-X",
		Version:        "1.2.0",
		DataDir:        dataDir,
		DefaultSaveDir: downloadDir,
		BridgeHost:     "127.0.0.1",
		BridgePort:     45890,
		BridgeEnabled:  true,
		ProgressTickMs: 300,
		PersistTickMs:  1500,
	}
}

func resolveDataDir() string {
	cfgDir, err := os.UserConfigDir()
	if err != nil || cfgDir == "" {
		home, _ := os.UserHomeDir()
		cfgDir = filepath.Join(home, ".config")
	}
	return filepath.Join(cfgDir, "NGUN-X")
}

func resolveDownloadDir() string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return "."
	}
	return filepath.Join(home, "Downloads", "NGUN-X")
}
