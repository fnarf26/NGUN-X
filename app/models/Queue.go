package models

import "time"

// Queue defines a download queue and its optional scheduler settings.
type Queue struct {
	ID              int64     `json:"id"`
	Name            string    `json:"name"`
	MaxConcurrent   int       `json:"maxConcurrent"`
	IsRunning       bool      `json:"isRunning"`
	ScheduleEnabled bool      `json:"scheduleEnabled"`
	StartTime       string    `json:"startTime"` // HH:MM (24h)
	StopTime        string    `json:"stopTime"`  // HH:MM (24h)
	StopOnComplete  bool      `json:"stopOnComplete"`
	CreatedAt       time.Time `json:"createdAt"`
	ItemCount       int       `json:"itemCount"`
	ActiveCount     int       `json:"activeCount"`
}
