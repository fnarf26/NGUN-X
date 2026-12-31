package routes

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"ngun-x/app/controllers"
	"ngun-x/app/models"
	"ngun-x/app/services"
	"ngun-x/utils"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
)

type pendingDownloadEntry struct {
	Request   models.AddDownloadRequest
	ExpiresAt time.Time
}

// BridgeServer exposes a Localhost HTTP + WebSocket API (default 127.0.0.1:45890)
// serving both browser extensions (Chrome/Firefox) and NGUN-X native OS child windows.
type BridgeServer struct {
	host     string
	port     int
	version  string
	download *controllers.DownloadController
	category *controllers.CategoryController
	settings *controllers.SettingsController
	queue    *controllers.QueueController
	window   *controllers.WindowController
	events   *services.EventBus
	showMain func()
	server   *http.Server
	unsub    func()

	mu      sync.RWMutex
	writeMu sync.Mutex
	running bool
	address string
	clients map[*websocket.Conn]struct{}

	pendingMu sync.RWMutex
	pending   map[string]pendingDownloadEntry
}

// NewBridgeServer initializes the Localhost Bridge router.
func NewBridgeServer(
	host string,
	port int,
	version string,
	download *controllers.DownloadController,
	events *services.EventBus,
) *BridgeServer {
	if host == "" {
		host = "127.0.0.1"
	}
	if port < 0 {
		port = 45890
	}
	return &BridgeServer{
		host:     host,
		port:     port,
		version:  version,
		download: download,
		events:   events,
		address:  fmt.Sprintf("%s:%d", host, port),
		clients:  make(map[*websocket.Conn]struct{}),
		pending:  make(map[string]pendingDownloadEntry),
	}
}

// AttachControllers wires additional controllers used by native OS child windows.
func (b *BridgeServer) AttachControllers(
	category *controllers.CategoryController,
	settings *controllers.SettingsController,
	queue *controllers.QueueController,
	window *controllers.WindowController,
) {
	b.category = category
	b.settings = settings
	b.queue = queue
	b.window = window
}

// SetShowMainWindowHandler registers the callback used to reveal a hidden main window.
func (b *BridgeServer) SetShowMainWindowHandler(fn func()) {
	b.mu.Lock()
	b.showMain = fn
	b.mu.Unlock()
}

// IsRunning reports whether the localhost HTTP/WebSocket bridge is actively listening.
func (b *BridgeServer) IsRunning() bool {
	b.mu.RLock()
	defer b.mu.RUnlock()
	return b.running
}

// Address returns the bound host:port address.
func (b *BridgeServer) Address() string {
	b.mu.RLock()
	defer b.mu.RUnlock()
	return b.address
}

// Start binds to 127.0.0.1:<port> (falling back to an ephemeral loopback port if busy)
// and serves HTTP & WebSocket endpoints in background.
func (b *BridgeServer) Start() error {
	addr := fmt.Sprintf("%s:%d", b.host, b.port)
	ln, err := net.Listen("tcp", addr)
	if err != nil && b.port != 0 {
		// Fall back to OS-assigned loopback port so native child windows always work
		ln, err = net.Listen("tcp", fmt.Sprintf("%s:0", b.host))
	}
	if err != nil {
		return fmt.Errorf("bind localhost bridge %s: %w", addr, err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/health", b.withCORS(b.handleHealth))
	mux.HandleFunc("/api/v1/probe", b.withCORS(b.handleProbe))
	mux.HandleFunc("/api/v1/downloads", b.withCORS(b.handleDownloads))
	mux.HandleFunc("/api/v1/pending-downloads", b.withCORS(b.handlePendingDownloads))
	mux.HandleFunc("/api/v1/pending-downloads/", b.withCORS(b.handlePendingDownloadByToken))
	mux.HandleFunc("/api/v1/downloads/delete-multiple", b.withCORS(b.handleDeleteMultiple))
	mux.HandleFunc("/api/v1/downloads/delete-completed", b.withCORS(b.handleDeleteCompleted))
	mux.HandleFunc("/api/v1/downloads/", b.withCORS(b.handleDownloadByID))
	mux.HandleFunc("/api/v1/categories", b.withCORS(b.handleCategories))
	mux.HandleFunc("/api/v1/categories/summary", b.withCORS(b.handleCategorySummary))
	mux.HandleFunc("/api/v1/categories/update", b.withCORS(b.handleCategoryUpdate))
	mux.HandleFunc("/api/v1/settings", b.withCORS(b.handleSettings))
	mux.HandleFunc("/api/v1/settings/speed-limit", b.withCORS(b.handleGlobalSpeedLimit))
	mux.HandleFunc("/api/v1/bridge-status", b.withCORS(b.handleBridgeStatus))
	mux.HandleFunc("/api/v1/media-tools", b.withCORS(b.handleMediaTools))
	mux.HandleFunc("/api/v1/media-tools/ensure", b.withCORS(b.handleEnsureMediaTools))
	mux.HandleFunc("/api/v1/updater/version", b.withCORS(b.handleUpdaterVersion))
	mux.HandleFunc("/api/v1/updater/check", b.withCORS(b.handleUpdaterCheck))
	mux.HandleFunc("/api/v1/updater/download", b.withCORS(b.handleUpdaterDownload))
	mux.HandleFunc("/api/v1/updater/status", b.withCORS(b.handleUpdaterStatus))
	mux.HandleFunc("/api/v1/updater/cancel", b.withCORS(b.handleUpdaterCancel))
	mux.HandleFunc("/api/v1/updater/install", b.withCORS(b.handleUpdaterInstall))
	mux.HandleFunc("/api/v1/queues", b.withCORS(b.handleQueues))
	mux.HandleFunc("/api/v1/queues/update", b.withCORS(b.handleQueueUpdate))
	mux.HandleFunc("/api/v1/queues/start", b.withCORS(b.handleQueueStart))
	mux.HandleFunc("/api/v1/queues/stop", b.withCORS(b.handleQueueStop))
	mux.HandleFunc("/api/v1/windows/open", b.withCORS(b.handleWindowOpen))
	mux.HandleFunc("/api/v1/windows/show-main", b.withCORS(b.handleShowMainWindow))
	mux.HandleFunc("/ws", b.handleWebSocket)

	b.server = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}

	b.unsub = b.events.Subscribe(func(event string, payload any) {
		b.broadcastWS(map[string]any{
			"event":   event,
			"payload": payload,
		})
	})

	b.mu.Lock()
	b.running = true
	b.address = ln.Addr().String()
	b.mu.Unlock()

	go func() {
		_ = b.server.Serve(ln)
		b.mu.Lock()
		b.running = false
		b.mu.Unlock()
	}()

	return nil
}

// Stop gracefully shuts down the HTTP server and closes all WebSocket clients.
func (b *BridgeServer) Stop() error {
	if b.unsub != nil {
		b.unsub()
	}

	b.mu.Lock()
	for conn := range b.clients {
		_ = conn.Close()
		delete(b.clients, conn)
	}
	b.running = false
	b.mu.Unlock()

	if b.server != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		return b.server.Shutdown(ctx)
	}
	return nil
}

func isAllowedBridgeOrigin(origin string) bool {
	if origin == "" || origin == "null" {
		return true
	}
	lower := strings.ToLower(origin)
	return strings.Contains(lower, "wails") ||
		strings.HasPrefix(lower, "chrome-extension://") ||
		strings.HasPrefix(lower, "moz-extension://") ||
		strings.HasPrefix(lower, "http://localhost") ||
		strings.HasPrefix(lower, "http://127.0.0.1") ||
		strings.HasPrefix(lower, "https://wails.localhost")
}

func (b *BridgeServer) withCORS(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if isAllowedBridgeOrigin(origin) {
			if origin != "" && origin != "null" {
				w.Header().Set("Access-Control-Allow-Origin", origin)
			} else {
				w.Header().Set("Access-Control-Allow-Origin", "*")
			}
		}
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		w.Header().Set("Access-Control-Max-Age", "600")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next(w, r)
	}
}

func isBrowserExtensionOrigin(origin string) bool {
	lower := strings.ToLower(strings.TrimSpace(origin))
	return strings.HasPrefix(lower, "chrome-extension://") ||
		strings.HasPrefix(lower, "moz-extension://")
}

func (b *BridgeServer) isBridgeDisabledForExtension(r *http.Request) bool {
	if !isBrowserExtensionOrigin(r.Header.Get("Origin")) {
		return false
	}
	if b.settings == nil {
		return false
	}
	cfg, err := b.settings.GetSettings()
	if err != nil {
		return false
	}
	return !cfg.BridgeEnabled
}

func (b *BridgeServer) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	if b.isBridgeDisabledForExtension(r) {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "browser extension bridge is disabled"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"app":     "NGUN-X",
		"version": b.version,
		"status":  "ok",
		"bridge":  b.Address(),
	})
}

func (b *BridgeServer) handleProbe(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	if b.isBridgeDisabledForExtension(r) {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "browser extension bridge is disabled in NGUN-X Options"})
		return
	}
	var payload struct {
		URL       string `json:"url"`
		Cookies   string `json:"cookies"`
		UserAgent string `json:"userAgent"`
		Referer   string `json:"referer"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
		return
	}
	res, err := b.download.ProbeURL(payload.URL, payload.Cookies, payload.UserAgent, payload.Referer)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (b *BridgeServer) handleDownloads(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		list, err := b.download.ListDownloads()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, list)

	case http.MethodPost:
		if b.isBridgeDisabledForExtension(r) {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "browser extension bridge is disabled in NGUN-X Options"})
			return
		}
		var req models.AddDownloadRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
			return
		}
		if !req.StartImmediately && req.QueueName == "" {
			req.StartImmediately = true
		}
		dl, err := b.download.AddDownload(req)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if req.StartImmediately && b.window != nil {
			shouldOpen := req.OpenWindow
			if !shouldOpen && b.settings != nil {
				if cfg, err := b.settings.GetSettings(); err == nil && cfg.AutoOpenProgressModal {
					shouldOpen = true
				}
			}
			if shouldOpen {
				_ = b.window.OpenChildWindow("progress", dl.ID)
			}
		}
		writeJSON(w, http.StatusCreated, dl)

	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
	}
}

func (b *BridgeServer) handlePendingDownloads(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	if b.isBridgeDisabledForExtension(r) {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "browser extension bridge is disabled in NGUN-X Options"})
		return
	}
	var req models.AddDownloadRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
		return
	}
	req.URL = strings.TrimSpace(req.URL)
	req.SourceURL = strings.TrimSpace(req.SourceURL)
	if req.URL == "" && req.SourceURL == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "url is required"})
		return
	}
	if req.FileName == "" {
		req.FileName = utils.ExtractFileName(req.URL, "")
	}
	if req.FileName != "" {
		req.FileName = utils.SanitizeFileName(req.FileName)
	}
	if strings.TrimSpace(req.Category) == "" && b.category != nil {
		if cats, err := b.category.ListCategories(); err == nil {
			req.Category = utils.DetectCategory(req.FileName, cats)
		}
	}

	token := uuid.NewString()
	now := time.Now()
	b.pendingMu.Lock()
	if b.pending == nil {
		b.pending = make(map[string]pendingDownloadEntry)
	}
	for k, v := range b.pending {
		if now.After(v.ExpiresAt) {
			delete(b.pending, k)
		}
	}
	b.pending[token] = pendingDownloadEntry{
		Request:   req,
		ExpiresAt: now.Add(30 * time.Minute),
	}
	b.pendingMu.Unlock()

	if b.download != nil {
		b.download.PrewarmYouTube(req)
	}

	if b.window != nil {
		if err := b.window.OpenChildWindow("download-info", token); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"token":   token,
		"request": req,
	})
}

func (b *BridgeServer) handlePendingDownloadByToken(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(strings.TrimPrefix(r.URL.Path, "/api/v1/pending-downloads/"))
	if token == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing token"})
		return
	}

	switch r.Method {
	case http.MethodGet:
		b.pendingMu.RLock()
		entry, ok := b.pending[token]
		b.pendingMu.RUnlock()
		if !ok || time.Now().After(entry.ExpiresAt) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "pending download not found or expired"})
			return
		}
		writeJSON(w, http.StatusOK, entry.Request)

	case http.MethodDelete:
		b.pendingMu.Lock()
		delete(b.pending, token)
		b.pendingMu.Unlock()
		writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})

	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
	}
}

func (b *BridgeServer) handleDeleteMultiple(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	var payload struct {
		IDs            []string `json:"ids"`
		DeleteFromDisk bool     `json:"deleteFromDisk"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if err := b.download.DeleteMultiple(payload.IDs, payload.DeleteFromDisk); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": len(payload.IDs)})
}

func (b *BridgeServer) handleDeleteCompleted(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	n, err := b.download.DeleteCompleted()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"count": n})
}

func (b *BridgeServer) handleDownloadByID(w http.ResponseWriter, r *http.Request) {
	trimmed := strings.TrimPrefix(r.URL.Path, "/api/v1/downloads/")
	parts := strings.Split(strings.Trim(trimmed, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing download id"})
		return
	}
	id := parts[0]

	if len(parts) == 1 {
		switch r.Method {
		case http.MethodGet:
			snap, err := b.download.GetProgressSnapshot(id)
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
				return
			}
			if snap == nil {
				writeJSON(w, http.StatusNotFound, map[string]string{"error": "download not found"})
				return
			}
			writeJSON(w, http.StatusOK, snap)
		case http.MethodDelete:
			delDisk := r.URL.Query().Get("deleteFromDisk") == "true"
			if err := b.download.DeleteDownload(id, delDisk); err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
				return
			}
			writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
		default:
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		}
		return
	}

	action := parts[1]
	if action == "detail" && r.Method == http.MethodGet {
		dl, err := b.download.GetDownload(id)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		if dl == nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "download not found"})
			return
		}
		writeJSON(w, http.StatusOK, dl)
		return
	}

	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}

	switch action {
	case "pause", "stop":
		if err := b.download.StopDownload(id); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "paused"})
	case "resume", "start":
		if err := b.download.ResumeDownload(id); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "started"})
	case "speed-limit":
		var payload struct {
			LimitBPS int64 `json:"limitBps"`
		}
		_ = json.NewDecoder(r.Body).Decode(&payload)
		if err := b.download.SetDownloadSpeedLimit(id, payload.LimitBPS); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	case "completion":
		var act models.CompletionAction
		if err := json.NewDecoder(r.Body).Decode(&act); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
			return
		}
		if err := b.download.SetCompletionAction(id, act); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	case "open-file":
		if err := b.download.OpenFile(id); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	case "open-folder":
		if err := b.download.OpenFolder(id); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown action"})
	}
}

func (b *BridgeServer) handleCategories(w http.ResponseWriter, r *http.Request) {
	if b.category == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "category controller unavailable"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		list, err := b.category.ListCategories()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, list)
	case http.MethodPost:
		var payload struct {
			Name       string `json:"name"`
			Extensions string `json:"extensions"`
			SaveDir    string `json:"saveDir"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
			return
		}
		if err := b.category.CreateCategory(payload.Name, payload.Extensions, payload.SaveDir); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"status": "ok"})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
	}
}

func (b *BridgeServer) handleCategorySummary(w http.ResponseWriter, r *http.Request) {
	if b.category == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "unavailable"})
		return
	}
	sum, err := b.category.GetSummary()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, sum)
}

func (b *BridgeServer) handleCategoryUpdate(w http.ResponseWriter, r *http.Request) {
	if b.category == nil || r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	var cat models.Category
	if err := json.NewDecoder(r.Body).Decode(&cat); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if err := b.category.UpdateCategory(cat); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (b *BridgeServer) handleSettings(w http.ResponseWriter, r *http.Request) {
	if b.settings == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "unavailable"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		s, err := b.settings.GetSettings()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, s)
	case http.MethodPost:
		var s models.AppSettings
		if err := json.NewDecoder(r.Body).Decode(&s); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
			return
		}
		if err := b.settings.SaveSettings(s); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
	}
}

func (b *BridgeServer) handleGlobalSpeedLimit(w http.ResponseWriter, r *http.Request) {
	if b.settings == nil || r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	var payload struct {
		Enabled  bool  `json:"enabled"`
		LimitBPS int64 `json:"limitBps"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if err := b.settings.SetGlobalSpeedLimit(payload.Enabled, payload.LimitBPS); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (b *BridgeServer) handleBridgeStatus(w http.ResponseWriter, r *http.Request) {
	if b.settings == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, b.settings.GetBridgeStatus())
}

func (b *BridgeServer) handleMediaTools(w http.ResponseWriter, r *http.Request) {
	if b.settings == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, b.settings.GetMediaToolStatus())
}

func (b *BridgeServer) handleEnsureMediaTools(w http.ResponseWriter, r *http.Request) {
	if b.settings == nil || r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	var payload struct {
		ForceUpdate bool `json:"forceUpdate"`
	}
	_ = json.NewDecoder(r.Body).Decode(&payload)
	st, err := b.settings.EnsureVideoEngine(payload.ForceUpdate)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"status": st, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (b *BridgeServer) handleUpdaterVersion(w http.ResponseWriter, r *http.Request) {
	ver := b.version
	if b.settings != nil {
		ver = b.settings.GetAppVersion()
	}
	writeJSON(w, http.StatusOK, map[string]string{"version": ver})
}

func (b *BridgeServer) handleUpdaterCheck(w http.ResponseWriter, r *http.Request) {
	if b.settings == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "unavailable"})
		return
	}
	res, err := b.settings.CheckForUpdate()
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (b *BridgeServer) handleUpdaterDownload(w http.ResponseWriter, r *http.Request) {
	if b.settings == nil || r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	st, err := b.settings.StartUpdateDownload()
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"state": st, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusAccepted, st)
}

func (b *BridgeServer) handleUpdaterStatus(w http.ResponseWriter, r *http.Request) {
	if b.settings == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, b.settings.GetUpdateStatus())
}

func (b *BridgeServer) handleUpdaterCancel(w http.ResponseWriter, r *http.Request) {
	if b.settings == nil || r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	b.settings.CancelUpdateDownload()
	writeJSON(w, http.StatusOK, map[string]string{"status": "cancelled"})
}

func (b *BridgeServer) handleUpdaterInstall(w http.ResponseWriter, r *http.Request) {
	if b.settings == nil || r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	if err := b.settings.InstallUpdate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "installing"})
}

func (b *BridgeServer) handleQueues(w http.ResponseWriter, r *http.Request) {
	if b.queue == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "unavailable"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		list, err := b.queue.ListQueues()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, list)
	case http.MethodPost:
		var payload struct {
			Name          string `json:"name"`
			MaxConcurrent int    `json:"maxConcurrent"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
			return
		}
		if err := b.queue.CreateQueue(payload.Name, payload.MaxConcurrent); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"status": "ok"})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
	}
}

func (b *BridgeServer) handleQueueUpdate(w http.ResponseWriter, r *http.Request) {
	if b.queue == nil || r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	var q models.Queue
	if err := json.NewDecoder(r.Body).Decode(&q); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if err := b.queue.UpdateQueue(q); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (b *BridgeServer) handleQueueStart(w http.ResponseWriter, r *http.Request) {
	if b.queue == nil || r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	var payload struct {
		Name string `json:"name"`
	}
	_ = json.NewDecoder(r.Body).Decode(&payload)
	if err := b.queue.StartQueue(payload.Name); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (b *BridgeServer) handleQueueStop(w http.ResponseWriter, r *http.Request) {
	if b.queue == nil || r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	var payload struct {
		Name string `json:"name"`
	}
	_ = json.NewDecoder(r.Body).Decode(&payload)
	if err := b.queue.StopQueue(payload.Name); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (b *BridgeServer) handleWindowOpen(w http.ResponseWriter, r *http.Request) {
	if b.window == nil || r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	var payload struct {
		Mode  string `json:"mode"`
		Param string `json:"param"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if err := b.window.OpenChildWindow(payload.Mode, payload.Param); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (b *BridgeServer) handleShowMainWindow(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "not allowed"})
		return
	}
	b.mu.RLock()
	fn := b.showMain
	b.mu.RUnlock()
	if fn != nil {
		fn()
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

var wsUpgrader = websocket.Upgrader{
	ReadBufferSize:  1024,
	WriteBufferSize: 4096,
	CheckOrigin: func(r *http.Request) bool {
		return isAllowedBridgeOrigin(r.Header.Get("Origin"))
	},
}

func (b *BridgeServer) handleWebSocket(w http.ResponseWriter, r *http.Request) {
	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	b.mu.Lock()
	b.clients[conn] = struct{}{}
	b.mu.Unlock()

	defer func() {
		b.mu.Lock()
		delete(b.clients, conn)
		b.mu.Unlock()
		_ = conn.Close()
	}()

	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			return
		}
	}
}

func (b *BridgeServer) broadcastWS(msg any) {
	data, err := json.Marshal(msg)
	if err != nil {
		return
	}

	b.writeMu.Lock()
	defer b.writeMu.Unlock()

	b.mu.RLock()
	conns := make([]*websocket.Conn, 0, len(b.clients))
	for c := range b.clients {
		conns = append(conns, c)
	}
	b.mu.RUnlock()

	for _, c := range conns {
		_ = c.SetWriteDeadline(time.Now().Add(2 * time.Second))
		if err := c.WriteMessage(websocket.TextMessage, data); err != nil {
			b.mu.Lock()
			delete(b.clients, c)
			b.mu.Unlock()
			_ = c.Close()
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
