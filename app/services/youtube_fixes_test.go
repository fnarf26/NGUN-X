package services

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"ngun-x/app/models"
)

func TestPickRequestedYouTubeFormatMatchesInnerTubeSelectionToYtDlp(t *testing.T) {
	info := &models.MediaInfo{
		Platform:  "YouTube",
		Extractor: "ytdlp",
		Formats: []models.MediaFormat{
			{
				ID:            "ytdlp-mp4-136",
				Quality:       "720p",
				URL:           "https://rr1---sn-test.googlevideo.com/videoplayback?itag=136&sig=abc",
				AudioURL:      "https://rr1---sn-test.googlevideo.com/videoplayback?itag=140&sig=def",
				HasVideo:      true,
				HasAudio:      true,
				FileSize:      31874541,
				AudioSize:     3000000,
				SuggestedName: "video [720p].mp4",
				Category:      "Video",
				UserAgent:     "Mozilla/5.0 Chrome/159",
			},
			{
				ID:            "ytdlp-mp4-135",
				Quality:       "480p",
				URL:           "https://rr1---sn-test.googlevideo.com/videoplayback?itag=135&sig=ghi",
				HasVideo:      true,
				HasAudio:      true,
				FileSize:      17266253,
				SuggestedName: "video [480p].mp4",
				Category:      "Video",
			},
			{
				ID:       "ytdlp-audio-140",
				Quality:  "129 kbps",
				URL:      "https://rr1---sn-test.googlevideo.com/videoplayback?itag=140&sig=jkl",
				HasVideo: false,
				HasAudio: true,
				FileSize: 3000000,
				Category: "Music",
			},
		},
	}

	// Popup selected the InnerTube format id "mp4-135" (480p) -> must resolve to yt-dlp itag 135.
	got := pickRequestedYouTubeFormat(info, "mp4-135", "480p", "https://rr1---sn-itu.googlevideo.com/videoplayback?itag=135")
	if got == nil || got.ID != "ytdlp-mp4-135" {
		t.Fatalf("mp4-135 resolved to %+v, want ytdlp-mp4-135", got)
	}

	// Popup selected progressive/combined format "prog-18" not present -> fall back to quality label.
	got = pickRequestedYouTubeFormat(info, "prog-18", "720p", "")
	if got == nil || got.ID != "ytdlp-mp4-136" {
		t.Fatalf("quality fallback resolved to %+v, want ytdlp-mp4-136", got)
	}

	// Audio-only selection must map to audio-only yt-dlp format.
	got = pickRequestedYouTubeFormat(info, "audio-140", "129 kbps", "")
	if got == nil || got.ID != "ytdlp-audio-140" {
		t.Fatalf("audio-140 resolved to %+v, want ytdlp-audio-140", got)
	}

	// Unknown selection falls back to best format.
	got = pickRequestedYouTubeFormat(info, "", "", "")
	if got == nil || got.ID != "ytdlp-mp4-136" {
		t.Fatalf("default fallback resolved to %+v, want ytdlp-mp4-136", got)
	}
}

func TestApplyRequestHeadersSanitizesGooglevideo(t *testing.T) {
	req, err := http.NewRequest(http.MethodGet, "https://rr1---sn-test.googlevideo.com/videoplayback?itag=136", nil)
	if err != nil {
		t.Fatal(err)
	}
	headers := map[string]string{
		"Origin":                   "https://www.youtube.com",
		"Referer":                  "https://www.youtube.com/",
		"X-Browser-Channel":        "stable",
		"X-Browser-Validation":     "abc",
		"X-Sec-CH-UA-Not-A-Border": "?1",
		"X-NGUNX-HLS":              "1",
		"Accept-Language":          "en-US,en;q=0.9",
	}
	applyRequestHeaders(req, headers, "SID=secret", "Mozilla/5.0 Chrome/159", "https://www.youtube.com/watch?v=1iaForya1p0")

	if got := req.Header.Get("User-Agent"); got != "Mozilla/5.0 Chrome/159" {
		t.Errorf("User-Agent = %q", got)
	}
	if got := req.Header.Get("Accept-Encoding"); got != "identity" {
		t.Errorf("Accept-Encoding = %q, want identity", got)
	}
	if got := req.Header.Get("Accept-Language"); got != "en-US,en;q=0.9" {
		t.Errorf("Accept-Language should be forwarded, got %q", got)
	}
	for _, h := range []string{"Origin", "Referer", "X-Browser-Channel", "X-Browser-Validation", "X-Sec-CH-UA-Not-A-Border", "X-NGUNX-HLS", "Cookie"} {
		if got := req.Header.Get(h); got != "" {
			t.Errorf("header %s should be stripped for googlevideo, got %q", h, got)
		}
	}
}

func TestApplyRequestHeadersKeepsHeadersForNormalHost(t *testing.T) {
	req, err := http.NewRequest(http.MethodGet, "https://e2e.majorplay.net/v/z6/FMYe215yzYud/p/vmwc4280n/data-851414.json", nil)
	if err != nil {
		t.Fatal(err)
	}
	headers := map[string]string{
		"Origin": "https://z4.idlixku.com",
	}
	applyRequestHeaders(req, headers, "SID=abc", "Mozilla/5.0 Chrome/159", "https://z4.idlixku.com/")

	if got := req.Header.Get("Origin"); got != "https://z4.idlixku.com" {
		t.Errorf("Origin = %q, want forwarded for non-googlevideo", got)
	}
	if got := req.Header.Get("Cookie"); got != "SID=abc" {
		t.Errorf("Cookie = %q, want SID=abc", got)
	}
	if got := req.Header.Get("Referer"); got != "https://z4.idlixku.com/" {
		t.Errorf("Referer = %q", got)
	}
}

func TestIsYouTubeAuthExpiredErr(t *testing.T) {
	ytURL := "https://rr1---sn-test.googlevideo.com/videoplayback?itag=135"
	if !isYouTubeAuthExpiredErr(ytURL, errors.New("HTTP 403 Forbidden")) {
		t.Error("expected googlevideo 403 to be treated as expired auth")
	}
	if !isYouTubeAuthExpiredErr(ytURL, errors.New("HTTP 410 Gone")) {
		t.Error("expected googlevideo 410 to be treated as expired auth")
	}
	if isYouTubeAuthExpiredErr("https://example.com/file.zip", errors.New("HTTP 403 Forbidden")) {
		t.Error("non-googlevideo 403 must not be treated as YouTube auth expiry")
	}
	if isYouTubeAuthExpiredErr(ytURL, errors.New("HTTP 404 Not Found")) {
		t.Error("googlevideo 404 must not be treated as expired auth")
	}
}

func TestYouTubePreviewFallbackLookup(t *testing.T) {
	svc := &DownloadEngineService{
		ytPreviewMap: make(map[string]ytPreviewRef),
	}
	previewURL := "https://rr2---sn-uigxxi0ujipnvo-n0cz.googlevideo.com/videoplayback?expire=1798675077&id=o-AGRZEZaEUQG5YCxcXc8P4Ms93pMlsJ1vR0BANXrgpupn&itag=135&c=ANDROID"
	info := &models.MediaInfo{
		Platform: "YouTube",
		Formats: []models.MediaFormat{
			{
				ID:      "mp4-135",
				Quality: "480p",
				URL:     previewURL,
			},
		},
	}

	svc.recordYouTubePreview("1iaForya1p0", "https://www.youtube.com/watch?v=1iaForya1p0", info)

	// Exact URL match (simulates legacy extension sending preview URL with truncated Referer https://www.youtube.com/)
	ref, ok := svc.lookupYouTubePreview(previewURL)
	if !ok {
		t.Fatalf("expected preview URL to resolve from cache")
	}
	if ref.videoID != "1iaForya1p0" || ref.formatID != "mp4-135" || ref.quality != "480p" {
		t.Fatalf("unexpected ref: %+v", ref)
	}

	// Same id+itag on different redirect host still matches via identity key
	altHostURL := "https://rr5---sn-other.googlevideo.com/videoplayback?id=o-AGRZEZaEUQG5YCxcXc8P4Ms93pMlsJ1vR0BANXrgpupn&itag=135"
	ref2, ok := svc.lookupYouTubePreview(altHostURL)
	if !ok || ref2.videoID != "1iaForya1p0" || ref2.quality != "480p" {
		t.Fatalf("expected id+itag identity match, got ok=%v ref=%+v", ok, ref2)
	}
}

func TestExtractFromHTMLVideoJSRedirectEmbed(t *testing.T) {
	mux := http.NewServeMux()
	var srv *httptest.Server

	mux.HandleFunc("/e/testvideo", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=UTF-8")
		_, _ = w.Write([]byte(`<!doctype html><html><head><title>Sample Embed Video</title></head><body>
			<video id="video_player" class="video-js"></video>
			<script>
				var staticVideoUrl = "` + srv.URL + `/video/13751";
				dsplayer.src({ type: "video/mp4", src: staticVideoUrl });
			</script>
		</body></html>`))
	})
	mux.HandleFunc("/video/13751", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, srv.URL+"/cdn/final_stream.mp4?sig=abc", http.StatusFound)
	})
	mux.HandleFunc("/cdn/final_stream.mp4", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Disposition", `attachment; filename="Talent Sample (1).mp4"`)
		w.Header().Set("Accept-Ranges", "bytes")
		if r.Header.Get("Range") != "" {
			w.Header().Set("Content-Range", "bytes 0-15/71664789")
			w.Header().Set("Content-Length", "16")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write(make([]byte, 16))
			return
		}
		w.Header().Set("Content-Length", "71664789")
		w.WriteHeader(http.StatusOK)
	})

	srv = httptest.NewServer(mux)
	defer srv.Close()

	extractor := NewMediaExtractorService(srv.Client(), NewMP4MuxerService())
	info, err := extractor.ExtractFromHTML(context.Background(), srv.URL+"/e/testvideo", "", "Mozilla/5.0", "")
	if err != nil {
		t.Fatalf("ExtractFromHTML failed: %v", err)
	}
	if len(info.Formats) == 0 {
		t.Fatalf("expected detected format from JS staticVideoUrl")
	}
	got := info.Formats[0]
	if got.FileSize != 71664789 {
		t.Errorf("FileSize = %d, want 71664789", got.FileSize)
	}
	if got.SuggestedName != "Talent Sample (1).mp4" {
		t.Errorf("SuggestedName = %q, want %q", got.SuggestedName, "Talent Sample (1).mp4")
	}
	if got.Container != "mp4" {
		t.Errorf("Container = %q, want mp4", got.Container)
	}
}

func TestExtractFromHTMLRejects403SchemaPlaceholder(t *testing.T) {
	mux := http.NewServeMux()
	var srv *httptest.Server

	mux.HandleFunc("/video-page", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=UTF-8")
		_, _ = w.Write([]byte(`<!doctype html><html><head>
			<title>Protected Schema Video</title>
			<meta property="og:video" content="` + srv.URL + `/gvideo/protected.mp4" />
		</head><body></body></html>`))
	})
	mux.HandleFunc("/gvideo/protected.mp4", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	})

	srv = httptest.NewServer(mux)
	defer srv.Close()

	extractor := NewMediaExtractorService(srv.Client(), NewMP4MuxerService())
	info, err := extractor.ExtractFromHTML(context.Background(), srv.URL+"/video-page", "", "Mozilla/5.0", "")
	if err == nil || info != nil {
		t.Fatalf("expected 403 schema placeholder to be rejected, got info=%+v err=%v", info, err)
	}
}

func TestWriteNetscapeCookiesFileAndConciseError(t *testing.T) {
	path, err := writeNetscapeCookiesFile(
		"https://www.youtube.com/watch?v=1iaForya1p0",
		"CONSENT=YES+1; SID=abc123; Path=/; Secure; SID=duplicate; BAD=val\nnewline",
	)
	if err != nil {
		t.Fatalf("writeNetscapeCookiesFile failed: %v", err)
	}
	if path == "" {
		t.Fatal("expected non-empty cookie temp file path")
	}
	defer func() { _ = os.Remove(path) }()

	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read cookie file failed: %v", err)
	}
	content := string(raw)
	if !strings.HasPrefix(content, "# Netscape HTTP Cookie File\n") {
		t.Errorf("missing Netscape header: %q", content)
	}
	if !strings.Contains(content, ".youtube.com\tTRUE\t/\tTRUE\t0\tSID\tabc123\n") {
		t.Errorf("missing .youtube.com SID entry: %q", content)
	}
	if !strings.Contains(content, ".google.com\tTRUE\t/\tTRUE\t0\tCONSENT\tYES+1\n") {
		t.Errorf("missing .google.com CONSENT entry: %q", content)
	}
	if strings.Contains(content, "\tPath\t") || strings.Contains(content, "\tBAD\t") {
		t.Errorf("unexpected attribute or malformed cookie leaked: %q", content)
	}

	gotErr := conciseYtDlpError("WARNING: minor\nERROR: [youtube] 1iaForya1p0: Sign in to confirm you're not a bot.\n")
	wantErr := "[youtube] 1iaForya1p0: Sign in to confirm you're not a bot."
	if gotErr != wantErr {
		t.Errorf("conciseYtDlpError = %q, want %q", gotErr, wantErr)
	}
}

func TestParseYTInitialPlayerResponseFromWatchHTML(t *testing.T) {
	sampleHTML := `<!doctype html><html><body><script>var ytInitialPlayerResponse = {"playabilityStatus":{"status":"OK"},"videoDetails":{"videoId":"FN42T38Ok4k","title":"Chainsaw Man Teaser","lengthSeconds":"90","author":"MAPPA"},"streamingData":{"adaptiveFormats":[{"itag":137,"mimeType":"video/mp4; codecs=\"avc1.640028\"","bitrate":4000000,"width":1920,"height":1080,"contentLength":"45000000","qualityLabel":"1080p","fps":30},{"itag":136,"mimeType":"video/mp4; codecs=\"avc1.4d401f\"","bitrate":2000000,"width":1280,"height":720,"contentLength":"22000000","qualityLabel":"720p","fps":30},{"itag":140,"mimeType":"audio/mp4; codecs=\"mp4a.40.2\"","bitrate":129000,"contentLength":"1500000"}]}};var ytInitialData = {};</script></body></html>`

	parsed, err := parseYTInitialPlayerResponse(sampleHTML)
	if err != nil {
		t.Fatalf("parseYTInitialPlayerResponse failed: %v", err)
	}
	info, err := buildYouTubeMediaInfoFromPlayerResponse(
		"https://www.youtube.com/watch?v=FN42T38Ok4k",
		"FN42T38Ok4k",
		"Mozilla/5.0",
		"youtube-html",
		true,
		parsed,
	)
	if err != nil {
		t.Fatalf("buildYouTubeMediaInfoFromPlayerResponse failed: %v", err)
	}
	if info.Extractor != "youtube-html" || info.Title != "Chainsaw Man Teaser" {
		t.Fatalf("unexpected info header: %+v", info)
	}
	if len(info.Formats) != 3 {
		t.Fatalf("expected 3 formats (1080p, 720p, audio-140), got %d", len(info.Formats))
	}
	if info.Formats[0].ID != "mp4-137" || info.Formats[0].FileSize != 45000000 || info.Formats[0].AudioSize != 1500000 {
		t.Errorf("unexpected top format: %+v", info.Formats[0])
	}
	if info.Formats[2].ID != "audio-140" || info.Formats[2].URL == "" {
		t.Errorf("expected audio preview placeholder URL, got %+v", info.Formats[2])
	}
}

func TestYouTubeSelectorPrefersVP9AndHighestFPSBitrate(t *testing.T) {
	sampleHTML := `<!doctype html><html><body><script>var ytInitialPlayerResponse = {"playabilityStatus":{"status":"OK"},"videoDetails":{"videoId":"abcdefghijk","title":"High FPS VP9 Test","lengthSeconds":"120","author":"Creator"},"streamingData":{"formats":[{"itag":22,"mimeType":"video/mp4; codecs=\"avc1.64001F\"","bitrate":650000,"width":1280,"height":720,"contentLength":"10000000","qualityLabel":"720p","fps":30,"url":"https://rr1---sn-test.googlevideo.com/videoplayback?itag=22"}],"adaptiveFormats":[{"itag":136,"mimeType":"video/mp4; codecs=\"avc1.4d401f\"","bitrate":1195000,"width":1280,"height":720,"contentLength":"18000000","qualityLabel":"720p","fps":30},{"itag":298,"mimeType":"video/mp4; codecs=\"avc1.4d4020\"","bitrate":2017000,"width":1280,"height":720,"contentLength":"30000000","qualityLabel":"720p60","fps":60},{"itag":247,"mimeType":"video/webm; codecs=\"vp9\"","bitrate":1034000,"width":1280,"height":720,"contentLength":"15000000","qualityLabel":"720p","fps":30},{"itag":302,"mimeType":"video/webm; codecs=\"vp9\"","bitrate":1618000,"width":1280,"height":720,"contentLength":"24000000","qualityLabel":"720p60","fps":60},{"itag":140,"mimeType":"audio/mp4; codecs=\"mp4a.40.2\"","bitrate":129000,"contentLength":"2000000"}]}};var ytInitialData = {};</script></body></html>`

	parsed, err := parseYTInitialPlayerResponse(sampleHTML)
	if err != nil {
		t.Fatalf("parseYTInitialPlayerResponse failed: %v", err)
	}
	info, err := buildYouTubeMediaInfoFromPlayerResponseWithOptions(
		"https://www.youtube.com/watch?v=abcdefghijk",
		"abcdefghijk",
		"Mozilla/5.0",
		"youtube-html",
		true,
		true,
		parsed,
	)
	if err != nil {
		t.Fatalf("buildYouTubeMediaInfoFromPlayerResponseWithOptions failed: %v", err)
	}

	if len(info.Formats) < 3 {
		t.Fatalf("expected at least 3 video formats (vp9-302, mp4-298, prog-22), got %d", len(info.Formats))
	}
	if info.Formats[0].ID != "vp9-302" || info.Formats[0].VideoCodec != "VP9" {
		t.Errorf("expected top 720p format to be vp9-302 (VP9 60fps), got %+v", info.Formats[0])
	}
	if info.Formats[1].ID != "mp4-298" || info.Formats[1].VideoCodec != "H.264" {
		t.Errorf("expected second 720p format to be mp4-298 (H.264 60fps over itag 136), got %+v", info.Formats[1])
	}
	if info.Formats[2].ID != "prog-22" {
		t.Errorf("expected progressive prog-22 after adaptive 720p streams, got %+v", info.Formats[2])
	}

	best := PickBestFormat(info)
	if best == nil || best.ID != "vp9-302" {
		t.Errorf("PickBestFormat = %+v, want vp9-302", best)
	}

	// Verify itagHintFromFormatID + pickRequestedYouTubeFormat handles vp9-* IDs
	ytdlpInfo := &models.MediaInfo{
		Formats: []models.MediaFormat{
			{ID: "ytdlp-vp9-302", Quality: "720p60", HasVideo: true, HasAudio: true},
			{ID: "ytdlp-mp4-298", Quality: "720p60", HasVideo: true, HasAudio: true},
		},
	}
	matched := pickRequestedYouTubeFormat(ytdlpInfo, "vp9-302", "720p60", "")
	if matched == nil || matched.ID != "ytdlp-vp9-302" {
		t.Errorf("pickRequestedYouTubeFormat(vp9-302) = %+v, want ytdlp-vp9-302", matched)
	}
}

func TestDialNetworkForURLMatchesSignedGooglevideoIPFamily(t *testing.T) {
	u4, _ := url.Parse("https://rr1---sn-test.googlevideo.com/videoplayback?itag=136&ip=103.10.20.30")
	if got := dialNetworkForURL(u4); got != "tcp4" {
		t.Errorf("IPv4 googlevideo dialNetworkForURL = %q, want tcp4", got)
	}
	u6, _ := url.Parse("https://rr4---sn-test.googlevideo.com/videoplayback?itag=136&ip=2a09%3Abac5%3Ad664%3A15f%3A%3A23%3A3ca")
	if got := dialNetworkForURL(u6); got != "tcp6" {
		t.Errorf("IPv6 googlevideo dialNetworkForURL = %q, want tcp6", got)
	}
	uOther, _ := url.Parse("https://example.com/video.mp4?ip=1.2.3.4")
	if got := dialNetworkForURL(uOther); got != "" {
		t.Errorf("non-googlevideo dialNetworkForURL = %q, want empty", got)
	}
}

func TestIsYtDlpVersionStale(t *testing.T) {
	now := time.Date(2027, 1, 3, 0, 0, 0, 0, time.UTC)
	if !isYtDlpVersionStale("2024.04.09", now) {
		t.Error("expected 2024.04.09 distro yt-dlp to be treated as stale")
	}
	if !isYtDlpVersionStale("2025.06.30-1", now) {
		t.Error("expected 2025.06.30-1 yt-dlp to be treated as stale")
	}
	if isYtDlpVersionStale("2026.12.12", now) {
		t.Error("expected 2026.12.12 yt-dlp to be fresh")
	}
}
