package controllers_test

import (
	"testing"

	"ngun-x/app/controllers"
	"ngun-x/app/services"
)

func TestWindowControllerCloseGuard(t *testing.T) {
	events := services.NewEventBus()
	blockedCount := 0
	unsub := events.Subscribe(func(event string, _ any) {
		if event == "window:close-blocked" {
			blockedCount++
		}
	})
	defer unsub()

	wc := controllers.NewWindowController(events)

	if !wc.CanCloseMainWindow() {
		t.Fatal("expected CanCloseMainWindow() == true when no child windows are open")
	}

	wc.SetOpenWindowCount(2)
	if wc.CanCloseMainWindow() {
		t.Fatal("expected CanCloseMainWindow() == false when 2 child windows are open")
	}
	if blockedCount != 1 {
		t.Fatalf("expected 1 window:close-blocked event, got %d", blockedCount)
	}

	wc.SetOpenWindowCount(0)
	if !wc.CanCloseMainWindow() {
		t.Fatal("expected CanCloseMainWindow() == true after all child windows are closed")
	}

	// Download lifecycle windows (progress, download-info, complete) must NOT block main window close.
	wc.TrackChildKeyForTest("progress:dl-123")
	wc.TrackChildKeyForTest("download-info:tok-1")
	wc.TrackChildKeyForTest("complete:dl-456")
	if !wc.CanCloseMainWindow() {
		t.Fatal("expected CanCloseMainWindow() == true when only download lifecycle windows are open")
	}
	if blockedCount != 1 {
		t.Fatalf("expected blockedCount to remain 1, got %d", blockedCount)
	}

	// Other child windows (options, scheduler, add-url, delete-confirm, about) MUST still block.
	for _, key := range []string{"options", "scheduler", "add-url", "delete-confirm", "about"} {
		wc.TrackChildKeyForTest(key)
		if wc.CanCloseMainWindow() {
			t.Fatalf("expected CanCloseMainWindow() == false when %q window is open", key)
		}
		wc.UntrackChildKeyForTest(key)
	}
}
