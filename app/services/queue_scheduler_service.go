package services

import (
	"context"
	"sync"
	"time"

	"ngun-x/app/models"
	"ngun-x/app/repositories"
)

// QueueSchedulerService runs queued downloads respecting concurrency caps and optional time schedules.
type QueueSchedulerService struct {
	queueRepo    *repositories.QueueRepository
	downloadRepo *repositories.DownloadRepository
	engine       *DownloadEngineService
	events       *EventBus

	mu     sync.Mutex
	cancel context.CancelFunc
}

// NewQueueSchedulerService constructs a QueueSchedulerService.
func NewQueueSchedulerService(
	queueRepo *repositories.QueueRepository,
	downloadRepo *repositories.DownloadRepository,
	engine *DownloadEngineService,
	events *EventBus,
) *QueueSchedulerService {
	s := &QueueSchedulerService{
		queueRepo:    queueRepo,
		downloadRepo: downloadRepo,
		engine:       engine,
		events:       events,
	}
	engine.SetOnTaskFinished(func(_ string, queueName string) {
		go s.ProcessQueue(queueName)
	})
	return s
}

// StartBackgroundLoop starts the lightweight 15-second schedule checker.
func (s *QueueSchedulerService) StartBackgroundLoop() {
	s.mu.Lock()
	if s.cancel != nil {
		s.mu.Unlock()
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel = cancel
	s.mu.Unlock()

	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				s.checkSchedules(now)
			}
		}
	}()
}

// StopBackgroundLoop stops the schedule checker goroutine.
func (s *QueueSchedulerService) StopBackgroundLoop() {
	s.mu.Lock()
	if s.cancel != nil {
		s.cancel()
		s.cancel = nil
	}
	s.mu.Unlock()
}

// StartQueue marks a queue as running and launches queued/paused downloads up to MaxConcurrent.
func (s *QueueSchedulerService) StartQueue(queueName string) error {
	if queueName == "" {
		queueName = "Main Download Queue"
	}
	if err := s.queueRepo.SetRunning(queueName, true); err != nil {
		return err
	}
	s.ProcessQueue(queueName)
	s.emitQueues()
	return nil
}

// StopQueue stops a running queue and pauses all active downloads in that queue.
func (s *QueueSchedulerService) StopQueue(queueName string) error {
	if queueName == "" {
		queueName = "Main Download Queue"
	}
	if err := s.queueRepo.SetRunning(queueName, false); err != nil {
		return err
	}

	items, err := s.downloadRepo.FindByQueue(queueName)
	if err == nil {
		for _, item := range items {
			if item.Status == models.StatusDownloading || item.Status == models.StatusConnecting {
				_ = s.engine.StopDownload(item.ID)
			}
		}
	}
	s.emitQueues()
	return nil
}

// ProcessQueue fills available concurrency slots for a running queue.
func (s *QueueSchedulerService) ProcessQueue(queueName string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	q, err := s.queueRepo.FindByName(queueName)
	if err != nil || q == nil || !q.IsRunning {
		return
	}

	activeInQueue := s.engine.ActiveCountInQueue(queueName)
	slots := q.MaxConcurrent - activeInQueue
	if slots <= 0 {
		return
	}

	items, err := s.downloadRepo.FindByQueue(queueName)
	if err != nil {
		return
	}

	startedAny := false
	hasPending := false
	for _, item := range items {
		if item.Status == models.StatusQueued || item.Status == models.StatusPaused {
			hasPending = true
			if slots > 0 {
				if err := s.engine.StartDownload(item.ID); err == nil {
					slots--
					startedAny = true
				}
			}
		}
	}

	if !hasPending && !startedAny && s.engine.ActiveCountInQueue(queueName) == 0 {
		_ = s.queueRepo.SetRunning(queueName, false)
	}
	s.emitQueues()
}

func (s *QueueSchedulerService) checkSchedules(now time.Time) {
	queues, err := s.queueRepo.FindAll()
	if err != nil {
		return
	}
	hhmm := now.Format("15:04")

	for _, q := range queues {
		if !q.ScheduleEnabled {
			continue
		}
		if q.StartTime != "" && q.StartTime == hhmm && !q.IsRunning {
			_ = s.StartQueue(q.Name)
		}
		if q.StopTime != "" && q.StopTime == hhmm && q.IsRunning {
			_ = s.StopQueue(q.Name)
		}
	}
}

func (s *QueueSchedulerService) emitQueues() {
	if queues, err := s.queueRepo.FindAll(); err == nil {
		s.events.Emit("queue:updated", queues)
	}
}
