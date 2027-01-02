package config

// DownloaderConfig holds default parameters for the multi-threaded engine.
type DownloaderConfig struct {
	DefaultConnections    int
	MaxConnections        int
	MinChunkSizeBytes     int64
	MaxConcurrentDownloads int
	BufferSizeBytes       int
	MaxRetries            int
	RetryDelaySeconds     int
	ConnectTimeoutSeconds int
	UserAgent             string
	GlobalSpeedLimitBPS   int64 // 0 = unlimited
	TempExtension         string
}

// DefaultDownloaderConfig returns high-speed defaults tuned for HTTP Range downloads.
func DefaultDownloaderConfig() DownloaderConfig {
	return DownloaderConfig{
		DefaultConnections:     8,
		MaxConnections:         32,
		MinChunkSizeBytes:      256 * 1024, // 256 KB minimum per segment
		MaxConcurrentDownloads: 4,
		BufferSizeBytes:        32 * 1024, // 32 KB streaming buffer
		MaxRetries:             3,
		RetryDelaySeconds:      2,
		ConnectTimeoutSeconds:  30,
		UserAgent:              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
		GlobalSpeedLimitBPS:    0,
		TempExtension:          ".ngunx",
	}
}
