package repositories

import (
	"database/sql"
	"fmt"

	"ngun-x/app/models"
)

// QueueRepository manages persisted download queues and scheduler settings.
type QueueRepository struct {
	db *sql.DB
}

// NewQueueRepository creates a QueueRepository.
func NewQueueRepository(db *sql.DB) *QueueRepository {
	return &QueueRepository{db: db}
}

// FindAll returns all queues with item and active counts.
func (r *QueueRepository) FindAll() ([]models.Queue, error) {
	rows, err := r.db.Query(`
		SELECT q.id, q.name, q.max_concurrent, q.is_running, q.schedule_enabled,
		       q.start_time, q.stop_time, q.stop_on_complete, q.created_at,
		       (SELECT COUNT(1) FROM downloads d WHERE d.queue_name = q.name) AS item_count,
		       (SELECT COUNT(1) FROM downloads d WHERE d.queue_name = q.name AND d.status IN ('connecting', 'downloading', 'assembling')) AS active_count
		FROM queues q
		ORDER BY q.id ASC`)
	if err != nil {
		return nil, fmt.Errorf("list queues: %w", err)
	}
	defer rows.Close()

	result := make([]models.Queue, 0)
	for rows.Next() {
		var q models.Queue
		var isRunning, schedEnabled, stopOnComplete int
		if err := rows.Scan(
			&q.ID, &q.Name, &q.MaxConcurrent, &isRunning, &schedEnabled,
			&q.StartTime, &q.StopTime, &stopOnComplete, &q.CreatedAt,
			&q.ItemCount, &q.ActiveCount,
		); err != nil {
			return nil, err
		}
		q.IsRunning = isRunning != 0
		q.ScheduleEnabled = schedEnabled != 0
		q.StopOnComplete = stopOnComplete != 0
		result = append(result, q)
	}
	return result, rows.Err()
}

// FindByName looks up a single queue by name.
func (r *QueueRepository) FindByName(name string) (*models.Queue, error) {
	var q models.Queue
	var isRunning, schedEnabled, stopOnComplete int
	err := r.db.QueryRow(`
		SELECT id, name, max_concurrent, is_running, schedule_enabled,
		       start_time, stop_time, stop_on_complete, created_at
		FROM queues WHERE name = ?`, name).Scan(
		&q.ID, &q.Name, &q.MaxConcurrent, &isRunning, &schedEnabled,
		&q.StartTime, &q.StopTime, &stopOnComplete, &q.CreatedAt,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	q.IsRunning = isRunning != 0
	q.ScheduleEnabled = schedEnabled != 0
	q.StopOnComplete = stopOnComplete != 0
	return &q, nil
}

// Create inserts a new custom queue.
func (r *QueueRepository) Create(name string, maxConcurrent int) error {
	if maxConcurrent < 1 {
		maxConcurrent = 2
	}
	_, err := r.db.Exec(`INSERT INTO queues (name, max_concurrent) VALUES (?, ?)`, name, maxConcurrent)
	return err
}

// Update saves scheduler and concurrency settings for a queue.
func (r *QueueRepository) Update(q models.Queue) error {
	if q.MaxConcurrent < 1 {
		q.MaxConcurrent = 1
	}
	_, err := r.db.Exec(`
		UPDATE queues
		SET max_concurrent = ?, is_running = ?, schedule_enabled = ?,
		    start_time = ?, stop_time = ?, stop_on_complete = ?
		WHERE name = ?`,
		q.MaxConcurrent, boolToInt(q.IsRunning), boolToInt(q.ScheduleEnabled),
		q.StartTime, q.StopTime, boolToInt(q.StopOnComplete), q.Name,
	)
	return err
}

// SetRunning updates the running flag of a queue.
func (r *QueueRepository) SetRunning(name string, running bool) error {
	_, err := r.db.Exec(`UPDATE queues SET is_running = ? WHERE name = ?`, boolToInt(running), name)
	return err
}

// Delete removes a custom queue (protects the two default queues).
func (r *QueueRepository) Delete(name string) error {
	if name == "Main Download Queue" || name == "Synchronization Queue" {
		return fmt.Errorf("cannot delete built-in queue %q", name)
	}
	_, err := r.db.Exec(`DELETE FROM queues WHERE name = ?`, name)
	return err
}
