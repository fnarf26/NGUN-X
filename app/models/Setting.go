package models

import "time"

// Setting is a key-value entry in the SQLite `settings` table.
type Setting struct {
	Key       string    `json:"key"`
	Value     string    `json:"value"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// AppSettings is the structured view of all configurable NGUN-X options.
type AppSettings struct {
	DefaultSaveDir         string `json:"defaultSaveDir"`
	DefaultConnections     int    `json:"defaultConnections"`
	MaxConcurrentDownloads int    `json:"maxConcurrentDownloads"`
	GlobalSpeedLimitBPS    int64  `json:"globalSpeedLimitBps"`
	GlobalSpeedLimitOn     bool   `json:"globalSpeedLimitOn"`
	UserAgent              string `json:"userAgent"`
	BridgeEnabled          bool   `json:"bridgeEnabled"`
	BridgePort             int    `json:"bridgePort"`
	AutoOpenProgressModal  bool   `json:"autoOpenProgressModal"`
	CategorizeSubfolders   bool   `json:"categorizeSubfolders"`
	MaxRetries             int    `json:"maxRetries"`
	ShowTrayNotifications  bool   `json:"showTrayNotifications"`
	Language               string `json:"language"`
}
