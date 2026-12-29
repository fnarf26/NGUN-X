package controllers

import (
	"ngun-x/app/models"
	"ngun-x/app/repositories"
	"ngun-x/app/services"
)

// QueueController exposes queue and scheduler management to the Wails UI.
type QueueController struct {
	queueRepo *repositories.QueueRepository
	scheduler *services.QueueSchedulerService
}

// NewQueueController constructs a QueueController.
func NewQueueController(
	queueRepo *repositories.QueueRepository,
	scheduler *services.QueueSchedulerService,
) *QueueController {
	return &QueueController{
		queueRepo: queueRepo,
		scheduler: scheduler,
	}
}

// ListQueues returns all configured queues with counts.
func (c *QueueController) ListQueues() ([]models.Queue, error) {
	return c.queueRepo.FindAll()
}

// CreateQueue creates a new custom download queue.
func (c *QueueController) CreateQueue(name string, maxConcurrent int) error {
	return c.queueRepo.Create(name, maxConcurrent)
}

// UpdateQueue saves concurrency and schedule configuration for a queue.
func (c *QueueController) UpdateQueue(q models.Queue) error {
	return c.queueRepo.Update(q)
}

// DeleteQueue deletes a non-built-in queue.
func (c *QueueController) DeleteQueue(name string) error {
	return c.queueRepo.Delete(name)
}

// StartQueue begins processing downloads in the specified queue.
func (c *QueueController) StartQueue(name string) error {
	return c.scheduler.StartQueue(name)
}

// StopQueue stops the specified queue and pauses its active downloads.
func (c *QueueController) StopQueue(name string) error {
	return c.scheduler.StopQueue(name)
}
