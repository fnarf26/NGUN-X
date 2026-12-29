package models

import "time"

// ChunkStatus represents the state of an individual HTTP Range connection segment.
type ChunkStatus string

const (
	ChunkPending     ChunkStatus = "pending"
	ChunkConnecting  ChunkStatus = "connecting"
	ChunkDownloading ChunkStatus = "downloading"
	ChunkPaused      ChunkStatus = "paused"
	ChunkCompleted   ChunkStatus = "completed"
	ChunkError       ChunkStatus = "error"
)

// Chunk maps to a row in the SQLite `chunks` table.
type Chunk struct {
	ID         int64       `json:"id"`
	DownloadID string      `json:"downloadId"`
	Index      int         `json:"index"` // 1-based connection number (N.)
	StartByte  int64       `json:"startByte"`
	EndByte    int64       `json:"endByte"` // inclusive, -1 if unknown length
	Downloaded int64       `json:"downloaded"`
	Status     ChunkStatus `json:"status"`
	Info       string      `json:"info"`
	UpdatedAt  time.Time   `json:"updatedAt"`
}

// TotalBytes returns the total byte span assigned to this chunk.
func (c Chunk) TotalBytes() int64 {
	if c.EndByte < 0 || c.EndByte < c.StartByte {
		return 0
	}
	return (c.EndByte - c.StartByte) + 1
}

// ChunkProgress is a lightweight representation emitted in real-time UI updates.
type ChunkProgress struct {
	Index      int         `json:"index"`
	StartByte  int64       `json:"startByte"`
	EndByte    int64       `json:"endByte"`
	Downloaded int64       `json:"downloaded"`
	TotalBytes int64       `json:"totalBytes"`
	Progress   float64     `json:"progress"`
	Status     ChunkStatus `json:"status"`
	Info       string      `json:"info"`
}
