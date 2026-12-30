package models

import (
	"encoding/json"
	"time"
)

// DownloadStatus represents the lifecycle state of a download.
type DownloadStatus string

const (
	StatusQueued      DownloadStatus = "queued"
	StatusConnecting  DownloadStatus = "connecting"
	StatusDownloading DownloadStatus = "downloading"
	StatusPaused      DownloadStatus = "paused"
	StatusAssembling  DownloadStatus = "assembling"
	StatusCompleted   DownloadStatus = "completed"
	StatusError       DownloadStatus = "error"
)

// CompletionAction defines what NGUN-X executes when a download finishes.
type CompletionAction struct {
	Notify     bool `json:"notify"`
	OpenFile   bool `json:"openFile"`
	OpenFolder bool `json:"openFolder"`
	QuitApp    bool `json:"quitApp"`
}

// DefaultCompletionAction returns sensible default completion behavior.
func DefaultCompletionAction() CompletionAction {
	return CompletionAction{
		Notify:     true,
		OpenFile:   false,
		OpenFolder: false,
		QuitApp:    false,
	}
}

// Download represents a persisted download task row in SQLite.
type Download struct {
	ID               string            `json:"id"`
	URL              string            `json:"url"`
	FinalURL         string            `json:"finalUrl"`
	AudioURL         string            `json:"audioUrl,omitempty"`
	AudioSize        int64             `json:"audioSize,omitempty"`
	FileName         string            `json:"fileName"`
	SavePath         string            `json:"savePath"`
	Category         string            `json:"category"`
	QueueName        string            `json:"queueName"`
	TotalSize        int64             `json:"totalSize"`
	Downloaded       int64             `json:"downloaded"`
	Progress         float64           `json:"progress"`
	Status           DownloadStatus    `json:"status"`
	StatusText       string            `json:"statusText"`
	ResumeCapable    bool              `json:"resumeCapable"`
	Connections      int               `json:"connections"`
	SpeedLimitBPS    int64             `json:"speedLimitBps"`
	TransferRate     int64             `json:"transferRate"`
	TimeLeftSec      int64             `json:"timeLeftSec"`
	Description      string            `json:"description"`
	Headers          map[string]string `json:"headers"`
	Cookies          string            `json:"cookies"`
	UserAgent        string            `json:"userAgent"`
	Referer          string            `json:"referer"`
	CompletionAction CompletionAction  `json:"completionAction"`
	ErrorMessage     string            `json:"errorMessage"`
	LastTryAt        *time.Time        `json:"lastTryAt"`
	CompletedAt      *time.Time        `json:"completedAt"`
	CreatedAt        time.Time         `json:"createdAt"`
	UpdatedAt        time.Time         `json:"updatedAt"`
	Chunks           []Chunk           `json:"chunks,omitempty"`
}

// ComputeProgress calculates percentage progress (0..100).
func (d *Download) ComputeProgress() float64 {
	if d.Status == StatusCompleted {
		return 100
	}
	if d.TotalSize <= 0 {
		return 0
	}
	pct := (float64(d.Downloaded) / float64(d.TotalSize)) * 100
	if pct > 100 {
		return 100
	}
	if pct < 0 {
		return 0
	}
	return pct
}

// HeadersJSON serializes custom headers for SQLite storage.
func (d *Download) HeadersJSON() string {
	if len(d.Headers) == 0 {
		return "{}"
	}
	b, err := json.Marshal(d.Headers)
	if err != nil {
		return "{}"
	}
	return string(b)
}

// CompletionActionJSON serializes completion action flags for SQLite storage.
func (d *Download) CompletionActionJSON() string {
	b, err := json.Marshal(d.CompletionAction)
	if err != nil {
		return `{"notify":true,"openFile":false,"openFolder":false,"quitApp":false}`
	}
	return string(b)
}

// AddDownloadRequest represents the payload to create a new download from UI or browser bridge.
type AddDownloadRequest struct {
	URL               string            `json:"url"`
	SourceURL         string            `json:"sourceUrl,omitempty"`
	PreferredFormatID string            `json:"preferredFormatId,omitempty"`
	PreferredQuality  string            `json:"preferredQuality,omitempty"`
	AudioURL          string            `json:"audioUrl,omitempty"`
	AudioSize         int64             `json:"audioSize,omitempty"`
	FileSize          int64             `json:"fileSize,omitempty"`
	FileName          string            `json:"fileName"`
	SaveDir           string            `json:"saveDir"`
	Category          string            `json:"category"`
	QueueName         string            `json:"queueName"`
	Connections       int               `json:"connections"`
	SpeedLimitBPS     int64             `json:"speedLimitBps"`
	Description       string            `json:"description"`
	Headers           map[string]string `json:"headers"`
	Cookies           string            `json:"cookies"`
	UserAgent         string            `json:"userAgent"`
	Referer           string            `json:"referer"`
	StartImmediately  bool              `json:"startImmediately"`
	OpenWindow        bool              `json:"openWindow,omitempty"`
	IsHLS             bool              `json:"isHls,omitempty"`
	HLSManifest       string            `json:"hlsManifest,omitempty"`
	CompletionAction  *CompletionAction `json:"completionAction,omitempty"`
}

// ProbeResult returns metadata inspected via HEAD / Range request or video page extractor.
type ProbeResult struct {
	URL           string     `json:"url"`
	FinalURL      string     `json:"finalUrl"`
	FileName      string     `json:"fileName"`
	FileSize      int64      `json:"fileSize"`
	ContentType   string     `json:"contentType"`
	ResumeCapable bool       `json:"resumeCapable"`
	Category      string     `json:"category"`
	StatusCode    int        `json:"statusCode"`
	IsMediaPage   bool       `json:"isMediaPage"`
	Media         *MediaInfo `json:"media,omitempty"`
}

// MediaInfo describes a video/audio page detected from YouTube or an HTML5 webpage.
type MediaInfo struct {
	Platform        string        `json:"platform"`
	Title           string        `json:"title"`
	Author          string        `json:"author"`
	DurationSeconds int           `json:"durationSeconds"`
	ThumbnailURL    string        `json:"thumbnailUrl"`
	SourceURL       string        `json:"sourceUrl"`
	Extractor       string        `json:"extractor"`
	Formats         []MediaFormat `json:"formats"`
}

// MediaFormat represents one selectable downloadable stream (or muxed video+audio pair).
type MediaFormat struct {
	ID            string `json:"id"`
	Label         string `json:"label"`
	Quality       string `json:"quality"`
	Container     string `json:"container"`
	VideoCodec    string `json:"videoCodec,omitempty"`
	AudioCodec    string `json:"audioCodec,omitempty"`
	URL           string `json:"url"`
	AudioURL      string `json:"audioUrl,omitempty"`
	FileSize      int64  `json:"fileSize"`
	AudioSize     int64  `json:"audioSize,omitempty"`
	HasVideo      bool   `json:"hasVideo"`
	HasAudio      bool   `json:"hasAudio"`
	NeedsMux      bool   `json:"needsMux"`
	SuggestedName string `json:"suggestedName"`
	Category      string `json:"category"`
	UserAgent     string `json:"userAgent,omitempty"`
	Referer       string `json:"referer,omitempty"`
}

// ProgressSnapshot is broadcast every 250-500ms to the Wails UI and WebSocket clients.
type ProgressSnapshot struct {
	DownloadID    string          `json:"downloadId"`
	Status        DownloadStatus  `json:"status"`
	StatusText    string          `json:"statusText"`
	TotalSize     int64           `json:"totalSize"`
	Downloaded    int64           `json:"downloaded"`
	Progress      float64         `json:"progress"`
	TransferRate  int64           `json:"transferRate"`
	TimeLeftSec   int64           `json:"timeLeftSec"`
	ResumeCapable bool            `json:"resumeCapable"`
	SpeedLimitBPS int64           `json:"speedLimitBps"`
	ErrorMessage  string          `json:"errorMessage,omitempty"`
	Chunks        []ChunkProgress `json:"chunks"`
}
