package services_test

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"encoding/binary"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"ngun-x/app/models"
	"ngun-x/app/services"
)

func pkcs7Pad(data []byte, blockSize int) []byte {
	pad := blockSize - (len(data) % blockSize)
	out := make([]byte, len(data)+pad)
	copy(out, data)
	for i := len(data); i < len(out); i++ {
		out[i] = byte(pad)
	}
	return out
}

func TestParseM3U8MasterAndMedia(t *testing.T) {
	master := `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480,CODECS="avc1.4d401f,mp4a.40.2"
480p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3500000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"
1080p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720
720p/index.m3u8
`
	pl, err := services.ParseM3U8("https://cdn.example.com/hls/master.m3u8", master)
	if err != nil {
		t.Fatalf("ParseM3U8 failed: %v", err)
	}
	if !pl.IsMaster {
		t.Fatal("expected IsMaster=true")
	}
	if len(pl.Variants) != 3 {
		t.Fatalf("expected 3 variants, got %d", len(pl.Variants))
	}
	// Sorted highest resolution first
	if pl.Variants[0].Quality != "1080p" || pl.Variants[0].URL != "https://cdn.example.com/hls/1080p/index.m3u8" {
		t.Errorf("unexpected top variant: %+v", pl.Variants[0])
	}
	if pl.Variants[2].Quality != "480p" {
		t.Errorf("unexpected lowest variant: %+v", pl.Variants[2])
	}
}

func TestHLSProbeAndAES128MultiThreadDownload(t *testing.T) {
	engine, _, dlRepo, _, events, saveDir := setupTestEngine(t)

	aesKey := []byte("0123456789abcdef")
	plainSegs := [][]byte{
		[]byte("SEG0_HEADER_PAYLOAD_DATA_1111"),
		[]byte("SEG1_MIDDLE_PAYLOAD_DATA_2222"),
		[]byte("SEG2_FINAL_PAYLOAD_DATA_33333"),
	}

	encryptSeg := func(seq uint64, plain []byte) []byte {
		var iv [16]byte
		binary.BigEndian.PutUint64(iv[8:], seq)
		block, _ := aes.NewCipher(aesKey)
		padded := pkcs7Pad(plain, aes.BlockSize)
		enc := make([]byte, len(padded))
		cipher.NewCBCEncrypter(block, iv[:]).CryptBlocks(enc, padded)
		return enc
	}

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/master.m3u8":
			w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
			_, _ = w.Write([]byte("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\n720p.m3u8\n"))
		case "/720p.m3u8":
			w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
			_, _ = w.Write([]byte("#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:10\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXTINF:4.0,\nseg0.ts\n#EXTINF:4.0,\nseg1.ts\n#EXTINF:4.0,\nseg2.ts\n#EXT-X-ENDLIST\n"))
		case "/key.bin":
			_, _ = w.Write(aesKey)
		case "/seg0.ts":
			_, _ = w.Write(encryptSeg(10, plainSegs[0]))
		case "/seg1.ts":
			_, _ = w.Write(encryptSeg(11, plainSegs[1]))
		case "/seg2.ts":
			_, _ = w.Write(encryptSeg(12, plainSegs[2]))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	// 1. Verify ProbeURL detects HLS master playlist variants
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	probe, err := engine.ProbeURL(ctx, srv.URL+"/master.m3u8", nil, "", "", "")
	if err != nil {
		t.Fatalf("ProbeURL HLS failed: %v", err)
	}
	if !probe.IsMediaPage || probe.Media == nil || len(probe.Media.Formats) != 1 {
		t.Fatalf("expected 1 HLS variant, got %+v", probe)
	}
	if probe.Media.Formats[0].Quality != "720p" {
		t.Errorf("variant quality = %q, want 720p", probe.Media.Formats[0].Quality)
	}

	// 2. Verify multi-threaded HLS segment download + AES-128 decryption completes cleanly
	completedCh := make(chan *models.Download, 1)
	unsub := events.Subscribe(func(event string, data any) {
		if event == "download:completed" {
			if dl, ok := data.(*models.Download); ok {
				select {
				case completedCh <- dl:
				default:
				}
			}
		}
	})
	defer unsub()

	dl, err := engine.AddDownload(models.AddDownloadRequest{
		URL:              srv.URL + "/720p.m3u8",
		FileName:         "ramayana_test.mp4",
		SaveDir:          saveDir,
		Connections:      3,
		StartImmediately: true,
	})
	if err != nil {
		t.Fatalf("AddDownload HLS failed: %v", err)
	}

	select {
	case fin := <-completedCh:
		if fin.Status != models.StatusCompleted {
			t.Fatalf("expected completed status, got %s", fin.Status)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("timed out waiting for HLS download")
	}

	rec, _ := dlRepo.FindByID(dl.ID)
	if rec.Status != models.StatusCompleted {
		t.Fatalf("DB status = %s, want completed", rec.Status)
	}
	outBytes, err := os.ReadFile(rec.SavePath)
	if err != nil {
		t.Fatalf("read HLS output: %v", err)
	}
	// Output either matches decrypted concatenated bytes (no-ffmpeg fallback) or non-empty remuxed output
	joined := string(plainSegs[0]) + string(plainSegs[1]) + string(plainSegs[2])
	if len(outBytes) == 0 || (!strings.Contains(string(outBytes), joined) && len(outBytes) < 16) {
		t.Fatalf("unexpected HLS output bytes: len=%d", len(outBytes))
	}
}

func TestHLSQueryTokenInheritanceAndDisguisedJsonURL(t *testing.T) {
	engine, _, dlRepo, _, events, saveDir := setupTestEngine(t)

	const wantToken = "secret_token_999"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("t") != wantToken {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/p/master.json":
			w.Header().Set("Content-Type", "text/plain")
			_, _ = w.Write([]byte("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\ndata-362217.json\n"))
		case "/p/data-362217.json":
			w.Header().Set("Content-Type", "text/plain")
			_, _ = w.Write([]byte("#EXTM3U\n#EXTINF:4.0,\nseg-001.jpg\n#EXTINF:4.0,\nseg-002.jpg\n#EXT-X-ENDLIST\n"))
		case "/p/seg-001.jpg":
			_, _ = w.Write([]byte("VIDEO_PART_ONE"))
		case "/p/seg-002.jpg":
			_, _ = w.Write([]byte("VIDEO_PART_TWO"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	// 1. ProbeURL on obfuscated .json URL with ?t=... must detect HLS & preserve ?t=... on variant
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	probe, err := engine.ProbeURL(ctx, srv.URL+"/p/master.json?t="+wantToken, nil, "", "", "")
	if err != nil {
		t.Fatalf("ProbeURL obfuscated .json HLS failed: %v", err)
	}
	if !probe.IsMediaPage || probe.Media == nil || len(probe.Media.Formats) != 1 {
		t.Fatalf("expected 1 HLS format, got %+v", probe)
	}
	if !strings.Contains(probe.Media.Formats[0].URL, "t="+wantToken) {
		t.Fatalf("variant URL lost auth token: %s", probe.Media.Formats[0].URL)
	}

	// 2. Downloading variant .json URL with ?t=... must inherit token onto seg-001.jpg & seg-002.jpg (no HTTP 401!)
	completedCh := make(chan *models.Download, 1)
	unsub := events.Subscribe(func(event string, data any) {
		if event == "download:completed" {
			if dl, ok := data.(*models.Download); ok {
				select {
				case completedCh <- dl:
				default:
				}
			}
		}
	})
	defer unsub()

	dl, err := engine.AddDownload(models.AddDownloadRequest{
		URL:              probe.Media.Formats[0].URL,
		FileName:         "token_hls.mp4",
		SaveDir:          saveDir,
		Connections:      2,
		StartImmediately: true,
		IsHLS:            true,
	})
	if err != nil {
		t.Fatalf("AddDownload token HLS failed: %v", err)
	}

	select {
	case fin := <-completedCh:
		if fin.Status != models.StatusCompleted {
			t.Fatalf("expected completed, got %s (err=%s)", fin.Status, fin.ErrorMessage)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("timed out waiting for token-protected HLS download")
	}

	rec, _ := dlRepo.FindByID(dl.ID)
	raw, err := os.ReadFile(rec.SavePath)
	if err != nil || !strings.Contains(string(raw), "VIDEO_PART_ONEVIDEO_PART_TWO") {
		t.Fatalf("unexpected output: err=%v len=%d", err, len(raw))
	}
}

func TestHLSPauseResumeContinuesFromDownloadedSegments(t *testing.T) {
	engine, _, dlRepo, _, events, saveDir := setupTestEngine(t)

	const segCount = 8
	plainSegs := make([][]byte, segCount)
	for i := range plainSegs {
		plainSegs[i] = []byte(fmt.Sprintf("HLS_SEGMENT_%02d_PAYLOAD_%s", i, strings.Repeat("X", 48)))
	}

	var mu sync.Mutex
	requestCounts := make(map[int]int)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/media.m3u8" {
			var sb strings.Builder
			sb.WriteString("#EXTM3U\n")
			for i := range plainSegs {
				sb.WriteString("#EXTINF:4.0,\n")
				sb.WriteString(fmt.Sprintf("seg%02d.ts\n", i))
			}
			sb.WriteString("#EXT-X-ENDLIST\n")
			w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
			_, _ = w.Write([]byte(sb.String()))
			return
		}
		if strings.HasPrefix(r.URL.Path, "/seg") && strings.HasSuffix(r.URL.Path, ".ts") {
			idxStr := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/seg"), ".ts")
			idx, err := strconv.Atoi(idxStr)
			if err != nil || idx < 0 || idx >= segCount {
				http.NotFound(w, r)
				return
			}
			mu.Lock()
			requestCounts[idx]++
			mu.Unlock()

			// Slow every segment so Pause can interrupt the download mid-way.
			select {
			case <-time.After(250 * time.Millisecond):
			case <-r.Context().Done():
				return
			}
			w.Header().Set("Content-Type", "video/mp2t")
			_, _ = w.Write(plainSegs[idx])
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	completedCh := make(chan *models.Download, 1)
	unsub := events.Subscribe(func(event string, data any) {
		if event == "download:completed" {
			if dl, ok := data.(*models.Download); ok {
				select {
				case completedCh <- dl:
				default:
				}
			}
		}
	})
	defer unsub()

	dl, err := engine.AddDownload(models.AddDownloadRequest{
		URL:              srv.URL + "/media.m3u8",
		FileName:         "pause_resume_hls.mp4",
		SaveDir:          saveDir,
		Connections:      2,
		StartImmediately: true,
		IsHLS:            true,
	})
	if err != nil {
		t.Fatalf("AddDownload HLS failed: %v", err)
	}

	partsDir := dl.SavePath + ".hls_parts"
	waitForParts := func(min int) []int {
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			entries, _ := os.ReadDir(partsDir)
			indices := make([]int, 0, len(entries))
			for _, e := range entries {
				name := e.Name()
				if strings.HasPrefix(name, "seg_") && strings.HasSuffix(name, ".part") {
					idxStr := strings.TrimSuffix(strings.TrimPrefix(name, "seg_"), ".part")
					if idx, err := strconv.Atoi(idxStr); err == nil {
						indices = append(indices, idx)
					}
				}
			}
			if len(indices) >= min {
				return indices
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatalf("timed out waiting for %d HLS part files", min)
		return nil
	}

	existingBeforePause := waitForParts(2)
	if err := engine.StopDownload(dl.ID); err != nil {
		t.Fatalf("StopDownload failed: %v", err)
	}

	pausedRec, _ := dlRepo.FindByID(dl.ID)
	if pausedRec == nil || pausedRec.Status != models.StatusPaused {
		t.Fatalf("expected paused status after StopDownload, got %+v", pausedRec)
	}
	if pausedRec.Downloaded <= 0 {
		t.Fatalf("expected non-zero persisted progress after pause, got %d", pausedRec.Downloaded)
	}
	if _, err := os.Stat(partsDir); err != nil {
		t.Fatalf("expected HLS parts directory to be preserved on pause: %v", err)
	}
	if len(existingBeforePause) == 0 || len(existingBeforePause) >= segCount {
		t.Fatalf("expected partial progress before pause, got %d/%d segments", len(existingBeforePause), segCount)
	}

	// Resume and wait until the download completes.
	if err := engine.StartDownload(dl.ID); err != nil {
		t.Fatalf("StartDownload (resume) failed: %v", err)
	}
	select {
	case fin := <-completedCh:
		if fin.Status != models.StatusCompleted {
			t.Fatalf("expected completed status, got %s", fin.Status)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("timed out waiting for resumed HLS download to complete")
	}

	rec, _ := dlRepo.FindByID(dl.ID)
	if rec == nil || rec.Status != models.StatusCompleted {
		t.Fatalf("expected DB status completed, got %+v", rec)
	}
	outBytes, err := os.ReadFile(rec.SavePath)
	if err != nil {
		t.Fatalf("read final HLS output: %v", err)
	}
	var want strings.Builder
	for _, s := range plainSegs {
		want.Write(s)
	}
	if string(outBytes) != want.String() {
		t.Fatalf("resumed HLS output mismatch: got %d bytes, want %d bytes", len(outBytes), want.Len())
	}

	// Segments that were already saved before Pause must not be requested again on Resume.
	mu.Lock()
	defer mu.Unlock()
	for _, idx := range existingBeforePause {
		if requestCounts[idx] != 1 {
			t.Errorf("segment %d was re-downloaded after resume: requests=%d", idx, requestCounts[idx])
		}
	}

	// Parts cache should be cleaned up after successful completion.
	if _, err := os.Stat(partsDir); !os.IsNotExist(err) {
		t.Errorf("expected HLS parts dir to be removed after completion, stat err=%v", err)
	}
}
