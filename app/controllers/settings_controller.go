package controllers

import (
	"context"
	"time"

	"ngun-x/app/models"
	"ngun-x/app/repositories"
	"ngun-x/app/services"
)

// BridgeInspector provides read-only runtime status of the Localhost API Bridge.
type BridgeInspector interface {
	IsRunning() bool
	Address() string
}

// SettingsController exposes persisted application preferences and global speed limiter controls.
type SettingsController struct {
	settingRepo  *repositories.SettingRepository
	speedLimiter *services.SpeedLimiterService
	engine       *services.DownloadEngineService
	bridge       BridgeInspector
	events       *services.EventBus
}

// NewSettingsController constructs a SettingsController.
func NewSettingsController(
	settingRepo *repositories.SettingRepository,
	speedLimiter *services.SpeedLimiterService,
	engine *services.DownloadEngineService,
	events *services.EventBus,
) *SettingsController {
	return &SettingsController{
		settingRepo:  settingRepo,
		speedLimiter: speedLimiter,
		engine:       engine,
		events:       events,
	}
}

// SetBridgeInspector attaches the localhost bridge server inspector.
func (c *SettingsController) SetBridgeInspector(b BridgeInspector) {
	c.bridge = b
}

// GetSettings loads the full AppSettings object.
func (c *SettingsController) GetSettings() (models.AppSettings, error) {
	return c.settingRepo.LoadAppSettings()
}

// SaveSettings persists AppSettings and applies live runtime parameters (speed limit, etc.).
func (c *SettingsController) SaveSettings(s models.AppSettings) error {
	if s.DefaultConnections < 1 {
		s.DefaultConnections = 1
	}
	if s.DefaultConnections > 32 {
		s.DefaultConnections = 32
	}
	if s.MaxConcurrentDownloads < 1 {
		s.MaxConcurrentDownloads = 1
	}
	if err := c.settingRepo.SaveAppSettings(s); err != nil {
		return err
	}
	c.speedLimiter.SetGlobalLimit(s.GlobalSpeedLimitOn, s.GlobalSpeedLimitBPS)
	c.events.Emit("settings:updated", s)
	return nil
}

// SetGlobalSpeedLimit toggles or updates the global token-bucket speed limit immediately.
func (c *SettingsController) SetGlobalSpeedLimit(enabled bool, limitBPS int64) error {
	if limitBPS < 0 {
		limitBPS = 0
	}
	settings, err := c.settingRepo.LoadAppSettings()
	if err != nil {
		return err
	}
	settings.GlobalSpeedLimitOn = enabled
	settings.GlobalSpeedLimitBPS = limitBPS
	if err := c.settingRepo.SaveAppSettings(settings); err != nil {
		return err
	}
	c.speedLimiter.SetGlobalLimit(enabled, limitBPS)
	c.events.Emit("settings:updated", settings)
	return nil
}

// GetBridgeStatus returns live status of the Localhost HTTP/WebSocket bridge and global telemetry.
func (c *SettingsController) GetBridgeStatus() map[string]any {
	running := false
	addr := "127.0.0.1:45890"
	if c.bridge != nil {
		running = c.bridge.IsRunning()
		if c.bridge.Address() != "" {
			addr = c.bridge.Address()
		}
	}
	limitOn, limitBPS := c.speedLimiter.GetGlobalLimit()
	return map[string]any{
		"running":            running,
		"address":            addr,
		"activeDownloads":    c.engine.ActiveCount(),
		"totalTransferRate":  c.engine.TotalTransferRate(),
		"globalSpeedLimitOn": limitOn,
		"globalSpeedLimit":   limitBPS,
	}
}

// GetMediaToolStatus reports whether yt-dlp and ffmpeg are ready on this machine.
func (c *SettingsController) GetMediaToolStatus() services.MediaToolStatus {
	return c.engine.MediaTools().Status()
}

// EnsureVideoEngine installs or updates yt-dlp into NGUN-X's managed bin directory.
func (c *SettingsController) EnsureVideoEngine(forceUpdate bool) (services.MediaToolStatus, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	var err error
	if forceUpdate {
		_, err = c.engine.MediaTools().UpdateYtDlp(ctx)
	} else {
		_, err = c.engine.MediaTools().EnsureYtDlp(ctx)
	}
	return c.engine.MediaTools().Status(), err
}
