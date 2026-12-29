package repositories

import (
	"database/sql"
	"fmt"
	"time"

	"ngun-x/app/models"
)

// ChunkRepository handles persistence of per-connection byte segments.
type ChunkRepository struct {
	db *sql.DB
}

// NewChunkRepository creates a new ChunkRepository.
func NewChunkRepository(db *sql.DB) *ChunkRepository {
	return &ChunkRepository{db: db}
}

// ReplaceForDownload atomically replaces all chunk records for a download.
func (r *ChunkRepository) ReplaceForDownload(downloadID string, chunks []models.Chunk) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin replace chunks: %w", err)
	}

	if _, err := tx.Exec(`DELETE FROM chunks WHERE download_id = ?`, downloadID); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("delete old chunks: %w", err)
	}

	stmt, err := tx.Prepare(`
		INSERT INTO chunks (download_id, chunk_index, start_byte, end_byte, downloaded, status, info, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("prepare insert chunk: %w", err)
	}
	defer stmt.Close()

	now := time.Now().UTC()
	for _, c := range chunks {
		if _, err := stmt.Exec(downloadID, c.Index, c.StartByte, c.EndByte, c.Downloaded, string(c.Status), c.Info, now); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("insert chunk %d: %w", c.Index, err)
		}
	}

	return tx.Commit()
}

// FindByDownloadID loads all persisted chunks ordered by connection index.
func (r *ChunkRepository) FindByDownloadID(downloadID string) ([]models.Chunk, error) {
	rows, err := r.db.Query(`
		SELECT id, download_id, chunk_index, start_byte, end_byte, downloaded, status, info, updated_at
		FROM chunks
		WHERE download_id = ?
		ORDER BY chunk_index ASC`, downloadID)
	if err != nil {
		return nil, fmt.Errorf("find chunks: %w", err)
	}
	defer rows.Close()

	chunks := make([]models.Chunk, 0)
	for rows.Next() {
		var c models.Chunk
		var status string
		if err := rows.Scan(&c.ID, &c.DownloadID, &c.Index, &c.StartByte, &c.EndByte, &c.Downloaded, &status, &c.Info, &c.UpdatedAt); err != nil {
			return nil, err
		}
		c.Status = models.ChunkStatus(status)
		chunks = append(chunks, c)
	}
	return chunks, rows.Err()
}

// BatchUpdateProgress persists latest offsets and statuses for all chunks in one WAL transaction.
func (r *ChunkRepository) BatchUpdateProgress(downloadID string, chunks []models.ChunkProgress) error {
	if len(chunks) == 0 {
		return nil
	}

	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin batch chunk update: %w", err)
	}

	stmt, err := tx.Prepare(`
		UPDATE chunks
		SET downloaded = ?, status = ?, info = ?, updated_at = ?
		WHERE download_id = ? AND chunk_index = ?`)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	defer stmt.Close()

	now := time.Now().UTC()
	for _, c := range chunks {
		if _, err := stmt.Exec(c.Downloaded, string(c.Status), c.Info, now, downloadID, c.Index); err != nil {
			_ = tx.Rollback()
			return err
		}
	}

	return tx.Commit()
}

// DeleteByDownloadID removes all chunks for a download.
func (r *ChunkRepository) DeleteByDownloadID(downloadID string) error {
	_, err := r.db.Exec(`DELETE FROM chunks WHERE download_id = ?`, downloadID)
	return err
}
