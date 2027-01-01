package repositories

import (
	"os"
	"path/filepath"
	"testing"

	"ngun-x/config"
	"ngun-x/database"
)

func TestSettingRepositoryLanguageDefaultAndPersistence(t *testing.T) {
	tmpDir := t.TempDir()
	appCfg := config.DefaultAppConfig()
	appCfg.DataDir = tmpDir
	dlCfg := config.DefaultDownloaderConfig()

	db, err := database.Connect(config.DefaultDatabaseConfig(tmpDir))
	if err != nil {
		t.Fatalf("connect sqlite: %v", err)
	}
	defer func() { _ = db.Close() }()

	repo := NewSettingRepository(db.DB, appCfg, dlCfg)

	// 1. Default without installer file or DB row must be English ("en").
	s, err := repo.LoadAppSettings()
	if err != nil {
		t.Fatalf("LoadAppSettings: %v", err)
	}
	if s.Language != "en" {
		t.Fatalf("default language = %q, want en", s.Language)
	}

	// 2. Installer language.txt in DataDir initializes first-run language to "id".
	if err := os.WriteFile(filepath.Join(tmpDir, "language.txt"), []byte("id\n"), 0o644); err != nil {
		t.Fatalf("write language.txt: %v", err)
	}
	s, err = repo.LoadAppSettings()
	if err != nil {
		t.Fatalf("LoadAppSettings after installer file: %v", err)
	}
	if s.Language != "id" {
		t.Fatalf("installer-seeded language = %q, want id", s.Language)
	}

	// 3. Explicit user preference saved in SQLite overrides installer file.
	s.Language = "en"
	if err := repo.SaveAppSettings(s); err != nil {
		t.Fatalf("SaveAppSettings: %v", err)
	}
	s2, err := repo.LoadAppSettings()
	if err != nil {
		t.Fatalf("LoadAppSettings after save: %v", err)
	}
	if s2.Language != "en" {
		t.Fatalf("persisted language = %q, want en", s2.Language)
	}

	// 4. Switching back to Indonesian persists cleanly.
	s2.Language = "id"
	if err := repo.SaveAppSettings(s2); err != nil {
		t.Fatalf("SaveAppSettings id: %v", err)
	}
	s3, err := repo.LoadAppSettings()
	if err != nil {
		t.Fatalf("LoadAppSettings after id save: %v", err)
	}
	if s3.Language != "id" {
		t.Fatalf("persisted language = %q, want id", s3.Language)
	}
}
