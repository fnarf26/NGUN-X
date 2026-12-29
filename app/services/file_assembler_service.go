package services

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
)

// TargetFile wraps an open OS file handle supporting concurrent disjoint WriteAt
// operations from multiple chunk goroutines with minimal memory usage.
type TargetFile struct {
	file      *os.File
	FinalPath string
	TempPath  string
	mu        sync.Mutex // used only for sequential writes or close/finalize
	closed    bool
}

// WriteAt writes data directly at byte offset without moving the file cursor.
// Safe for concurrent calls across disjoint byte ranges.
func (tf *TargetFile) WriteAt(data []byte, offset int64) (int, error) {
	return tf.file.WriteAt(data, offset)
}

// WriteSequential appends data sequentially (used when Content-Length is unknown).
func (tf *TargetFile) WriteSequential(data []byte) (int, error) {
	tf.mu.Lock()
	defer tf.mu.Unlock()
	return tf.file.Write(data)
}

// Close safely closes the underlying file handle once.
func (tf *TargetFile) Close() error {
	tf.mu.Lock()
	defer tf.mu.Unlock()
	if tf.closed {
		return nil
	}
	tf.closed = true
	return tf.file.Close()
}

// FileAssemblerService manages pre-allocated streaming target files and atomic finalization.
type FileAssemblerService struct {
	tempExt string
}

// NewFileAssemblerService creates a FileAssemblerService.
func NewFileAssemblerService(tempExt string) *FileAssemblerService {
	if tempExt == "" {
		tempExt = ".ngunx"
	}
	return &FileAssemblerService{tempExt: tempExt}
}

// TempPath returns the temporary streaming path for a given final save path.
func (s *FileAssemblerService) TempPath(finalPath string) string {
	return finalPath + s.tempExt
}

// TempExists reports whether a resumable partial file exists on disk.
func (s *FileAssemblerService) TempExists(finalPath string) bool {
	info, err := os.Stat(s.TempPath(finalPath))
	return err == nil && !info.IsDir()
}

// PrepareFile opens (or creates & pre-sizes) the streaming temp file ready for concurrent WriteAt.
func (s *FileAssemblerService) PrepareFile(finalPath string, totalSize int64, resume bool) (*TargetFile, error) {
	if err := os.MkdirAll(filepath.Dir(finalPath), 0o755); err != nil {
		return nil, fmt.Errorf("create output directory: %w", err)
	}

	tempPath := s.TempPath(finalPath)
	flags := os.O_CREATE | os.O_RDWR
	if !resume {
		flags |= os.O_TRUNC
	}

	f, err := os.OpenFile(tempPath, flags, 0o644)
	if err != nil {
		return nil, fmt.Errorf("open temp file: %w", err)
	}

	if totalSize > 0 {
		stat, err := f.Stat()
		if err != nil {
			_ = f.Close()
			return nil, fmt.Errorf("stat temp file: %w", err)
		}
		if !resume || stat.Size() != totalSize {
			if err := f.Truncate(totalSize); err != nil {
				_ = f.Close()
				return nil, fmt.Errorf("pre-allocate file (%d bytes): %w", totalSize, err)
			}
		}
	}

	return &TargetFile{
		file:      f,
		FinalPath: finalPath,
		TempPath:  tempPath,
	}, nil
}

// Finalize syncs, verifies size (when known), closes, and atomically moves temp -> finalPath.
func (s *FileAssemblerService) Finalize(tf *TargetFile, expectedSize int64) error {
	tf.mu.Lock()
	if !tf.closed {
		if err := tf.file.Sync(); err != nil {
			_ = tf.file.Close()
			tf.closed = true
			tf.mu.Unlock()
			return fmt.Errorf("sync temp file: %w", err)
		}
		if expectedSize > 0 {
			info, err := tf.file.Stat()
			if err == nil && info.Size() != expectedSize {
				_ = tf.file.Close()
				tf.closed = true
				tf.mu.Unlock()
				return fmt.Errorf("size mismatch: expected %d bytes, got %d", expectedSize, info.Size())
			}
		}
		if err := tf.file.Close(); err != nil {
			tf.closed = true
			tf.mu.Unlock()
			return fmt.Errorf("close temp file: %w", err)
		}
		tf.closed = true
	}
	tf.mu.Unlock()

	// Remove existing file on Windows where os.Rename fails if target already exists
	if _, err := os.Stat(tf.FinalPath); err == nil {
		_ = os.Remove(tf.FinalPath)
	}

	if err := os.Rename(tf.TempPath, tf.FinalPath); err != nil {
		return fmt.Errorf("rename finalized file: %w", err)
	}
	return nil
}

// CleanupTemp deletes the temporary partial file if present.
func (s *FileAssemblerService) CleanupTemp(finalPath string) error {
	tempPath := s.TempPath(finalPath)
	if _, err := os.Stat(tempPath); err == nil {
		return os.Remove(tempPath)
	}
	return nil
}
