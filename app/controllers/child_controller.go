package controllers

import (
	"context"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// ChildWindowConfig describes the startup role of a native OS child window process.
type ChildWindowConfig struct {
	IsChild    bool   `json:"isChild"`
	Mode       string `json:"mode"`
	Param      string `json:"param"`
	Key        string `json:"key"`
	BridgeAddr string `json:"bridgeAddr"`
}

// ChildController is bound in every Wails window (returning IsChild=false in the
// main window and IsChild=true in spawned native OS child windows).
type ChildController struct {
	mu  sync.RWMutex
	ctx context.Context
	cfg ChildWindowConfig
}

// NewChildController constructs a ChildController.
func NewChildController(cfg ChildWindowConfig) *ChildController {
	return &ChildController{cfg: cfg}
}

// SetContext attaches the Wails window context on startup.
func (c *ChildController) SetContext(ctx context.Context) {
	c.mu.Lock()
	c.ctx = ctx
	c.mu.Unlock()
}

// GetConfig returns the window's mode, parameter, and localhost bridge address.
func (c *ChildController) GetConfig() ChildWindowConfig {
	return c.cfg
}

// SetWindowTitle updates the native OS window titlebar / taskbar label dynamically.
func (c *ChildController) SetWindowTitle(title string) {
	c.mu.RLock()
	ctx := c.ctx
	c.mu.RUnlock()
	if ctx != nil && title != "" {
		runtime.WindowSetTitle(ctx, title)
	}
}

// BringToFront un-minimizes and raises this native OS child window to the foreground.
func (c *ChildController) BringToFront() {
	c.mu.RLock()
	ctx := c.ctx
	c.mu.RUnlock()
	if ctx == nil {
		return
	}
	runtime.WindowUnminimise(ctx)
	runtime.WindowShow(ctx)
	runtime.WindowSetAlwaysOnTop(ctx, true)
	go func() {
		time.Sleep(180 * time.Millisecond)
		runtime.WindowSetAlwaysOnTop(ctx, false)
	}()
}

// CloseSelf closes this native OS child window cleanly.
func (c *ChildController) CloseSelf() {
	c.mu.RLock()
	ctx := c.ctx
	c.mu.RUnlock()
	if ctx != nil {
		runtime.Quit(ctx)
	}
}

// SelectDirectory opens a native OS directory picker modal to this child window.
func (c *ChildController) SelectDirectory(defaultDir string) (string, error) {
	c.mu.RLock()
	ctx := c.ctx
	c.mu.RUnlock()
	if ctx == nil {
		return defaultDir, nil
	}
	selected, err := runtime.OpenDirectoryDialog(ctx, runtime.OpenDialogOptions{
		DefaultDirectory: defaultDir,
		Title:            "Select Download Destination Folder",
	})
	if err != nil {
		return "", err
	}
	if selected == "" {
		return defaultDir, nil
	}
	return selected, nil
}
