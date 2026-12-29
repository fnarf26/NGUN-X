package repositories

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"ngun-x/app/models"
)

// DownloadRepository handles SQLite persistence for downloads.
type DownloadRepository struct {
	db *sql.DB
}

// NewDownloadRepository creates a new DownloadRepository.
func NewDownloadRepository(db *sql.DB) *DownloadRepository {
	return &DownloadRepository{db: db}
}

// Create inserts a new download record.
func (r *DownloadRepository) Create(d *models.Download) error {
	now := time.Now().UTC()
	if d.CreatedAt.IsZero() {
		d.CreatedAt = now
	}
	d.UpdatedAt = now

	_, err := r.db.Exec(`
		INSERT INTO downloads (
			id, url, final_url, audio_url, audio_size, file_name, save_path, category, queue_name,
			total_size, downloaded, status, status_text, resume_capable,
			connections, speed_limit_bps, transfer_rate, time_left_sec,
			description, headers_json, cookies, user_agent, referer,
			completion_action, error_message, last_try_at, completed_at,
			created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		d.ID, d.URL, d.FinalURL, d.AudioURL, d.AudioSize, d.FileName, d.SavePath, d.Category, d.QueueName,
		d.TotalSize, d.Downloaded, string(d.Status), d.StatusText, boolToInt(d.ResumeCapable),
		d.Connections, d.SpeedLimitBPS, d.TransferRate, d.TimeLeftSec,
		d.Description, d.HeadersJSON(), d.Cookies, d.UserAgent, d.Referer,
		d.CompletionActionJSON(), d.ErrorMessage, d.LastTryAt, d.CompletedAt,
		d.CreatedAt, d.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("insert download: %w", err)
	}
	return nil
}

// FindByID fetches a single download by ID.
func (r *DownloadRepository) FindByID(id string) (*models.Download, error) {
	row := r.db.QueryRow(selectDownloadCols+` WHERE id = ?`, id)
	d, err := scanDownload(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("find download by id: %w", err)
	}
	return d, nil
}

// FindAll returns all downloads sorted by creation time descending.
func (r *DownloadRepository) FindAll() ([]models.Download, error) {
	rows, err := r.db.Query(selectDownloadCols + ` ORDER BY created_at DESC`)
	if err != nil {
		return nil, fmt.Errorf("list downloads: %w", err)
	}
	defer rows.Close()

	result := make([]models.Download, 0)
	for rows.Next() {
		d, err := scanDownload(rows)
		if err != nil {
			return nil, fmt.Errorf("scan download: %w", err)
		}
		result = append(result, *d)
	}
	return result, rows.Err()
}

// FindByQueue returns downloads belonging to a specific queue ordered FIFO.
func (r *DownloadRepository) FindByQueue(queueName string) ([]models.Download, error) {
	rows, err := r.db.Query(selectDownloadCols+` WHERE queue_name = ? ORDER BY created_at ASC`, queueName)
	if err != nil {
		return nil, fmt.Errorf("find downloads by queue: %w", err)
	}
	defer rows.Close()

	result := make([]models.Download, 0)
	for rows.Next() {
		d, err := scanDownload(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, *d)
	}
	return result, rows.Err()
}

// Update persists full mutable fields of a download.
func (r *DownloadRepository) Update(d *models.Download) error {
	d.UpdatedAt = time.Now().UTC()
	_, err := r.db.Exec(`
		UPDATE downloads SET
			url = ?, final_url = ?, audio_url = ?, audio_size = ?, file_name = ?, save_path = ?, category = ?, queue_name = ?,
			total_size = ?, downloaded = ?, status = ?, status_text = ?, resume_capable = ?,
			connections = ?, speed_limit_bps = ?, transfer_rate = ?, time_left_sec = ?,
			description = ?, headers_json = ?, cookies = ?, user_agent = ?, referer = ?,
			completion_action = ?, error_message = ?, last_try_at = ?, completed_at = ?,
			updated_at = ?
		WHERE id = ?`,
		d.URL, d.FinalURL, d.AudioURL, d.AudioSize, d.FileName, d.SavePath, d.Category, d.QueueName,
		d.TotalSize, d.Downloaded, string(d.Status), d.StatusText, boolToInt(d.ResumeCapable),
		d.Connections, d.SpeedLimitBPS, d.TransferRate, d.TimeLeftSec,
		d.Description, d.HeadersJSON(), d.Cookies, d.UserAgent, d.Referer,
		d.CompletionActionJSON(), d.ErrorMessage, d.LastTryAt, d.CompletedAt,
		d.UpdatedAt, d.ID,
	)
	if err != nil {
		return fmt.Errorf("update download: %w", err)
	}
	return nil
}

// UpdateProgress updates progress counters quickly without rewriting metadata columns.
func (r *DownloadRepository) UpdateProgress(id string, downloaded, totalSize, transferRate, timeLeftSec int64, status models.DownloadStatus, statusText string) error {
	_, err := r.db.Exec(`
		UPDATE downloads
		SET downloaded = ?, total_size = ?, transfer_rate = ?, time_left_sec = ?,
		    status = ?, status_text = ?, updated_at = ?
		WHERE id = ?`,
		downloaded, totalSize, transferRate, timeLeftSec, string(status), statusText, time.Now().UTC(), id,
	)
	return err
}

// UpdateSpeedLimit persists per-download speed limit in bytes/sec.
func (r *DownloadRepository) UpdateSpeedLimit(id string, limitBPS int64) error {
	_, err := r.db.Exec(`UPDATE downloads SET speed_limit_bps = ?, updated_at = ? WHERE id = ?`, limitBPS, time.Now().UTC(), id)
	return err
}

// UpdateCompletionAction persists per-download completion action JSON.
func (r *DownloadRepository) UpdateCompletionAction(id string, action models.CompletionAction) error {
	raw, err := json.Marshal(action)
	if err != nil {
		return err
	}
	_, err = r.db.Exec(`UPDATE downloads SET completion_action = ?, updated_at = ? WHERE id = ?`, string(raw), time.Now().UTC(), id)
	return err
}

// UpdateQueue reassigns a download to another queue.
func (r *DownloadRepository) UpdateQueue(id, queueName string) error {
	_, err := r.db.Exec(`UPDATE downloads SET queue_name = ?, updated_at = ? WHERE id = ?`, queueName, time.Now().UTC(), id)
	return err
}

// ResetActiveToPaused marks any downloads left active from a prior crash/shutdown as paused.
func (r *DownloadRepository) ResetActiveToPaused() error {
	_, err := r.db.Exec(`
		UPDATE downloads
		SET status = ?, status_text = 'Paused', transfer_rate = 0, time_left_sec = -1, updated_at = ?
		WHERE status IN ('connecting', 'downloading', 'assembling')`,
		string(models.StatusPaused), time.Now().UTC(),
	)
	return err
}

// Delete removes a download (chunks cascade via ON DELETE CASCADE).
func (r *DownloadRepository) Delete(id string) error {
	_, err := r.db.Exec(`DELETE FROM downloads WHERE id = ?`, id)
	return err
}

// DeleteCompleted removes all completed download rows and returns the count deleted.
func (r *DownloadRepository) DeleteCompleted() (int64, error) {
	res, err := r.db.Exec(`DELETE FROM downloads WHERE status = ?`, string(models.StatusCompleted))
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// GetSummary returns counts for sidebar tree nodes.
func (r *DownloadRepository) GetSummary() (models.CategorySummary, error) {
	summary := models.CategorySummary{
		CategoryCounts: make(map[string]int),
		QueueCounts:    make(map[string]int),
	}

	rows, err := r.db.Query(`SELECT status, category, queue_name, COUNT(1) FROM downloads GROUP BY status, category, queue_name`)
	if err != nil {
		return summary, err
	}
	defer rows.Close()

	for rows.Next() {
		var status, category, queueName string
		var cnt int
		if err := rows.Scan(&status, &category, &queueName, &cnt); err != nil {
			return summary, err
		}
		summary.AllCount += cnt
		if status == string(models.StatusCompleted) {
			summary.FinishedCount += cnt
		} else {
			summary.UnfinishedCount += cnt
		}
		summary.CategoryCounts[category] += cnt
		if queueName != "" {
			summary.QueueCounts[queueName] += cnt
		}
	}
	return summary, rows.Err()
}

const selectDownloadCols = `
	SELECT
		id, url, final_url, audio_url, audio_size, file_name, save_path, category, queue_name,
		total_size, downloaded, status, status_text, resume_capable,
		connections, speed_limit_bps, transfer_rate, time_left_sec,
		description, headers_json, cookies, user_agent, referer,
		completion_action, error_message, last_try_at, completed_at,
		created_at, updated_at
	FROM downloads`

type scanner interface {
	Scan(dest ...any) error
}

func scanDownload(s scanner) (*models.Download, error) {
	var (
		d                models.Download
		status           string
		resumeInt        int
		headersJSON      string
		completionJSON   string
		lastTry          sql.NullTime
		completedAt      sql.NullTime
	)

	err := s.Scan(
		&d.ID, &d.URL, &d.FinalURL, &d.AudioURL, &d.AudioSize, &d.FileName, &d.SavePath, &d.Category, &d.QueueName,
		&d.TotalSize, &d.Downloaded, &status, &d.StatusText, &resumeInt,
		&d.Connections, &d.SpeedLimitBPS, &d.TransferRate, &d.TimeLeftSec,
		&d.Description, &headersJSON, &d.Cookies, &d.UserAgent, &d.Referer,
		&completionJSON, &d.ErrorMessage, &lastTry, &completedAt,
		&d.CreatedAt, &d.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}

	d.Status = models.DownloadStatus(status)
	d.ResumeCapable = resumeInt != 0
	if lastTry.Valid {
		t := lastTry.Time
		d.LastTryAt = &t
	}
	if completedAt.Valid {
		t := completedAt.Time
		d.CompletedAt = &t
	}
	d.Headers = make(map[string]string)
	if headersJSON != "" {
		_ = json.Unmarshal([]byte(headersJSON), &d.Headers)
	}
	d.CompletionAction = models.DefaultCompletionAction()
	if completionJSON != "" {
		_ = json.Unmarshal([]byte(completionJSON), &d.CompletionAction)
	}
	d.Progress = d.ComputeProgress()

	return &d, nil
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}
