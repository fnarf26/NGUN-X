package routes_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"ngun-x/app/controllers"
	"ngun-x/app/models"
	"ngun-x/app/repositories"
	"ngun-x/app/services"
	"ngun-x/config"
	"ngun-x/database"
	"ngun-x/routes"
)

func TestLocalhostBridgeAPI(t *testing.T) {
	tmpDir := t.TempDir()
	appCfg := config.DefaultAppConfig()
	appCfg.DataDir = tmpDir
	appCfg.DefaultSaveDir = filepath.Join(tmpDir, "downloads")

	db, err := database.Connect(config.DefaultDatabaseConfig(tmpDir))
	if err != nil {
		t.Fatalf("connect db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	dlCfg := config.DefaultDownloaderConfig()
	dlRepo := repositories.NewDownloadRepository(db.DB)
	chunkRepo := repositories.NewChunkRepository(db.DB)
	catRepo := repositories.NewCategoryRepository(db.DB)
	setRepo := repositories.NewSettingRepository(db.DB, appCfg, dlCfg)

	events := services.NewEventBus()
	limiter := services.NewSpeedLimiterService(false, 0)
	assembler := services.NewFileAssemblerService(".ngunx")
	engine := services.NewDownloadEngineService(appCfg, dlCfg, dlRepo, chunkRepo, catRepo, setRepo, limiter, assembler, events)
	t.Cleanup(func() { engine.Shutdown() })

	dlCtrl := controllers.NewDownloadController(dlRepo, engine, events)

	// Bind on port 0 (OS-assigned ephemeral port on 127.0.0.1) via custom port selection
	bridge := routes.NewBridgeServer("127.0.0.1", 45899, "1.0.0", dlCtrl, events)
	if err := bridge.Start(); err != nil {
		t.Fatalf("start bridge: %v", err)
	}
	t.Cleanup(func() { _ = bridge.Stop() })

	if !bridge.IsRunning() {
		t.Fatal("expected bridge IsRunning() == true")
	}

	// 1. Check /api/v1/health
	resp, err := http.Get("http://" + bridge.Address() + "/api/v1/health")
	if err != nil {
		t.Fatalf("GET health: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("health status = %d, want 200", resp.StatusCode)
	}

	// 2. Test browser extension handoff via POST /api/v1/downloads with cookies & User-Agent
	var gotCookie, gotUA string
	fileSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotCookie = r.Header.Get("Cookie")
		gotUA = r.Header.Get("User-Agent")
		content := []byte("hello from browser extension handoff")
		http.ServeContent(w, r, "notes.pdf", time.Now(), bytes.NewReader(content))
	}))
	defer fileSrv.Close()

	body, _ := json.Marshal(models.AddDownloadRequest{
		URL:              fileSrv.URL + "/docs/notes.pdf",
		Cookies:          "sid=test-cookie-123",
		UserAgent:        "Mozilla/5.0 ExtensionTest",
		StartImmediately: true,
	})

	postResp, err := http.Post("http://"+bridge.Address()+"/api/v1/downloads", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatalf("POST /api/v1/downloads: %v", err)
	}
	defer postResp.Body.Close()
	if postResp.StatusCode != http.StatusCreated {
		t.Fatalf("POST downloads status = %d, want 201", postResp.StatusCode)
	}

	var created models.Download
	if err := json.NewDecoder(postResp.Body).Decode(&created); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if created.Category != "Documents" {
		t.Fatalf("expected Documents category, got %q", created.Category)
	}

	// Wait briefly for tiny file to complete
	time.Sleep(400 * time.Millisecond)

	if gotCookie != "sid=test-cookie-123" {
		t.Errorf("expected Cookie forwarded to server, got %q", gotCookie)
	}
	if gotUA != "Mozilla/5.0 ExtensionTest" {
		t.Errorf("expected User-Agent forwarded to server, got %q", gotUA)
	}

	// Test IDM-style Download File Info pending staging lifecycle (POST -> GET -> DELETE)
	pendingBody, _ := json.Marshal(models.AddDownloadRequest{
		URL:      "https://drive.usercontent.google.com/download?id=abc123",
		FileName: "OPLOVERZ PLUS - BLC 177 [1080p].mkv",
		FileSize: 569376768,
		Cookies:  "SID=gdrive-cookie",
	})
	pendResp, err := http.Post("http://"+bridge.Address()+"/api/v1/pending-downloads", "application/json", bytes.NewReader(pendingBody))
	if err != nil {
		t.Fatalf("POST /api/v1/pending-downloads: %v", err)
	}
	defer pendResp.Body.Close()
	if pendResp.StatusCode != http.StatusCreated {
		t.Fatalf("POST pending-downloads status = %d, want 201", pendResp.StatusCode)
	}
	var staged struct {
		Token   string                    `json:"token"`
		Request models.AddDownloadRequest `json:"request"`
	}
	if err := json.NewDecoder(pendResp.Body).Decode(&staged); err != nil {
		t.Fatalf("decode pending response: %v", err)
	}
	if staged.Token == "" {
		t.Fatalf("expected non-empty pending token")
	}

	getPend, err := http.Get("http://" + bridge.Address() + "/api/v1/pending-downloads/" + staged.Token)
	if err != nil {
		t.Fatalf("GET /api/v1/pending-downloads/{token}: %v", err)
	}
	defer getPend.Body.Close()
	if getPend.StatusCode != http.StatusOK {
		t.Fatalf("GET pending status = %d, want 200", getPend.StatusCode)
	}
	var loaded models.AddDownloadRequest
	if err := json.NewDecoder(getPend.Body).Decode(&loaded); err != nil {
		t.Fatalf("decode loaded pending: %v", err)
	}
	if loaded.FileName != "OPLOVERZ PLUS - BLC 177 [1080p].mkv" || loaded.FileSize != 569376768 || loaded.Cookies != "SID=gdrive-cookie" {
		t.Errorf("unexpected staged pending payload: %+v", loaded)
	}

	delReq, _ := http.NewRequest(http.MethodDelete, "http://"+bridge.Address()+"/api/v1/pending-downloads/"+staged.Token, nil)
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil {
		t.Fatalf("DELETE pending: %v", err)
	}
	_ = delResp.Body.Close()
	if delResp.StatusCode != http.StatusOK {
		t.Fatalf("DELETE pending status = %d, want 200", delResp.StatusCode)
	}
}
