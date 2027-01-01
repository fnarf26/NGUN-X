package controllers

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	"ngun-x/app/services"
)

// WindowController spawns and tracks independent native OS child windows
// (Options, Scheduler, Add URL, Download Progress, Delete Confirm, About)
// and blocks closing the main window while modal config/action windows remain open.
type WindowController struct {
	mu                   sync.RWMutex
	openWindowCount      int
	forceQuit            bool
	mainHidden           bool
	bridgeAddrFn         func() string
	activeDownloadsFn    func() int
	onIdleAfterMainClose func()
	children             map[string]*exec.Cmd
	events               *services.EventBus
}

// isDownloadLifecycleWindowKey returns true for download flow windows whose presence
// must NOT block closing the main window (progress, download-info/start, complete).
func isDownloadLifecycleWindowKey(key string) bool {
	return key == "progress" || strings.HasPrefix(key, "progress:") ||
		key == "download-info" || strings.HasPrefix(key, "download-info:") ||
		key == "complete" || strings.HasPrefix(key, "complete:")
}

// NewWindowController constructs a WindowController.
func NewWindowController(events *services.EventBus) *WindowController {
	return &WindowController{
		children: make(map[string]*exec.Cmd),
		events:   events,
	}
}

// SetBridgeAddressProvider configures how spawned child OS windows locate the main process bridge.
func (c *WindowController) SetBridgeAddressProvider(fn func() string) {
	c.mu.Lock()
	c.bridgeAddrFn = fn
	c.mu.Unlock()
}

// OpenChildWindow launches a real native OS window for the requested dialog mode
// (or focuses the existing OS window if that exact dialog is already open).
func (c *WindowController) OpenChildWindow(mode, param string) error {
	mode = strings.TrimSpace(mode)
	if mode == "" {
		return fmt.Errorf("window mode is required")
	}

	key := mode
	if (mode == "progress" || mode == "complete" || mode == "download-info") && param != "" {
		key = mode + ":" + param
	}

	c.mu.Lock()
	if existing, ok := c.children[key]; ok && existing != nil {
		c.mu.Unlock()
		// Signal the already-open child OS window to unminimize and come to foreground
		if c.events != nil {
			c.events.Emit("window:focus", map[string]string{"key": key})
		}
		return nil
	}

	bridgeAddr := "127.0.0.1:45890"
	if c.bridgeAddrFn != nil {
		if a := c.bridgeAddrFn(); a != "" {
			bridgeAddr = a
		}
	}
	c.mu.Unlock()

	exePath, err := os.Executable()
	if err != nil {
		return fmt.Errorf("resolve executable: %w", err)
	}

	cmd := exec.Command(exePath)
	cmd.Env = buildChildEnv(mode, param, key, bridgeAddr)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("spawn native window %s: %w", key, err)
	}

	c.mu.Lock()
	c.children[key] = cmd
	total := len(c.children) + c.openWindowCount
	c.mu.Unlock()

	if c.events != nil {
		c.events.Emit("window:count", map[string]int{"openCount": total})
	}

	go func() {
		_ = cmd.Wait()
		c.mu.Lock()
		delete(c.children, key)
		rem := len(c.children) + c.openWindowCount
		shouldCheckIdle := c.mainHidden && len(c.children) == 0 && c.openWindowCount == 0
		onIdle := c.onIdleAfterMainClose
		activeFn := c.activeDownloadsFn
		c.mu.Unlock()
		if c.events != nil {
			c.events.Emit("window:count", map[string]int{"openCount": rem})
		}
		if shouldCheckIdle && onIdle != nil {
			// Grace period so finishing a download in progress can spawn its "complete" window before exiting.
			time.Sleep(800 * time.Millisecond)
			c.mu.RLock()
			stillHiddenEmpty := c.mainHidden && len(c.children) == 0 && c.openWindowCount == 0 && !c.forceQuit
			c.mu.RUnlock()
			active := 0
			if activeFn != nil {
				active = activeFn()
			}
			if stillHiddenEmpty && active == 0 {
				onIdle()
			}
		}
	}()

	return nil
}

func buildChildEnv(mode, param, key, bridgeAddr string) []string {
	parentEnv := os.Environ()
	env := make([]string, 0, len(parentEnv)+5)
	hasDevServer := false

	for _, kv := range parentEnv {
		lower := strings.ToLower(kv)
		if strings.HasPrefix(lower, "ngunx_window_") ||
			strings.HasPrefix(lower, "ngunx_bridge_") ||
			strings.HasPrefix(lower, "ngunx_start_hidden=") {
			continue
		}
		if strings.HasPrefix(lower, "devserver=") {
			hasDevServer = true
			continue
		}
		env = append(env, kv)
	}

	// Under `wails dev`, assign each child OS window its own ephemeral Wails devserver port
	// so it never collides with the main window's devserver port (34115).
	if hasDevServer {
		if port := allocateFreeLocalPort(); port > 0 {
			env = append(env, fmt.Sprintf("devserver=localhost:%d", port))
		}
	}

	env = append(env,
		"NGUNX_WINDOW_MODE="+mode,
		"NGUNX_WINDOW_PARAM="+param,
		"NGUNX_WINDOW_KEY="+key,
		"NGUNX_BRIDGE_ADDR="+bridgeAddr,
	)
	return env
}

func allocateFreeLocalPort() int {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0
	}
	defer ln.Close()
	if tcpAddr, ok := ln.Addr().(*net.TCPAddr); ok {
		return tcpAddr.Port
	}
	return 0
}

// SetOpenWindowCount updates any in-page auxiliary modal count.
func (c *WindowController) SetOpenWindowCount(count int) {
	if count < 0 {
		count = 0
	}
	c.mu.Lock()
	c.openWindowCount = count
	c.mu.Unlock()
}

// GetOpenWindowCount returns the total number of open child OS windows (+ any in-page dialogs).
func (c *WindowController) GetOpenWindowCount() int {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return len(c.children) + c.openWindowCount
}

// TrackChildKeyForTest exposes key insertion only for internal tests.
func (c *WindowController) TrackChildKeyForTest(key string) {
	c.mu.Lock()
	c.children[key] = nil
	c.mu.Unlock()
}

// UntrackChildKeyForTest removes a test child key.
func (c *WindowController) UntrackChildKeyForTest(key string) {
	c.mu.Lock()
	delete(c.children, key)
	c.mu.Unlock()
}

// SetForceQuit bypasses the close guard for explicit programmatic shutdowns.
func (c *WindowController) SetForceQuit(force bool) {
	c.mu.Lock()
	c.forceQuit = force
	c.mu.Unlock()
}

// SetMainHidden records whether the user closed/hid the main window while download windows stay open.
func (c *WindowController) SetMainHidden(hidden bool) {
	c.mu.Lock()
	c.mainHidden = hidden
	c.mu.Unlock()
}

// SetIdleAfterMainCloseHooks configures the active-download check and shutdown callback when
// the main window was closed while download windows were open and all those windows later close.
func (c *WindowController) SetIdleAfterMainCloseHooks(activeFn func() int, onIdle func()) {
	c.mu.Lock()
	c.activeDownloadsFn = activeFn
	c.onIdleAfterMainClose = onIdle
	c.mu.Unlock()
}

// HasAnyChildren returns true when any tracked child OS window is currently open.
func (c *WindowController) HasAnyChildren() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return len(c.children) > 0
}

// CloseAllChildren terminates any remaining child OS windows during forced shutdown.
func (c *WindowController) CloseAllChildren() {
	c.mu.Lock()
	procs := make([]*exec.Cmd, 0, len(c.children))
	for _, cmd := range c.children {
		procs = append(procs, cmd)
	}
	c.children = make(map[string]*exec.Cmd)
	c.mu.Unlock()

	for _, cmd := range procs {
		if cmd != nil && cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
	}
}

// CanCloseMainWindow checks whether closing the main window is permitted.
// Download process windows ("progress", "download-info", "complete") never block closing
// the main window; other modal child windows ("options", "scheduler", "add-url", etc.) still block it.
func (c *WindowController) CanCloseMainWindow() bool {
	c.mu.RLock()
	force := c.forceQuit
	blockingCnt := c.openWindowCount
	for key := range c.children {
		if !isDownloadLifecycleWindowKey(key) {
			blockingCnt++
		}
	}
	c.mu.RUnlock()

	if force || blockingCnt == 0 {
		return true
	}

	if c.events != nil {
		c.events.Emit("window:close-blocked", map[string]int{
			"openCount": blockingCnt,
		})
	}
	return false
}
