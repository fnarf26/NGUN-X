package services

import (
	"sync"
)

// EventHandler receives emitted engine events.
type EventHandler func(event string, payload any)

// EventBus decouples the download engine from Wails UI events and WebSocket clients.
type EventBus struct {
	mu       sync.RWMutex
	handlers map[int]EventHandler
	nextID   int
}

// NewEventBus creates a new EventBus.
func NewEventBus() *EventBus {
	return &EventBus{
		handlers: make(map[int]EventHandler),
	}
}

// Subscribe registers a listener and returns an unsubscribe function.
func (b *EventBus) Subscribe(handler EventHandler) func() {
	b.mu.Lock()
	id := b.nextID
	b.nextID++
	b.handlers[id] = handler
	b.mu.Unlock()

	return func() {
		b.mu.Lock()
		delete(b.handlers, id)
		b.mu.Unlock()
	}
}

// Emit broadcasts an event to all subscribers.
func (b *EventBus) Emit(event string, payload any) {
	b.mu.RLock()
	list := make([]EventHandler, 0, len(b.handlers))
	for _, h := range b.handlers {
		list = append(list, h)
	}
	b.mu.RUnlock()

	for _, h := range list {
		h(event, payload)
	}
}
