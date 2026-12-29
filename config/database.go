package config

import "path/filepath"

// DatabaseConfig holds SQLite database configuration.
type DatabaseConfig struct {
	Path        string
	JournalMode string
	Synchronous string
	BusyTimeout int
	ForeignKeys bool
}

// DefaultDatabaseConfig returns the default WAL-enabled SQLite config.
func DefaultDatabaseConfig(dataDir string) DatabaseConfig {
	return DatabaseConfig{
		Path:        filepath.Join(dataDir, "ngunx.db"),
		JournalMode: "WAL",
		Synchronous: "NORMAL",
		BusyTimeout: 5000,
		ForeignKeys: true,
	}
}
