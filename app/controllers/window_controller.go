package controllers

import (
	"sync"

	"ngun-x/app/services"
)

// WindowController tracks open child/floating windows so the main window
// cannot be closed until all child windows are closed.
type WindowController struct {
	mu              sync.RWMutex
	openWindowCount int
	forceQuit       bool
	events          *services.EventBus
}

// NewWindowController constructs a WindowController.
func NewWindowController(events *services.EventBus) *WindowController {
	return &WindowController{events: events}
}

// SetOpenWindowCount updates the active child window count from the UI.
func (c *WindowController) SetOpenWindowCount(count int) {
	if count < 0 {
		count = 0
	}
	c.mu.Lock()
	c.openWindowCount = count
	c.mu.Unlock()
}

// GetOpenWindowCount returns the number of currently open child windows.
func (c *WindowController) GetOpenWindowCount() int {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.openWindowCount
}

// SetForceQuit bypasses the close guard for explicit programmatic shutdowns.
func (c *WindowController) SetForceQuit(force bool) {
	c.mu.Lock()
	c.forceQuit = force
	c.mu.Unlock()
}

// CanCloseMainWindow checks whether closing the main window is permitted.
// Returns false and notifies the UI when child windows are still open.
func (c *WindowController) CanCloseMainWindow() bool {
	c.mu.RLock()
	force := c.forceQuit
	cnt := c.openWindowCount
	c.mu.RUnlock()

	if force || cnt == 0 {
		return true
	}

	if c.events != nil {
		c.events.Emit("window:close-blocked", map[string]int{
			"openCount": cnt,
		})
	}
	return false
}
