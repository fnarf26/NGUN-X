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

	"github.com/gorilla/websocket"
)

// BridgeServer exposes a Localhost HTTP + WebSocket API (default 127.0.0.1:45890)
// so Chrome/Firefox browser extensions can hand off URLs, cookies, and User-Agents.
type BridgeServer struct {
	host       string
	port       int
	version    string
	download   *controllers.DownloadController
	events     *services.EventBus
	server     *http.Server
	unsub      func()

	mu      sync.RWMutex
	running bool
	address string
	clients map[*websocket.Conn]struct{}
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
	if port <= 0 {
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
	}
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

// Start binds to 127.0.0.1:<port> and starts serving HTTP & WebSocket endpoints in background.
func (b *BridgeServer) Start() error {
	addr := fmt.Sprintf("%s:%d", b.host, b.port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return fmt.Errorf("bind localhost bridge %s: %w", addr, err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/health", b.withCORS(b.handleHealth))
	mux.HandleFunc("/api/v1/probe", b.withCORS(b.handleProbe))
	mux.HandleFunc("/api/v1/downloads", b.withCORS(b.handleDownloads))
	mux.HandleFunc("/api/v1/downloads/", b.withCORS(b.handleDownloadByID))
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

func (b *BridgeServer) withCORS(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin == "" ||
			strings.HasPrefix(origin, "chrome-extension://") ||
			strings.HasPrefix(origin, "moz-extension://") ||
			strings.HasPrefix(origin, "http://localhost") ||
			strings.HasPrefix(origin, "http://127.0.0.1") {
			if origin != "" {
				w.Header().Set("Access-Control-Allow-Origin", origin)
			} else {
				w.Header().Set("Access-Control-Allow-Origin", "*")
			}
		}
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next(w, r)
	}
}

func (b *BridgeServer) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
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
		var req models.AddDownloadRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
			return
		}
		// Browser extension handoff defaults to immediate start unless explicitly queued
		if !req.StartImmediately && req.QueueName == "" {
			req.StartImmediately = true
		}
		dl, err := b.download.AddDownload(req)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusCreated, dl)

	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
	}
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
			if err := b.download.DeleteDownload(id, false); err != nil {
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
	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown action"})
	}
}

var wsUpgrader = websocket.Upgrader{
	ReadBufferSize:  1024,
	WriteBufferSize: 4096,
	CheckOrigin: func(r *http.Request) bool {
		origin := r.Header.Get("Origin")
		return origin == "" ||
			strings.HasPrefix(origin, "chrome-extension://") ||
			strings.HasPrefix(origin, "moz-extension://") ||
			strings.HasPrefix(origin, "http://localhost") ||
			strings.HasPrefix(origin, "http://127.0.0.1")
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
