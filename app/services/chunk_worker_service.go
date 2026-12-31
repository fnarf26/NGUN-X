package services

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"ngun-x/app/models"
)

// ErrRangeNotSupported signals that a server rejected Range requests with 200 OK mid-download.
var ErrRangeNotSupported = errors.New("server does not support HTTP byte ranges")

// LiveChunk holds thread-safe runtime state for one connection segment.
type LiveChunk struct {
	Index      int
	StartByte  int64
	EndByte    int64
	downloaded atomic.Int64

	mu     sync.RWMutex
	status models.ChunkStatus
	info   string
}

// NewLiveChunk initializes a LiveChunk from a persisted models.Chunk.
func NewLiveChunk(c models.Chunk) *LiveChunk {
	lc := &LiveChunk{
		Index:     c.Index,
		StartByte: c.StartByte,
		EndByte:   c.EndByte,
		status:    c.Status,
		info:      c.Info,
	}
	lc.downloaded.Store(c.Downloaded)
	return lc
}

// Downloaded returns the exact number of bytes persisted/written for this chunk.
func (c *LiveChunk) Downloaded() int64 {
	return c.downloaded.Load()
}

// TotalBytes returns the assigned byte span for this chunk (0 if unknown length).
func (c *LiveChunk) TotalBytes() int64 {
	c.mu.RLock()
	start := c.StartByte
	end := c.EndByte
	c.mu.RUnlock()
	if end < 0 || end < start {
		return 0
	}
	return (end - start) + 1
}

// AddHLSProgress atomically records HLS segment bytes, updated span estimate, and status text.
func (c *LiveChunk) AddHLSProgress(addedBytes int64, estTotalBytes int64, info string) {
	dl := c.downloaded.Add(addedBytes)
	c.mu.Lock()
	c.StartByte = 0
	if estTotalBytes > 0 {
		c.EndByte = estTotalBytes - 1
	} else if dl > 0 {
		c.EndByte = dl - 1
	}
	c.status = models.ChunkDownloading
	c.info = info
	c.mu.Unlock()
}

// CompleteHLS marks an HLS worker chunk completed cleanly.
func (c *LiveChunk) CompleteHLS() {
	dl := c.downloaded.Load()
	c.mu.Lock()
	c.StartByte = 0
	if dl > 0 {
		c.EndByte = dl - 1
	}
	c.status = models.ChunkCompleted
	c.info = "Completed"
	c.mu.Unlock()
}

// SetState atomically updates the chunk's status and display info text.
func (c *LiveChunk) SetState(status models.ChunkStatus, info string) {
	c.mu.Lock()
	c.status = status
	c.info = info
	c.mu.Unlock()
}

// Snapshot returns a serializable ChunkProgress for UI rendering and DB persistence.
func (c *LiveChunk) Snapshot() models.ChunkProgress {
	dl := c.downloaded.Load()
	total := c.TotalBytes()
	var pct float64
	c.mu.RLock()
	st := c.status
	inf := c.info
	c.mu.RUnlock()

	if st == models.ChunkCompleted {
		pct = 100
	} else if total > 0 {
		pct = (float64(dl) / float64(total)) * 100
		if pct > 100 {
			pct = 100
		}
	}

	return models.ChunkProgress{
		Index:      c.Index,
		StartByte:  c.StartByte,
		EndByte:    c.EndByte,
		Downloaded: dl,
		TotalBytes: total,
		Progress:   pct,
		Status:     st,
		Info:       inf,
	}
}

// ChunkWorkParams bundles parameters needed by ChunkWorkerService to download one segment.
type ChunkWorkParams struct {
	DownloadID    string
	URL           string
	ResumeCapable bool
	Headers       map[string]string
	Cookies       string
	UserAgent     string
	Referer       string
	Target        *TargetFile
	Chunk         *LiveChunk
	MaxRetries    int
	RetryDelay    time.Duration
	BufferSize    int
	TotalChunks   int
}

// ChunkWorkerService downloads individual byte-range chunks concurrently with retry & rate limiting.
type ChunkWorkerService struct {
	httpClient   *http.Client
	speedLimiter *SpeedLimiterService
}

// NewChunkWorkerService constructs a ChunkWorkerService.
func NewChunkWorkerService(httpClient *http.Client, limiter *SpeedLimiterService) *ChunkWorkerService {
	return &ChunkWorkerService{
		httpClient:   httpClient,
		speedLimiter: limiter,
	}
}

// Execute runs the HTTP Range download loop for one chunk until completed, paused, or failed.
func (w *ChunkWorkerService) Execute(ctx context.Context, p ChunkWorkParams) error {
	chunk := p.Chunk
	expectedTotal := chunk.TotalBytes()

	if expectedTotal > 0 && chunk.Downloaded() >= expectedTotal {
		chunk.SetState(models.ChunkCompleted, "Completed")
		return nil
	}

	maxRetries := p.MaxRetries
	if maxRetries < 0 {
		maxRetries = 0
	}
	retryDelay := p.RetryDelay
	if retryDelay <= 0 {
		retryDelay = 2 * time.Second
	}

	var lastErr error
	transientExtra := 0
	for attempt := 0; attempt <= maxRetries+transientExtra; attempt++ {
		if ctx.Err() != nil {
			chunk.SetState(models.ChunkPaused, "Paused")
			return ctx.Err()
		}

		if attempt > 0 {
			totalTry := maxRetries + transientExtra
			chunk.SetState(models.ChunkConnecting, fmt.Sprintf("Retrying (%d/%d)...", attempt, totalTry))
			backoff := retryDelay * time.Duration(attempt)
			if backoff > 8*time.Second {
				backoff = 8 * time.Second
			}
			select {
			case <-ctx.Done():
				chunk.SetState(models.ChunkPaused, "Paused")
				return ctx.Err()
			case <-time.After(backoff):
			}
		}

		err := w.downloadOnce(ctx, p)
		if err == nil {
			chunk.SetState(models.ChunkCompleted, "Completed")
			return nil
		}

		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) || ctx.Err() != nil {
			chunk.SetState(models.ChunkPaused, "Paused")
			return ctx.Err()
		}

		if errors.Is(err, ErrRangeNotSupported) {
			chunk.SetState(models.ChunkError, "Range not supported")
			return err
		}

		// Fail fast on YouTube signed-URL 403/410 so DownloadEngineService can immediately refresh via yt-dlp
		if isYouTubeAuthExpiredErr(p.URL, err) {
			chunk.SetState(models.ChunkConnecting, "Refreshing YouTube link...")
			return err
		}

		// Grant up to 3 extra retries for transient TLS/network timeouts on flaky connections
		errLower := strings.ToLower(err.Error())
		if transientExtra < 3 && (strings.Contains(errLower, "tls handshake timeout") ||
			strings.Contains(errLower, "i/o timeout") ||
			strings.Contains(errLower, "connection reset")) {
			transientExtra++
		}

		lastErr = err
	}

	chunk.SetState(models.ChunkError, fmt.Sprintf("Error: %v", lastErr))
	return lastErr
}

func (w *ChunkWorkerService) downloadOnce(ctx context.Context, p ChunkWorkParams) error {
	chunk := p.Chunk
	currentDownloaded := chunk.Downloaded()
	expectedTotal := chunk.TotalBytes()
	if expectedTotal > 0 && currentDownloaded >= expectedTotal {
		return nil
	}

	chunk.SetState(models.ChunkConnecting, "Connecting...")

	reqCtx, cancelReq := context.WithCancel(ctx)
	defer cancelReq()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, p.URL, nil)
	if err != nil {
		return fmt.Errorf("build request: %w", err)
	}

	applyRequestHeaders(req, p.Headers, p.Cookies, p.UserAgent, p.Referer)

	isRanged := p.ResumeCapable && chunk.EndByte >= 0
	if isRanged {
		rangeStart := chunk.StartByte + currentDownloaded
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", rangeStart, chunk.EndByte))
		chunk.SetState(models.ChunkConnecting, fmt.Sprintf("Send GET (bytes=%d-%d)...", rangeStart, chunk.EndByte))
	} else {
		// Non-resumable single stream always restarts from 0
		chunk.downloaded.Store(0)
		currentDownloaded = 0
		chunk.SetState(models.ChunkConnecting, "Send GET...")
	}

	resp, err := w.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusPartialContent:
		// 206 Partial Content: ideal ranged response
	case http.StatusOK:
		if isRanged && (p.TotalChunks > 1 || currentDownloaded > 0) {
			return ErrRangeNotSupported
		}
		// Single non-ranged stream or chunk 1 from byte 0
		isRanged = false
		chunk.downloaded.Store(0)
		currentDownloaded = 0
	case http.StatusRequestedRangeNotSatisfiable:
		if expectedTotal > 0 && currentDownloaded >= expectedTotal {
			return nil
		}
		return fmt.Errorf("HTTP 416 Range Not Satisfiable")
	default:
		return fmt.Errorf("HTTP %d %s", resp.StatusCode, http.StatusText(resp.StatusCode))
	}

	chunk.SetState(models.ChunkDownloading, "Receiving data...")

	bufSize := p.BufferSize
	if bufSize <= 0 {
		bufSize = 32 * 1024
	}
	buf := make([]byte, bufSize)

	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		readCap := w.speedLimiter.MaxReadSize(p.DownloadID, len(buf))
		if expectedTotal > 0 {
			remaining := expectedTotal - currentDownloaded
			if remaining <= 0 {
				return nil
			}
			if remaining < int64(readCap) {
				readCap = int(remaining)
			}
		}

		// Abort & retry if a single network read stalls for >30s without data
		stallTimer := time.AfterFunc(30*time.Second, cancelReq)
		n, readErr := resp.Body.Read(buf[:readCap])
		stallTimer.Stop()

		if n > 0 {
			if err := w.speedLimiter.Wait(ctx, p.DownloadID, n); err != nil {
				return err
			}

			if chunk.EndByte >= 0 {
				offset := chunk.StartByte + currentDownloaded
				if _, writeErr := p.Target.WriteAt(buf[:n], offset); writeErr != nil {
					return fmt.Errorf("write at %d: %w", offset, writeErr)
				}
			} else {
				if _, writeErr := p.Target.WriteSequential(buf[:n]); writeErr != nil {
					return fmt.Errorf("write sequential: %w", writeErr)
				}
			}

			currentDownloaded += int64(n)
			chunk.downloaded.Store(currentDownloaded)
		}

		if readErr == io.EOF {
			if expectedTotal > 0 && currentDownloaded < expectedTotal {
				return fmt.Errorf("unexpected EOF (%d/%d bytes)", currentDownloaded, expectedTotal)
			}
			return nil
		}
		if readErr != nil {
			return readErr
		}
	}
}

func applyRequestHeaders(req *http.Request, headers map[string]string, cookies, userAgent, referer string) {
	isGoogleVideo := req.URL != nil && strings.Contains(strings.ToLower(req.URL.Hostname()), "googlevideo.com")

	if userAgent != "" {
		req.Header.Set("User-Agent", userAgent)
	}
	// Signed googlevideo.com URLs extracted by yt-dlp / InnerTube are self-authenticated via query
	// signature (sig/n/expire/ip); sending unrelated browser YouTube cookies causes HTTP 403 on Range/Resume.
	if cookies != "" && !isGoogleVideo {
		req.Header.Set("Cookie", cookies)
	}
	if referer != "" && !isGoogleVideo {
		req.Header.Set("Referer", referer)
	}
	for k, v := range headers {
		if k == "" || v == "" {
			continue
		}
		if isGoogleVideo {
			// Signed googlevideo URLs are self-contained; browser/page headers such as
			// Origin, Referer, X-Browser-* or X-Sec-CH-* can trigger HTTP 403.
			lk := strings.ToLower(k)
			if strings.HasPrefix(lk, "x-ngunx-") || strings.HasPrefix(lk, "x-browser-") ||
				strings.HasPrefix(lk, "x-sec-") || lk == "origin" || lk == "referer" || lk == "cookie" {
				continue
			}
			req.Header.Set(k, v)
			continue
		}
		if !strings.HasPrefix(strings.ToUpper(k), "X-NGUNX-") {
			req.Header.Set(k, v)
		}
	}
	// Avoid transparent gzip compression distorting Content-Length / byte offsets
	if isGoogleVideo || req.Header.Get("Accept-Encoding") == "" {
		req.Header.Set("Accept-Encoding", "identity")
	}
}
