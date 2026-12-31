package repositories

import (
	"database/sql"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"ngun-x/app/models"
	"ngun-x/config"
)

func normalizeLanguage(raw string) string {
	v := strings.ToLower(strings.TrimSpace(raw))
	if v == "id" || strings.HasPrefix(v, "id-") || strings.HasPrefix(v, "id_") || v == "indonesian" {
		return "id"
	}
	return "en"
}

func detectInstallerLanguage(dataDir string) string {
	var candidates []string
	if dataDir != "" {
		candidates = append(candidates, filepath.Join(dataDir, "language.txt"))
	}
	if exePath, err := os.Executable(); err == nil {
		candidates = append(candidates, filepath.Join(filepath.Dir(exePath), "language.txt"))
	}
	for _, p := range candidates {
		if raw, err := os.ReadFile(p); err == nil {
			trimmed := strings.TrimSpace(string(raw))
			if trimmed != "" {
				return normalizeLanguage(trimmed)
			}
		}
	}
	return "en"
}

// SettingRepository stores and retrieves application preferences in SQLite.
type SettingRepository struct {
	db      *sql.DB
	appCfg  config.AppConfig
	dlCfg   config.DownloaderConfig
}

// NewSettingRepository creates a SettingRepository with fallback defaults.
func NewSettingRepository(db *sql.DB, appCfg config.AppConfig, dlCfg config.DownloaderConfig) *SettingRepository {
	return &SettingRepository{db: db, appCfg: appCfg, dlCfg: dlCfg}
}

// GetAll returns the raw key-value settings map.
func (r *SettingRepository) GetAll() (map[string]string, error) {
	rows, err := r.db.Query(`SELECT key, value FROM settings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	res := make(map[string]string)
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		res[k] = v
	}
	return res, rows.Err()
}

// Set persists a single key-value setting.
func (r *SettingRepository) Set(key, value string) error {
	_, err := r.db.Exec(`
		INSERT INTO settings (key, value, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		key, value, time.Now().UTC(),
	)
	return err
}

// LoadAppSettings decodes settings into the typed AppSettings struct with defaults.
func (r *SettingRepository) LoadAppSettings() (models.AppSettings, error) {
	raw, err := r.GetAll()
	if err != nil {
		return models.AppSettings{}, err
	}

	s := models.AppSettings{
		DefaultSaveDir:         r.appCfg.DefaultSaveDir,
		DefaultConnections:     r.dlCfg.DefaultConnections,
		MaxConcurrentDownloads: r.dlCfg.MaxConcurrentDownloads,
		GlobalSpeedLimitBPS:    r.dlCfg.GlobalSpeedLimitBPS,
		GlobalSpeedLimitOn:     false,
		UserAgent:              r.dlCfg.UserAgent,
		BridgeEnabled:          r.appCfg.BridgeEnabled,
		BridgePort:             r.appCfg.BridgePort,
		AutoOpenProgressModal:  true,
		CategorizeSubfolders:   true,
		MaxRetries:             r.dlCfg.MaxRetries,
		ShowTrayNotifications:  true,
		Language:               detectInstallerLanguage(r.appCfg.DataDir),
	}

	if v, ok := raw["default_save_dir"]; ok && v != "" {
		s.DefaultSaveDir = v
	}
	if v, ok := raw["default_connections"]; ok {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 && n <= 32 {
			s.DefaultConnections = n
		}
	}
	if v, ok := raw["max_concurrent_downloads"]; ok {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 && n <= 16 {
			s.MaxConcurrentDownloads = n
		}
	}
	if v, ok := raw["global_speed_limit_bps"]; ok {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil && n >= 0 {
			s.GlobalSpeedLimitBPS = n
		}
	}
	if v, ok := raw["global_speed_limit_on"]; ok {
		s.GlobalSpeedLimitOn = v == "true"
	}
	if v, ok := raw["user_agent"]; ok && v != "" {
		s.UserAgent = v
	}
	if v, ok := raw["bridge_enabled"]; ok {
		s.BridgeEnabled = v == "true"
	}
	if v, ok := raw["bridge_port"]; ok {
		if n, err := strconv.Atoi(v); err == nil && n > 1024 && n <= 65535 {
			s.BridgePort = n
		}
	}
	if v, ok := raw["auto_open_progress_modal"]; ok {
		s.AutoOpenProgressModal = v == "true"
	}
	if v, ok := raw["categorize_subfolders"]; ok {
		s.CategorizeSubfolders = v == "true"
	}
	if v, ok := raw["max_retries"]; ok {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 && n <= 10 {
			s.MaxRetries = n
		}
	}
	if v, ok := raw["show_tray_notifications"]; ok {
		s.ShowTrayNotifications = v == "true"
	}
	if v, ok := raw["language"]; ok && strings.TrimSpace(v) != "" {
		s.Language = normalizeLanguage(v)
	}

	return s, nil
}

// SaveAppSettings writes the full AppSettings struct atomically in a single transaction.
func (r *SettingRepository) SaveAppSettings(s models.AppSettings) error {
	pairs := map[string]string{
		"default_save_dir":         s.DefaultSaveDir,
		"default_connections":      strconv.Itoa(s.DefaultConnections),
		"max_concurrent_downloads": strconv.Itoa(s.MaxConcurrentDownloads),
		"global_speed_limit_bps":   strconv.FormatInt(s.GlobalSpeedLimitBPS, 10),
		"global_speed_limit_on":    strconv.FormatBool(s.GlobalSpeedLimitOn),
		"user_agent":               s.UserAgent,
		"bridge_enabled":           strconv.FormatBool(s.BridgeEnabled),
		"bridge_port":              strconv.Itoa(s.BridgePort),
		"auto_open_progress_modal": strconv.FormatBool(s.AutoOpenProgressModal),
		"categorize_subfolders":    strconv.FormatBool(s.CategorizeSubfolders),
		"max_retries":              strconv.Itoa(s.MaxRetries),
		"show_tray_notifications":  strconv.FormatBool(s.ShowTrayNotifications),
		"language":                 normalizeLanguage(s.Language),
	}

	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	stmt, err := tx.Prepare(`
		INSERT INTO settings (key, value, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	defer stmt.Close()

	now := time.Now().UTC()
	for k, v := range pairs {
		if _, err := stmt.Exec(k, v, now); err != nil {
			_ = tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}
