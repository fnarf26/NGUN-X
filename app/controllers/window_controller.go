package controllers

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"strings"
	"sync"

	"ngun-x/app/services"
)

// WindowController spawns and tracks independent native OS child windows
// (Options, Scheduler, Add URL, Download Progress, Delete Confirm, About)
// and blocks closing the main window while any child OS window remains open.
type WindowController struct {
	mu              sync.RWMutex
	openWindowCount int
	forceQuit       bool
	bridgeAddrFn    func() string
	children        map[string]*exec.Cmd
	events          *services.EventBus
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
		c.mu.Unlock()
		if c.events != nil {
			c.events.Emit("window:count", map[string]int{"openCount": rem})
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

// SetForceQuit bypasses the close guard for explicit programmatic shutdowns.
func (c *WindowController) SetForceQuit(force bool) {
	c.mu.Lock()
	c.forceQuit = force
	c.mu.Unlock()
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
// Returns false and brings open child OS windows to attention when any remain open.
func (c *WindowController) CanCloseMainWindow() bool {
	c.mu.RLock()
	force := c.forceQuit
	cnt := len(c.children) + c.openWindowCount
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
