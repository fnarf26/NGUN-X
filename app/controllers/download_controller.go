package controllers

import (
	"context"
	"fmt"
	"sync"
	"time"

	"ngun-x/app/models"
	"ngun-x/app/repositories"
	"ngun-x/app/services"
	"ngun-x/utils"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// DownloadController exposes download operations to both the Wails frontend and Localhost API.
type DownloadController struct {
	mu           sync.RWMutex
	wailsCtx     context.Context
	downloadRepo *repositories.DownloadRepository
	engine       *services.DownloadEngineService
	events       *services.EventBus
}

// NewDownloadController constructs a DownloadController.
func NewDownloadController(
	downloadRepo *repositories.DownloadRepository,
	engine *services.DownloadEngineService,
	events *services.EventBus,
) *DownloadController {
	return &DownloadController{
		downloadRepo: downloadRepo,
		engine:       engine,
		events:       events,
	}
}

// SetContext attaches the Wails runtime context after startup.
func (c *DownloadController) SetContext(ctx context.Context) {
	c.mu.Lock()
	c.wailsCtx = ctx
	c.mu.Unlock()
}

// ListDownloads returns all downloads from SQLite enriched with live in-memory metrics.
func (c *DownloadController) ListDownloads() ([]models.Download, error) {
	list, err := c.downloadRepo.FindAll()
	if err != nil {
		return nil, err
	}
	for i := range list {
		if snap, err := c.engine.GetLiveSnapshot(list[i].ID); err == nil && snap != nil {
			list[i].Downloaded = snap.Downloaded
			list[i].TotalSize = snap.TotalSize
			list[i].Progress = snap.Progress
			list[i].TransferRate = snap.TransferRate
			list[i].TimeLeftSec = snap.TimeLeftSec
			list[i].Status = snap.Status
			list[i].StatusText = snap.StatusText
		}
	}
	return list, nil
}

// GetDownload fetches a single download along with its current chunks.
func (c *DownloadController) GetDownload(id string) (*models.Download, error) {
	return c.downloadRepo.FindByID(id)
}

// GetProgressSnapshot returns real-time progress and per-connection chunk telemetry.
func (c *DownloadController) GetProgressSnapshot(id string) (*models.ProgressSnapshot, error) {
	return c.engine.GetLiveSnapshot(id)
}

// ProbeURL inspects a remote URL via HEAD / Range probe or video page extractor before adding a download.
func (c *DownloadController) ProbeURL(rawURL, cookies, userAgent, referer string) (*models.ProbeResult, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	return c.engine.ProbeURL(ctx, rawURL, nil, cookies, userAgent, referer)
}

// AddDownload registers a new download and starts it if req.StartImmediately is true.
func (c *DownloadController) AddDownload(req models.AddDownloadRequest) (*models.Download, error) {
	return c.engine.AddDownload(req)
}

// PrewarmYouTube starts resolving YouTube streams in the background while Download File Info is open.
func (c *DownloadController) PrewarmYouTube(req models.AddDownloadRequest) {
	c.engine.PrewarmYouTubeFromRequest(req)
}

// StartDownload starts or resumes a download.
func (c *DownloadController) StartDownload(id string) error {
	return c.engine.StartDownload(id)
}

// ResumeDownload resumes a paused, queued, or errored download.
func (c *DownloadController) ResumeDownload(id string) error {
	return c.engine.StartDownload(id)
}

// StopDownload pauses an active download.
func (c *DownloadController) StopDownload(id string) error {
	return c.engine.StopDownload(id)
}

// StopAll pauses all currently active downloads.
func (c *DownloadController) StopAll() error {
	return c.engine.StopAll()
}

// DeleteDownload removes a download entry and optionally removes the file from disk.
func (c *DownloadController) DeleteDownload(id string, deleteFromDisk bool) error {
	return c.engine.DeleteDownload(id, deleteFromDisk)
}

// DeleteMultiple removes multiple downloads in one call.
func (c *DownloadController) DeleteMultiple(ids []string, deleteFromDisk bool) error {
	for _, id := range ids {
		if err := c.engine.DeleteDownload(id, deleteFromDisk); err != nil {
			return err
		}
	}
	return nil
}

// DeleteCompleted removes all completed downloads from the list (preserves files on disk).
func (c *DownloadController) DeleteCompleted() (int64, error) {
	return c.engine.DeleteCompleted()
}

// SetDownloadSpeedLimit updates a download's real-time speed limit in bytes/sec.
func (c *DownloadController) SetDownloadSpeedLimit(id string, limitBPS int64) error {
	return c.engine.SetDownloadSpeedLimit(id, limitBPS)
}

// SetCompletionAction updates the per-download "Options on completion" flags.
func (c *DownloadController) SetCompletionAction(id string, action models.CompletionAction) error {
	return c.engine.SetCompletionAction(id, action)
}

// MoveToQueue moves a download into a different queue.
func (c *DownloadController) MoveToQueue(id, queueName string) error {
	if err := c.downloadRepo.UpdateQueue(id, queueName); err != nil {
		return err
	}
	if dl, err := c.downloadRepo.FindByID(id); err == nil && dl != nil {
		c.events.Emit("download:updated", dl)
	}
	return nil
}

// OpenFile opens the completed file using the OS default application.
func (c *DownloadController) OpenFile(id string) error {
	dl, err := c.downloadRepo.FindByID(id)
	if err != nil || dl == nil {
		return fmt.Errorf("download not found")
	}
	return utils.OpenFile(dl.SavePath)
}

// OpenFolder reveals the file in Windows Explorer / Linux file manager.
func (c *DownloadController) OpenFolder(id string) error {
	dl, err := c.downloadRepo.FindByID(id)
	if err != nil || dl == nil {
		return fmt.Errorf("download not found")
	}
	return utils.OpenFolder(dl.SavePath)
}

// SelectSaveDirectory opens a native OS folder picker dialog via Wails runtime.
func (c *DownloadController) SelectSaveDirectory(defaultDir string) (string, error) {
	c.mu.RLock()
	ctx := c.wailsCtx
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
