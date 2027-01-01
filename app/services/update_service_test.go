package services

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"runtime"
	"testing"
	"time"
)

func TestCompareVersions(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"1.2.0", "1.2.0", 0},
		{"v1.2.0", "1.2.0", 0},
		{"1.2.0", "1.2.1", -1},
		{"1.2.0", "1.10.0", -1},
		{"2.0.0", "1.9.9", 1},
		{"1.2.0", "1.3.0-beta.1", -1},
	}
	for _, tc := range cases {
		if got := CompareVersions(tc.a, tc.b); got != tc.want {
			t.Errorf("CompareVersions(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
	}
}

func TestSelectPlatformAsset(t *testing.T) {
	assets := []githubReleaseAsset{
		{Name: "NGUN-X-Extension-Chrome-v1.3.0.zip", BrowserDownloadURL: "https://ex/ext-chrome.zip", Size: 50000},
		{Name: "NGUN-X-v1.3.0-windows-amd64.zip", BrowserDownloadURL: "https://ex/win.zip", Size: 30000000},
		{Name: "NGUN-X-Setup-v1.3.0-windows-amd64.exe", BrowserDownloadURL: "https://ex/win-setup.exe", Size: 29000000},
		{Name: "NGUN-X-v1.3.0-linux-amd64.deb", BrowserDownloadURL: "https://ex/linux.deb", Size: 15000000},
		{Name: "NGUN-X-v1.3.0-linux-amd64.tar.gz", BrowserDownloadURL: "https://ex/linux.tar.gz", Size: 16000000},
	}

	win := selectPlatformAsset(assets, "windows", "amd64")
	if win == nil || win.Name != "NGUN-X-Setup-v1.3.0-windows-amd64.exe" {
		t.Fatalf("windows asset = %+v, want Setup exe", win)
	}

	lin := selectPlatformAsset(assets, "linux", "amd64")
	if lin == nil || lin.Name != "NGUN-X-v1.3.0-linux-amd64.tar.gz" {
		t.Fatalf("linux asset = %+v, want tar.gz", lin)
	}
}

func TestUpdateServiceCheckAndDownload(t *testing.T) {
	payload := bytes.Repeat([]byte("NGUNXUPDATE"), 4096) // ~45 KB

	assetName := "NGUN-X-Setup-v1.3.0-windows-amd64.exe"
	if runtime.GOOS == "linux" {
		assetName = "NGUN-X-v1.3.0-linux-amd64.tar.gz"
	}

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/releases/latest":
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(githubReleaseDoc{
				TagName: "v1.3.0",
				Name:    "NGUN-X v1.3.0",
				Body:    "New features and fixes",
				HTMLURL: "https://github.com/fnarf26/NGUN-X/releases/tag/v1.3.0",
				Assets: []githubReleaseAsset{
					{
						Name:               assetName,
						BrowserDownloadURL: srv.URL + "/download/" + assetName,
						Size:               int64(len(payload)),
					},
				},
			})
		case "/download/" + assetName:
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write(payload)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	events := NewEventBus()
	readyCh := make(chan UpdateDownloadState, 4)
	unsub := events.Subscribe(func(event string, data any) {
		if event == "update:progress" {
			if st, ok := data.(UpdateDownloadState); ok && st.Status == "ready" {
				select {
				case readyCh <- st:
				default:
				}
			}
		}
	})
	defer unsub()

	svc := NewUpdateService("1.2.0", t.TempDir(), events)
	svc.apiURL = srv.URL + "/releases/latest"

	check, err := svc.CheckForUpdate(context.Background())
	if err != nil {
		t.Fatalf("CheckForUpdate failed: %v", err)
	}
	if !check.HasUpdate || check.LatestVersion != "1.3.0" || check.AssetName != assetName {
		t.Fatalf("unexpected check result: %+v", check)
	}

	if _, err := svc.StartDownload(); err != nil {
		t.Fatalf("StartDownload failed: %v", err)
	}

	select {
	case st := <-readyCh:
		if st.Progress != 100 || st.Downloaded != int64(len(payload)) {
			t.Fatalf("unexpected ready state: %+v", st)
		}
		info, err := os.Stat(st.FilePath)
		if err != nil || info.Size() != int64(len(payload)) {
			t.Fatalf("downloaded file mismatch: err=%v info=%v", err, info)
		}
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for update download ready, last status=%+v", svc.Status())
	}

	// Up-to-date check
	svcLatest := NewUpdateService("1.3.0", t.TempDir(), events)
	svcLatest.apiURL = srv.URL + "/releases/latest"
	checkLatest, err := svcLatest.CheckForUpdate(context.Background())
	if err != nil {
		t.Fatalf("CheckForUpdate latest failed: %v", err)
	}
	if checkLatest.HasUpdate {
		t.Fatalf("expected HasUpdate=false when already at 1.3.0")
	}
}

func TestUpdateServiceWebFallbackOnGitHubAPI403(t *testing.T) {
	assetName := "NGUN-X-Setup-v1.4.0-windows-amd64.exe"
	if runtime.GOOS == "linux" {
		assetName = "NGUN-X-v1.4.0-linux-amd64.tar.gz"
	}

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/releases/latest":
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"message":"API rate limit exceeded"}`))
		case "/fnarf26/NGUN-X/releases/latest":
			w.Header().Set("Location", srv.URL+"/fnarf26/NGUN-X/releases/tag/v1.4.0")
			w.WriteHeader(http.StatusFound)
		case "/fnarf26/NGUN-X/releases/expanded_assets/v1.4.0":
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<a href="/fnarf26/NGUN-X/releases/download/v1.4.0/` + assetName + `">` + assetName + `</a>`))
		case "/fnarf26/NGUN-X/releases/download/v1.4.0/" + assetName:
			w.Header().Set("Content-Length", "123456")
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	svc := NewUpdateService("1.2.0", t.TempDir(), NewEventBus())
	svc.apiURL = srv.URL + "/api/releases/latest"
	svc.webBaseURL = srv.URL + "/fnarf26/NGUN-X"

	res, err := svc.CheckForUpdate(context.Background())
	if err != nil {
		t.Fatalf("expected web fallback to succeed on API 403, got err: %v", err)
	}
	if !res.HasUpdate || res.LatestVersion != "1.4.0" || res.AssetName != assetName || res.AssetSize != 123456 {
		t.Fatalf("unexpected fallback result: %+v", res)
	}
}
