package utils

import (
	"fmt"
	"math"
)

// FormatBytes formats a byte count into a clean human-readable string (e.g. "24.85 MB").
func FormatBytes(bytes int64) string {
	if bytes < 0 {
		return "Unknown"
	}
	if bytes == 0 {
		return "0 B"
	}
	const unit = 1024.0
	sizes := []string{"B", "KB", "MB", "GB", "TB"}
	exp := int(math.Log(float64(bytes)) / math.Log(unit))
	if exp >= len(sizes) {
		exp = len(sizes) - 1
	}
	val := float64(bytes) / math.Pow(unit, float64(exp))
	if exp == 0 {
		return fmt.Sprintf("%d B", bytes)
	}
	return fmt.Sprintf("%.2f %s", val, sizes[exp])
}

// FormatSpeed formats bytes/sec into a transfer rate string (e.g. "12.40 MB/sec").
func FormatSpeed(bytesPerSec int64) string {
	if bytesPerSec <= 0 {
		return "0 KB/sec"
	}
	return FormatBytes(bytesPerSec) + "/sec"
}

// CalculateETA computes remaining seconds given remaining bytes and transfer rate in bytes/sec.
// Returns -1 when unknown.
func CalculateETA(totalSize, downloaded, bytesPerSec int64) int64 {
	if totalSize <= 0 || bytesPerSec <= 0 {
		return -1
	}
	remaining := totalSize - downloaded
	if remaining <= 0 {
		return 0
	}
	return remaining / bytesPerSec
}

// FormatETA formats seconds into human-readable duration (e.g. "1 min 24 sec" or "12 sec").
func FormatETA(seconds int64) string {
	if seconds < 0 {
		return "Unknown"
	}
	if seconds == 0 {
		return "0 sec"
	}
	hours := seconds / 3600
	mins := (seconds % 3600) / 60
	secs := seconds % 60
	if hours > 0 {
		return fmt.Sprintf("%d hr %d min", hours, mins)
	}
	if mins > 0 {
		return fmt.Sprintf("%d min %d sec", mins, secs)
	}
	return fmt.Sprintf("%d sec", secs)
}
