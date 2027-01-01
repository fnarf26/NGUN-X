package services_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"ngun-x/app/models"
	"ngun-x/app/services"
)

func TestYouTubeURLParsing(t *testing.T) {
	extractor := services.NewMediaExtractorService(nil, services.NewMP4MuxerService())

	cases := []struct {
		url    string
		wantID string
		wantOK bool
	}{
		{"https://www.youtube.com/watch?v=1iaForya1p0&list=RD1iaForya1p0&start_radio=1", "1iaForya1p0", true},
		{"https://youtu.be/1iaForya1p0?si=abc123", "1iaForya1p0", true},
		{"https://www.youtube.com/shorts/1iaForya1p0", "1iaForya1p0", true},
		{"https://music.youtube.com/watch?v=1iaForya1p0", "1iaForya1p0", true},
		{"https://m.youtube.com/watch?v=1iaForya1p0", "1iaForya1p0", true},
		{"https://example.com/archive.zip", "", false},
	}

	for _, tc := range cases {
		id, ok := extractor.IsYouTubeURL(tc.url)
		if ok != tc.wantOK || id != tc.wantID {
			t.Errorf("IsYouTubeURL(%q) = (%q, %v), want (%q, %v)", tc.url, id, ok, tc.wantID, tc.wantOK)
		}
	}
}

func TestHTML5VideoDetectionViaProbeURL(t *testing.T) {
	engine, _, _, _, _, _ := setupTestEngine(t)

	videoBytes := bytes.Repeat([]byte{0x00, 0x00, 0x00, 0x18}, 4096)
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/watch/demo":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(`<!doctype html><html><head>
				<title>Sample Video Page</title>
				<meta property="og:title" content="Awesome Demo Clip" />
				<meta property="og:image" content="` + srv.URL + `/thumb.jpg" />
			</head><body>
				<video controls><source src="/media/demo_clip.mp4" type="video/mp4"></video>
			</body></html>`))
		case "/media/demo_clip.mp4":
			http.ServeContent(w, r, "demo_clip.mp4", time.Now(), bytes.NewReader(videoBytes))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	res, err := engine.ProbeURL(ctx, srv.URL+"/watch/demo", nil, "", "", "")
	if err != nil {
		t.Fatalf("ProbeURL HTML video page failed: %v", err)
	}
	if !res.IsMediaPage || res.Media == nil {
		t.Fatalf("expected IsMediaPage=true with MediaInfo, got %+v", res)
	}
	if res.Media.Title != "Awesome Demo Clip" {
		t.Errorf("title = %q, want %q", res.Media.Title, "Awesome Demo Clip")
	}
	if len(res.Media.Formats) == 0 {
		t.Fatal("expected at least 1 detected video format")
	}
	if res.Media.Formats[0].URL != srv.URL+"/media/demo_clip.mp4" {
		t.Errorf("resolved format URL = %q, want %q", res.Media.Formats[0].URL, srv.URL+"/media/demo_clip.mp4")
	}
	if res.Media.Formats[0].FileSize != int64(len(videoBytes)) {
		t.Errorf("resolved format FileSize = %d, want %d", res.Media.Formats[0].FileSize, len(videoBytes))
	}
}

func makeBox(typ string, payload []byte) []byte {
	out := make([]byte, 8+len(payload))
	binary.BigEndian.PutUint32(out[0:4], uint32(len(out)))
	copy(out[4:8], typ[:4])
	copy(out[8:], payload)
	return out
}

func buildSyntheticFMP4(t *testing.T, path string, timescale uint32, decodeTimes []uint32, marker byte) {
	t.Helper()
	var buf bytes.Buffer

	buf.Write(makeBox("ftyp", []byte("iso5\x00\x00\x00\x01isomiso5dash")))

	// mvhd v0 (100 bytes payload)
	mvhd := make([]byte, 100)
	binary.BigEndian.PutUint32(mvhd[12:16], 1000)
	binary.BigEndian.PutUint32(mvhd[96:100], 2)
	// tkhd v0 (84 bytes payload, track_ID at payload[12:16])
	tkhd := make([]byte, 84)
	binary.BigEndian.PutUint32(tkhd[12:16], 1)
	// mdhd v0 (24 bytes payload, timescale at payload[12:16])
	mdhd := make([]byte, 24)
	binary.BigEndian.PutUint32(mdhd[12:16], timescale)
	mdia := makeBox("mdia", makeBox("mdhd", mdhd))
	trak := makeBox("trak", append(makeBox("tkhd", tkhd), mdia...))

	trex := make([]byte, 24)
	binary.BigEndian.PutUint32(trex[4:8], 1)
	mvex := makeBox("mvex", makeBox("trex", trex))

	var moovPayload bytes.Buffer
	moovPayload.Write(makeBox("mvhd", mvhd))
	moovPayload.Write(trak)
	moovPayload.Write(mvex)
	buf.Write(makeBox("moov", moovPayload.Bytes()))

	for idx, dt := range decodeTimes {
		mfhd := make([]byte, 8)
		binary.BigEndian.PutUint32(mfhd[4:8], uint32(idx+1))
		tfhd := make([]byte, 8)
		binary.BigEndian.PutUint32(tfhd[4:8], 1)
		tfdt := make([]byte, 8)
		binary.BigEndian.PutUint32(tfdt[4:8], dt)
		traf := makeBox("traf", append(makeBox("tfhd", tfhd), makeBox("tfdt", tfdt)...))
		moof := makeBox("moof", append(makeBox("mfhd", mfhd), traf...))
		mdat := makeBox("mdat", bytes.Repeat([]byte{marker}, 64))
		buf.Write(moof)
		buf.Write(mdat)
	}

	if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
		t.Fatalf("write synthetic fMP4: %v", err)
	}
}

func TestPureGoFMP4Muxer(t *testing.T) {
	dir := t.TempDir()
	videoPath := filepath.Join(dir, "video.mp4")
	audioPath := filepath.Join(dir, "audio.m4a")
	outPath := filepath.Join(dir, "merged.mp4")

	// Video timescale 30000: 0s, 2s; Audio timescale 44100: 0s, 1s
	buildSyntheticFMP4(t, videoPath, 30000, []uint32{0, 60000}, 0xAA)
	buildSyntheticFMP4(t, audioPath, 44100, []uint32{0, 44100}, 0xBB)

	muxer := services.NewMP4MuxerService()
	if err := muxer.Mux(videoPath, audioPath, outPath); err != nil {
		t.Fatalf("Mux failed: %v", err)
	}

	raw, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatalf("read muxed output: %v", err)
	}

	// Parse top-level boxes of merged MP4 and verify structure
	pos := 0
	moofCount := 0
	mdatCount := 0
	trakCount := 0
	for pos+8 <= len(raw) {
		sz := int(binary.BigEndian.Uint32(raw[pos : pos+4]))
		typ := string(raw[pos+4 : pos+8])
		if sz < 8 || pos+sz > len(raw) {
			t.Fatalf("corrupt box at %d: typ=%q sz=%d", pos, typ, sz)
		}
		switch typ {
		case "moov":
			// Count trak children inside moov
			cpos := pos + 8
			for cpos+8 <= pos+sz {
				csz := int(binary.BigEndian.Uint32(raw[cpos : cpos+4]))
				ctyp := string(raw[cpos+4 : cpos+8])
				if ctyp == "trak" {
					trakCount++
				}
				cpos += csz
			}
		case "moof":
			moofCount++
		case "mdat":
			mdatCount++
		}
		pos += sz
	}

	if trakCount != 2 {
		t.Fatalf("expected 2 tracks (video + audio) in muxed moov, got %d", trakCount)
	}
	if moofCount != 4 || mdatCount != 4 {
		t.Fatalf("expected 4 moof and 4 mdat fragments, got moof=%d mdat=%d", moofCount, mdatCount)
	}
}

func TestVideoPlusAudioSegmentedMuxDownload(t *testing.T) {
	engine, _, dlRepo, _, events, saveDir := setupTestEngine(t)

	dir := t.TempDir()
	vSrc := filepath.Join(dir, "v.mp4")
	aSrc := filepath.Join(dir, "a.m4a")
	buildSyntheticFMP4(t, vSrc, 30000, []uint32{0, 30000, 60000}, 0x11)
	buildSyntheticFMP4(t, aSrc, 44100, []uint32{0, 44100, 88200}, 0x22)

	// Pad mdat payload large enough so engine runs multiple chunks (> 600KB)
	vBytes, _ := os.ReadFile(vSrc)
	aBytes, _ := os.ReadFile(aSrc)
	// Keep valid fMP4 structure by building larger synthetic fragments
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/video.mp4":
			http.ServeContent(w, r, "video.mp4", time.Now(), bytes.NewReader(vBytes))
		case "/audio.m4a":
			http.ServeContent(w, r, "audio.m4a", time.Now(), bytes.NewReader(aBytes))
		default:
			http.NotFound(w, r)
		}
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
		URL:              srv.URL + "/video.mp4",
		AudioURL:         srv.URL + "/audio.m4a",
		AudioSize:        int64(len(aBytes)),
		FileName:         "merged_clip.mp4",
		SaveDir:          saveDir,
		Connections:      4,
		StartImmediately: true,
	})
	if err != nil {
		t.Fatalf("AddDownload failed: %v", err)
	}

	select {
	case fin := <-completedCh:
		if fin.Status != models.StatusCompleted {
			t.Fatalf("expected completed status, got %s", fin.Status)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("timed out waiting for video+audio muxed download to finish")
	}

	rec, _ := dlRepo.FindByID(dl.ID)
	if rec.Status != models.StatusCompleted {
		t.Fatalf("DB status = %s, want completed", rec.Status)
	}
	info, err := os.Stat(rec.SavePath)
	if err != nil || info.Size() == 0 {
		t.Fatalf("expected merged mp4 output on disk, err=%v", err)
	}
}

func TestLiveYouTubeExtraction(t *testing.T) {
	if os.Getenv("NGUNX_LIVE_YT_TEST") == "" {
		t.Skip("set NGUNX_LIVE_YT_TEST=1 to run live YouTube extraction test")
	}
	engine, _, _, _, _, _ := setupTestEngine(t)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	rawURL := "https://www.youtube.com/watch?v=1iaForya1p0&list=RD1iaForya1p0&start_radio=1"
	res, err := engine.ProbeURL(ctx, rawURL, nil, "", "", "")
	if err != nil {
		t.Fatalf("Live ProbeURL failed: %v", err)
	}
	if !res.IsMediaPage || res.Media == nil || len(res.Media.Formats) == 0 {
		t.Fatalf("expected detected YouTube media formats, got %+v", res)
	}
	t.Logf("Detected %s video: %q by %q (%ds), %d formats",
		res.Media.Platform, res.Media.Title, res.Media.Author, res.Media.DurationSeconds, len(res.Media.Formats))
	for _, f := range res.Media.Formats {
		t.Logf("  - [%s] %s | video=%d audio=%d mux=%v -> %s",
			f.ID, f.Label, f.FileSize, f.AudioSize, f.NeedsMux, f.SuggestedName)
	}
}

func TestLiveYouTubePauseResume(t *testing.T) {
	if os.Getenv("NGUNX_LIVE_YT_TEST") == "" {
		t.Skip("set NGUNX_LIVE_YT_TEST=1 to run live YouTube pause/resume test")
	}
	engine, _, _, _, _, _ := setupTestEngine(t)
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	rawURL := "https://www.youtube.com/watch?v=1iaForya1p0"
	res, err := engine.ProbeURL(ctx, rawURL, nil, "", "", "")
	if err != nil {
		t.Fatalf("ProbeURL failed: %v", err)
	}
	if res.Media == nil || len(res.Media.Formats) == 0 {
		t.Fatalf("no formats returned")
	}

	var picked *models.MediaFormat
	for i := range res.Media.Formats {
		f := &res.Media.Formats[i]
		if f.FileSize > 5*1024*1024 && f.FileSize < 30*1024*1024 && strings.Contains(f.ID, "mp4") {
			picked = f
			break
		}
	}
	if picked == nil {
		picked = &res.Media.Formats[0]
	}
	t.Logf("Picked [%s] %s size=%d ua=%q referer=%q url=%s",
		picked.ID, picked.Label, picked.FileSize, picked.UserAgent, picked.Referer, picked.URL[:min(120, len(picked.URL))])

	dl, err := engine.AddDownload(models.AddDownloadRequest{
		URL:              picked.URL,
		AudioURL:         picked.AudioURL,
		AudioSize:        picked.AudioSize,
		FileName:         picked.SuggestedName,
		FileSize:         picked.FileSize,
		Connections:      8,
		UserAgent:        picked.UserAgent,
		Referer:          "https://www.youtube.com/", // simulates truncated browser Referer
		Headers: map[string]string{
			"Origin":               "https://www.youtube.com",
			"X-Browser-Channel":    "stable",
			"X-Browser-Validation": "fake-validation-header",
		},
		Cookies:          "CONSENT=YES+1; YSC=fake_browser_cookie_test",
		StartImmediately: true,
	})
	if err != nil {
		t.Fatalf("AddDownload failed: %v", err)
	}

	logSnap := func(label string) *models.ProgressSnapshot {
		snap, _ := engine.GetLiveSnapshot(dl.ID)
		if snap == nil {
			t.Logf("[%s] snap=nil", label)
			return nil
		}
		t.Logf("[%s] status=%s (%s) downloaded=%d/%d (%.2f%%) err=%q",
			label, snap.Status, snap.StatusText, snap.Downloaded, snap.TotalSize, snap.Progress, snap.ErrorMessage)
		for _, c := range snap.Chunks {
			t.Logf("   chunk %d: dl=%d/%d status=%s info=%q", c.Index, c.Downloaded, c.TotalBytes, c.Status, c.Info)
		}
		return snap
	}

	time.Sleep(4 * time.Second)
	s1 := logSnap("after-4s-initial")
	if s1 != nil && s1.Status == models.StatusError {
		t.Fatalf("initial download errored: %s", s1.ErrorMessage)
	}

	// Pause #1
	_ = engine.StopDownload(dl.ID)
	time.Sleep(1500 * time.Millisecond)
	logSnap("after-pause-1")

	// Resume #1
	if err := engine.StartDownload(dl.ID); err != nil {
		t.Fatalf("Resume #1 StartDownload failed: %v", err)
	}
	time.Sleep(5 * time.Second)
	s2 := logSnap("after-resume-1")
	if s2 != nil && s2.Status == models.StatusError {
		t.Fatalf("Resume #1 errored: %s", s2.ErrorMessage)
	}

	// Pause #2
	_ = engine.StopDownload(dl.ID)
	time.Sleep(1500 * time.Millisecond)
	logSnap("after-pause-2")

	// Resume #2
	if err := engine.StartDownload(dl.ID); err != nil {
		t.Fatalf("Resume #2 StartDownload failed: %v", err)
	}
	time.Sleep(5 * time.Second)
	s3 := logSnap("after-resume-2")
	_ = engine.StopDownload(dl.ID)
	if s3 != nil && s3.Status == models.StatusError {
		t.Fatalf("Resume #2 errored: %s", s3.ErrorMessage)
	}
}

func TestAddDownloadDefersYouTubeResolutionWhenFilenameKnown(t *testing.T) {
	engine, _, _, _, _, _ := setupTestEngine(t)

	dl, err := engine.AddDownload(models.AddDownloadRequest{
		URL:               "https://rr1---sn-test.googlevideo.com/videoplayback?itag=136",
		SourceURL:         "https://www.youtube.com/watch?v=1iaForya1p0",
		FileName:          "KAJAWI - BHARATAYUDA [720p60].mp4",
		FileSize:          77930000,
		PreferredFormatID: "mp4-136",
		PreferredQuality:  "720p60",
		Cookies:           "SID=cookie_val",
		Headers: map[string]string{
			"Origin":            "https://www.youtube.com",
			"X-Browser-Channel": "stable",
		},
		StartImmediately: false,
	})
	if err != nil {
		t.Fatalf("AddDownload should defer YouTube resolution without failing immediately: %v", err)
	}
	if dl.URL != "https://www.youtube.com/watch?v=1iaForya1p0" {
		t.Errorf("dl.URL = %q, want canonical watch URL", dl.URL)
	}
	if dl.Headers["X-NGUNX-YT-PENDING"] != "1" {
		t.Errorf("expected X-NGUNX-YT-PENDING=1, got headers=%+v", dl.Headers)
	}
	if dl.Headers["X-NGUNX-YT-FMT"] != "mp4-136" || dl.Headers["X-NGUNX-YT-QUALITY"] != "720p60" {
		t.Errorf("expected preferred format hints preserved, got %+v", dl.Headers)
	}
	if dl.Headers["Origin"] != "" || dl.Headers["X-Browser-Channel"] != "" {
		t.Errorf("expected browser player headers stripped, got %+v", dl.Headers)
	}
}

