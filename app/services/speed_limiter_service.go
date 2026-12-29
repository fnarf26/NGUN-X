package services

import (
	"context"
	"sync"

	"golang.org/x/time/rate"
)

const (
	minBurstBytes     = 4 * 1024   // 4 KB minimum burst for responsive low-rate throttling
	maxBurstBytes     = 512 * 1024 // 512 KB cap to prevent spiky throughput
)

// SpeedLimiterService implements token-bucket rate limiting (global & per-download)
// using golang.org/x/time/rate. Limits can be updated live in real time.
type SpeedLimiterService struct {
	mu              sync.RWMutex
	globalEnabled   bool
	globalLimitBPS  int64
	globalLimiter   *rate.Limiter
	downloadLimits  map[string]int64
	downloadLimiter map[string]*rate.Limiter
}

// NewSpeedLimiterService initializes the speed limiter service.
func NewSpeedLimiterService(globalEnabled bool, globalLimitBPS int64) *SpeedLimiterService {
	s := &SpeedLimiterService{
		globalEnabled:   globalEnabled,
		globalLimitBPS:  globalLimitBPS,
		downloadLimits:  make(map[string]int64),
		downloadLimiter: make(map[string]*rate.Limiter),
	}
	if globalEnabled && globalLimitBPS > 0 {
		s.globalLimiter = newTokenBucket(globalLimitBPS)
	}
	return s
}

func newTokenBucket(bps int64) *rate.Limiter {
	burst := computeBurst(bps)
	return rate.NewLimiter(rate.Limit(bps), burst)
}

func computeBurst(bps int64) int {
	// ~250ms of traffic as burst, clamped for smooth low & high limits
	burst := int(bps / 4)
	if burst < minBurstBytes {
		burst = minBurstBytes
	}
	if burst > maxBurstBytes {
		burst = maxBurstBytes
	}
	return burst
}

// SetGlobalLimit enables/disables and updates the global download speed cap in bytes/sec.
func (s *SpeedLimiterService) SetGlobalLimit(enabled bool, bytesPerSec int64) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.globalEnabled = enabled
	s.globalLimitBPS = bytesPerSec

	if !enabled || bytesPerSec <= 0 {
		s.globalLimiter = nil
		return
	}
	if s.globalLimiter == nil {
		s.globalLimiter = newTokenBucket(bytesPerSec)
	} else {
		s.globalLimiter.SetLimit(rate.Limit(bytesPerSec))
		s.globalLimiter.SetBurst(computeBurst(bytesPerSec))
	}
}

// GetGlobalLimit returns the current global speed limit configuration.
func (s *SpeedLimiterService) GetGlobalLimit() (bool, int64) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.globalEnabled, s.globalLimitBPS
}

// SetDownloadLimit sets or clears (<= 0) the per-download speed limit in bytes/sec.
func (s *SpeedLimiterService) SetDownloadLimit(downloadID string, bytesPerSec int64) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if bytesPerSec <= 0 {
		delete(s.downloadLimits, downloadID)
		delete(s.downloadLimiter, downloadID)
		return
	}

	s.downloadLimits[downloadID] = bytesPerSec
	if lim, ok := s.downloadLimiter[downloadID]; ok {
		lim.SetLimit(rate.Limit(bytesPerSec))
		lim.SetBurst(computeBurst(bytesPerSec))
	} else {
		s.downloadLimiter[downloadID] = newTokenBucket(bytesPerSec)
	}
}

// RemoveDownloadLimit cleans up per-download limiter state after completion or deletion.
func (s *SpeedLimiterService) RemoveDownloadLimit(downloadID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.downloadLimits, downloadID)
	delete(s.downloadLimiter, downloadID)
}

// MaxReadSize returns a safe read buffer size that fits inside active limiter bursts.
func (s *SpeedLimiterService) MaxReadSize(downloadID string, defaultSize int) int {
	s.mu.RLock()
	defer s.mu.RUnlock()

	size := defaultSize
	if s.globalLimiter != nil {
		if b := s.globalLimiter.Burst(); b < size {
			size = b
		}
	}
	if lim, ok := s.downloadLimiter[downloadID]; ok && lim != nil {
		if b := lim.Burst(); b < size {
			size = b
		}
	}
	if size < 1024 {
		size = 1024
	}
	return size
}

// Wait blocks until both global and per-download token buckets permit n bytes.
func (s *SpeedLimiterService) Wait(ctx context.Context, downloadID string, n int) error {
	if n <= 0 {
		return nil
	}

	s.mu.RLock()
	globalLim := s.globalLimiter
	dlLim := s.downloadLimiter[downloadID]
	s.mu.RUnlock()

	if dlLim != nil {
		if err := waitChunked(ctx, dlLim, n); err != nil {
			return err
		}
	}
	if globalLim != nil {
		if err := waitChunked(ctx, globalLim, n); err != nil {
			return err
		}
	}
	return nil
}

// waitChunked safely waits even if a live limit change temporarily shrank burst below n.
func waitChunked(ctx context.Context, lim *rate.Limiter, n int) error {
	remaining := n
	for remaining > 0 {
		burst := lim.Burst()
		if burst <= 0 {
			return nil
		}
		step := remaining
		if step > burst {
			step = burst
		}
		if err := lim.WaitN(ctx, step); err != nil {
			return err
		}
		remaining -= step
	}
	return nil
}
