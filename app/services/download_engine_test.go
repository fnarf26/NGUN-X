package services_test

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"ngun-x/app/models"
	"ngun-x/app/repositories"
	"ngun-x/app/services"
	"ngun-x/config"
	"ngun-x/database"
)

func setupTestEngine(t *testing.T) (*services.DownloadEngineService, *database.SQLite, *repositories.DownloadRepository, *repositories.ChunkRepository, *services.EventBus, string) {
	t.Helper()
	tmpDir := t.TempDir()

	appCfg := config.DefaultAppConfig()
	appCfg.DataDir = tmpDir
	appCfg.DefaultSaveDir = filepath.Join(tmpDir, "downloads")
	appCfg.ProgressTickMs = 100
	appCfg.PersistTickMs = 200

	dbCfg := config.DefaultDatabaseConfig(tmpDir)
	dlCfg := config.DefaultDownloaderConfig()

	db, err := database.Connect(dbCfg)
	if err != nil {
		t.Fatalf("connect sqlite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	// Verify WAL mode is active
	var mode string
	if err := db.DB.QueryRow(`PRAGMA journal_mode;`).Scan(&mode); err != nil {
		t.Fatalf("check journal_mode: %v", err)
	}
	if mode != "wal" {
		t.Fatalf("expected SQLite journal_mode=wal, got %q", mode)
	}

	dlRepo := repositories.NewDownloadRepository(db.DB)
	chunkRepo := repositories.NewChunkRepository(db.DB)
	catRepo := repositories.NewCategoryRepository(db.DB)
	setRepo := repositories.NewSettingRepository(db.DB, appCfg, dlCfg)

	events := services.NewEventBus()
	limiter := services.NewSpeedLimiterService(false, 0)
	assembler := services.NewFileAssemblerService(".ngunx")
	engine := services.NewDownloadEngineService(appCfg, dlCfg, dlRepo, chunkRepo, catRepo, setRepo, limiter, assembler, events)
	t.Cleanup(func() { engine.Shutdown() })

	return engine, db, dlRepo, chunkRepo, events, appCfg.DefaultSaveDir
}

func makePayload(size int) ([]byte, [32]byte) {
	data := make([]byte, size)
	for i := range data {
		data[i] = byte((i*31 + 17) & 0xff)
	}
	return data, sha256.Sum256(data)
}

func TestMultiThreadedSegmentedDownloadIntegrity(t *testing.T) {
	engine, _, dlRepo, chunkRepo, events, saveDir := setupTestEngine(t)

	// 4 MB deterministic payload (> 8 * 256KB so engine spawns 8 parallel chunks)
	payload, expectedHash := makePayload(4 * 1024 * 1024)
	var rangeRequests atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Range") != "" {
			rangeRequests.Add(1)
		}
		w.Header().Set("Content-Disposition", `attachment; filename="test_archive.zip"`)
		http.ServeContent(w, r, "test_archive.zip", time.Now(), bytes.NewReader(payload))
	}))
	defer srv.Close()

	completedCh := make(chan *models.Download, 1)
	var progressEvents atomic.Int32
	unsub := events.Subscribe(func(event string, data any) {
		switch event {
		case "download:progress":
			progressEvents.Add(1)
		case "download:completed":
			if dl, ok := data.(*models.Download); ok {
				select {
				case completedCh <- dl:
				default:
				}
			}
		}
	})
	defer unsub()

	dl, err := engine.AddDownload(models.AddDownloadRequest{
		URL:              srv.URL + "/files/test_archive.zip",
		SaveDir:          saveDir,
		Connections:      8,
		StartImmediately: true,
	})
	if err != nil {
		t.Fatalf("AddDownload failed: %v", err)
	}
	if dl.Category != "Compressed" {
		t.Fatalf("expected auto-detected category Compressed, got %q", dl.Category)
	}

	select {
	case finished := <-completedCh:
		if finished.Status != models.StatusCompleted {
			t.Fatalf("expected completed status, got %s", finished.Status)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("timed out waiting for multi-threaded download to complete")
	}

	// Verify 8 chunks were persisted and completed
	chunks, err := chunkRepo.FindByDownloadID(dl.ID)
	if err != nil {
		t.Fatalf("FindByDownloadID: %v", err)
	}
	if len(chunks) != 8 {
		t.Fatalf("expected 8 chunks, got %d", len(chunks))
	}
	for _, c := range chunks {
		if c.Status != models.ChunkCompleted {
			t.Errorf("chunk %d status = %s, want completed", c.Index, c.Status)
		}
	}

	// Verify final file SHA-256 matches original byte-for-byte
	finalRec, _ := dlRepo.FindByID(dl.ID)
	gotBytes, err := os.ReadFile(finalRec.SavePath)
	if err != nil {
		t.Fatalf("read finalized file: %v", err)
	}
	if sha256.Sum256(gotBytes) != expectedHash {
		t.Fatalf("downloaded file SHA-256 mismatch (got %d bytes, want %d bytes)", len(gotBytes), len(payload))
	}
	if rangeRequests.Load() < 8 {
		t.Fatalf("expected at least 8 HTTP Range requests, got %d", rangeRequests.Load())
	}
	if progressEvents.Load() == 0 {
		t.Fatal("expected at least one real-time download:progress event")
	}
}

func TestPauseResumeAndSpeedLimiterIntegrity(t *testing.T) {
	engine, _, dlRepo, chunkRepo, events, saveDir := setupTestEngine(t)

	// 2.5 MB payload with 4 connections
	payload, expectedHash := makePayload(2560 * 1024)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.ServeContent(w, r, "video.mp4", time.Now(), bytes.NewReader(payload))
	}))
	defer srv.Close()

	var mu sync.Mutex
	var completed *models.Download
	completedCh := make(chan struct{}, 1)
	unsub := events.Subscribe(func(event string, data any) {
		if event == "download:completed" {
			if dl, ok := data.(*models.Download); ok {
				mu.Lock()
				completed = dl
				mu.Unlock()
				select {
				case completedCh <- struct{}{}:
				default:
				}
			}
		}
	})
	defer unsub()

	// Start with a 200 KB/sec per-download speed limit so we can pause cleanly mid-transfer
	dl, err := engine.AddDownload(models.AddDownloadRequest{
		URL:              srv.URL + "/media/video.mp4",
		SaveDir:          saveDir,
		Connections:      4,
		SpeedLimitBPS:    200 * 1024,
		StartImmediately: true,
	})
	if err != nil {
		t.Fatalf("AddDownload: %v", err)
	}
	if dl.Category != "Video" {
		t.Fatalf("expected category Video, got %q", dl.Category)
	}

	// Let it download partially (~600ms at 200 KB/s => ~120KB-250KB, well under 2.5MB)
	time.Sleep(700 * time.Millisecond)

	if err := engine.StopDownload(dl.ID); err != nil {
		t.Fatalf("StopDownload: %v", err)
	}

	pausedRec, err := dlRepo.FindByID(dl.ID)
	if err != nil || pausedRec == nil {
		t.Fatalf("reload paused record: %v", err)
	}
	if pausedRec.Status != models.StatusPaused {
		t.Fatalf("expected paused status, got %s (downloaded=%d)", pausedRec.Status, pausedRec.Downloaded)
	}
	if pausedRec.Downloaded <= 0 || pausedRec.Downloaded >= pausedRec.TotalSize {
		t.Fatalf("expected partial progress on pause, got %d / %d", pausedRec.Downloaded, pausedRec.TotalSize)
	}

	// Verify chunk offsets were persisted to SQLite
	pausedChunks, err := chunkRepo.FindByDownloadID(dl.ID)
	if err != nil {
		t.Fatalf("load paused chunks: %v", err)
	}
	var sumChunkBytes int64
	for _, c := range pausedChunks {
		sumChunkBytes += c.Downloaded
	}
	if sumChunkBytes != pausedRec.Downloaded {
		t.Fatalf("persisted chunk sum %d != download.Downloaded %d", sumChunkBytes, pausedRec.Downloaded)
	}

	// Remove speed limit in real time and resume from persisted chunk offsets
	if err := engine.SetDownloadSpeedLimit(dl.ID, 0); err != nil {
		t.Fatalf("clear speed limit: %v", err)
	}
	if err := engine.StartDownload(dl.ID); err != nil {
		t.Fatalf("Resume StartDownload: %v", err)
	}

	select {
	case <-completedCh:
	case <-time.After(15 * time.Second):
		t.Fatal("timed out waiting for resumed download to complete")
	}

	mu.Lock()
	fin := completed
	mu.Unlock()
	if fin == nil || fin.Status != models.StatusCompleted {
		t.Fatalf("expected completed download after resume")
	}

	gotBytes, err := os.ReadFile(fin.SavePath)
	if err != nil {
		t.Fatalf("read resumed file: %v", err)
	}
	if sha256.Sum256(gotBytes) != expectedHash {
		t.Fatalf("resumed file SHA-256 mismatch! Pause/resume corrupted data (got %d bytes, want %d)", len(gotBytes), len(payload))
	}
	fmt.Printf("Verified pause/resume integrity: paused at %d bytes, completed %d bytes with matching SHA-256\n", pausedRec.Downloaded, len(gotBytes))
}
