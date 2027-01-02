package services

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"ngun-x/app/models"
	"ngun-x/utils"
)

// MediaExtractorService detects and extracts downloadable video & audio streams
// from YouTube (via InnerTube API or auto-provisioned yt-dlp), generic HTML5
// webpages (<video>, og:video, JSON-LD), and other video platforms.
type MediaExtractorService struct {
	client     *http.Client
	mp4Muxer   *MP4MuxerService
	mediaTools *MediaToolService
}

// NewMediaExtractorService creates a MediaExtractorService.
func NewMediaExtractorService(client *http.Client, muxer *MP4MuxerService, tools ...*MediaToolService) *MediaExtractorService {
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}
	var mt *MediaToolService
	if len(tools) > 0 && tools[0] != nil {
		mt = tools[0]
	} else {
		mt = NewMediaToolService("", nil)
	}
	return &MediaExtractorService{
		client:     client,
		mp4Muxer:   muxer,
		mediaTools: mt,
	}
}

// IsYouTubeURL parses standard watch, shorts, embed, live, music, and youtu.be URLs.
func (s *MediaExtractorService) IsYouTubeURL(rawURL string) (string, bool) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return "", false
	}
	host := strings.ToLower(u.Hostname())
	host = strings.TrimPrefix(host, "www.")
	host = strings.TrimPrefix(host, "m.")

	switch host {
	case "youtu.be":
		id := strings.Trim(strings.Split(strings.TrimPrefix(u.Path, "/"), "/")[0], " ")
		if isValidYouTubeID(id) {
			return id, true
		}
	case "youtube.com", "music.youtube.com", "youtube-nocookie.com":
		if v := u.Query().Get("v"); isValidYouTubeID(v) {
			return v, true
		}
		parts := strings.Split(strings.Trim(u.Path, "/"), "/")
		if len(parts) >= 2 && (parts[0] == "shorts" || parts[0] == "embed" || parts[0] == "live" || parts[0] == "v") {
			if isValidYouTubeID(parts[1]) {
				return parts[1], true
			}
		}
	}
	return "", false
}

func isValidYouTubeID(id string) bool {
	if len(id) != 11 {
		return false
	}
	for _, r := range id {
		if !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_') {
			return false
		}
	}
	return true
}

// ExtractYouTube resolves downloadable video and audio streams for a YouTube URL.
// It prefers yt-dlp because InnerTube IOS/ANDROID stream URLs are rejected by
// YouTube's googlevideo CDN (HTTP 403) on large Range chunks needed for multi-thread/resume.
func (s *MediaExtractorService) ExtractYouTube(ctx context.Context, rawURL, videoID, cookies string) (*models.MediaInfo, error) {
	return s.ExtractYouTubeMode(ctx, rawURL, videoID, cookies, true)
}

// ExtractYouTubeFast performs a low-latency YouTube metadata/format detection for UI popups.
// It races the InnerTube API and the YouTube watch page HTML (ytInitialPlayerResponse) in parallel
// so weak/flaky networks still detect all resolutions in ~1-3s, and only falls back to yt-dlp
// when both fail. Stream URLs returned here are for preview/selection; downloads are resolved
// through yt-dlp (see DownloadEngineService.AddDownload / runTask).
func (s *MediaExtractorService) ExtractYouTubeFast(ctx context.Context, rawURL, videoID, cookies string) (*models.MediaInfo, error) {
	info, err := s.extractYouTubeFastParallel(ctx, rawURL, videoID, cookies)
	if err == nil && info != nil && len(info.Formats) > 0 {
		return info, nil
	}
	cleanWatchURL := "https://www.youtube.com/watch?v=" + videoID
	// Fast path: only use an already-installed yt-dlp so probing never blocks on binary provisioning
	// (startup warms yt-dlp asynchronously via MediaToolService.EnsureYtDlpAsync).
	if ytInfo, ytErr := s.extractViaYtDlpWithOptions(ctx, cleanWatchURL, cookies, false); ytErr == nil && ytInfo != nil && len(ytInfo.Formats) > 0 {
		return ytInfo, nil
	} else if ytErr != nil && (err == nil || strings.Contains(strings.ToLower(err.Error()), "deadline exceeded")) {
		err = ytErr
	}
	if err != nil {
		return nil, fmt.Errorf("%w (tip: provide browser Cookies in Advanced Headers or install yt-dlp on PATH for full YouTube support)", err)
	}
	return nil, fmt.Errorf("no downloadable streams found for YouTube video %s", videoID)
}

func (s *MediaExtractorService) extractYouTubeFastParallel(ctx context.Context, rawURL, videoID, cookies string) (*models.MediaInfo, error) {
	subCtx, cancel := context.WithTimeout(ctx, 14*time.Second)
	defer cancel()

	type fastRes struct {
		info *models.MediaInfo
		err  error
	}
	ch := make(chan fastRes, 2)
	go func() {
		info, err := s.extractYouTubeInnerTube(subCtx, rawURL, videoID, cookies)
		ch <- fastRes{info: info, err: err}
	}()
	go func() {
		info, err := s.extractYouTubeWatchHTML(subCtx, rawURL, videoID, cookies)
		ch <- fastRes{info: info, err: err}
	}()

	var lastErr error
	for i := 0; i < 2; i++ {
		select {
		case <-subCtx.Done():
			if lastErr == nil {
				lastErr = subCtx.Err()
			}
			return nil, lastErr
		case res := <-ch:
			if res.err == nil && res.info != nil && len(res.info.Formats) > 0 {
				return res.info, nil
			}
			if res.err != nil {
				lastErr = res.err
			}
		}
	}
	return nil, lastErr
}

// ExtractYouTubeMode resolves YouTube streams.
// preferYtDlp=true is strict: it ONLY returns yt-dlp-resolved stream URLs (safe for Range/resume)
// and never silently falls back to InnerTube URLs that fail with HTTP 403 on mid-file chunks.
func (s *MediaExtractorService) ExtractYouTubeMode(ctx context.Context, rawURL, videoID, cookies string, preferYtDlp bool) (*models.MediaInfo, error) {
	cleanWatchURL := "https://www.youtube.com/watch?v=" + videoID
	if preferYtDlp {
		ytInfo, err := s.extractViaYtDlpWithCookies(ctx, cleanWatchURL, cookies)
		if err == nil && ytInfo != nil && len(ytInfo.Formats) > 0 {
			return ytInfo, nil
		}
		if err == nil {
			err = fmt.Errorf("yt-dlp returned no formats")
		}
		return nil, fmt.Errorf("resolve YouTube stream via yt-dlp: %w", err)
	}

	info, err := s.extractYouTubeInnerTube(ctx, rawURL, videoID, cookies)
	if err == nil && info != nil && len(info.Formats) > 0 {
		return info, nil
	}

	// Fallback to yt-dlp for age-restricted / ciphered streams
	if ytInfo, ytErr := s.extractViaYtDlp(ctx, cleanWatchURL); ytErr == nil && ytInfo != nil && len(ytInfo.Formats) > 0 {
		return ytInfo, nil
	} else if ytErr != nil && err == nil {
		err = ytErr
	}

	if err != nil {
		return nil, fmt.Errorf("%w (tip: provide browser Cookies in Advanced Headers or install yt-dlp on PATH for full YouTube support)", err)
	}
	return nil, fmt.Errorf("no downloadable streams found for YouTube video %s", videoID)
}

// extractYouTubeInnerTube queries IOS and ANDROID InnerTube clients in parallel and returns
// the first successful player response (typically ~1s total instead of 2x sequential timeouts).
func (s *MediaExtractorService) extractYouTubeInnerTube(ctx context.Context, rawURL, videoID, cookies string) (*models.MediaInfo, error) {
	type ytClientProfile struct {
		name      string
		clientCtx map[string]any
		userAgent string
		clientID  string
		version   string
	}

	profiles := []ytClientProfile{
		{
			name: "IOS",
			clientCtx: map[string]any{
				"clientName":    "IOS",
				"clientVersion": "20.10.4",
				"deviceMake":    "Apple",
				"deviceModel":   "iPhone16,2",
				"osName":        "iPhone",
				"osVersion":     "18.3.2.22D82",
				"hl":            "en",
				"gl":            "US",
			},
			userAgent: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
			clientID:  "5",
			version:   "20.10.4",
		},
		{
			name: "ANDROID",
			clientCtx: map[string]any{
				"clientName":        "ANDROID",
				"clientVersion":     "20.10.38",
				"androidSdkVersion": 35,
				"hl":                "en",
				"gl":                "US",
			},
			userAgent: "com.google.android.youtube/20.10.38 (Linux; U; Android 15) gzip",
			clientID:  "3",
			version:   "20.10.38",
		},
	}

	subCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()

	type ytResult struct {
		info *models.MediaInfo
		err  error
	}
	resCh := make(chan ytResult, len(profiles))
	for _, prof := range profiles {
		go func(p ytClientProfile) {
			info, err := s.fetchInnerTube(subCtx, rawURL, videoID, cookies, p.clientCtx, p.userAgent, p.clientID, p.version)
			resCh <- ytResult{info: info, err: err}
		}(prof)
	}

	var lastErr error
	for i := 0; i < len(profiles); i++ {
		select {
		case <-subCtx.Done():
			if lastErr == nil {
				lastErr = subCtx.Err()
			}
			return nil, lastErr
		case res := <-resCh:
			if res.err == nil && res.info != nil && len(res.info.Formats) > 0 {
				return res.info, nil
			}
			if res.err != nil {
				lastErr = res.err
			}
		}
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("YouTube InnerTube returned no streams")
	}
	return nil, lastErr
}

type innerTubeResponse struct {
	PlayabilityStatus struct {
		Status string `json:"status"`
		Reason string `json:"reason"`
	} `json:"playabilityStatus"`
	VideoDetails struct {
		VideoID       string `json:"videoId"`
		Title         string `json:"title"`
		LengthSeconds string `json:"lengthSeconds"`
		Author        string `json:"author"`
		Thumbnail     struct {
			Thumbnails []struct {
				URL    string `json:"url"`
				Width  int    `json:"width"`
				Height int    `json:"height"`
			} `json:"thumbnails"`
		} `json:"thumbnail"`
	} `json:"videoDetails"`
	StreamingData struct {
		Formats         []innerTubeFormat `json:"formats"`
		AdaptiveFormats []innerTubeFormat `json:"adaptiveFormats"`
	} `json:"streamingData"`
}

type innerTubeFormat struct {
	Itag          int    `json:"itag"`
	URL           string `json:"url"`
	MimeType      string `json:"mimeType"`
	Bitrate       int64  `json:"bitrate"`
	Width         int    `json:"width"`
	Height        int    `json:"height"`
	ContentLength string `json:"contentLength"`
	QualityLabel  string `json:"qualityLabel"`
	AudioQuality  string `json:"audioQuality"`
	FPS           int    `json:"fps"`
}

func (s *MediaExtractorService) fetchInnerTube(
	ctx context.Context,
	rawURL, videoID, cookies string,
	clientCtx map[string]any,
	userAgent, clientID, clientVer string,
) (*models.MediaInfo, error) {
	bodyObj := map[string]any{
		"videoId": videoID,
		"context": map[string]any{
			"client": clientCtx,
		},
	}
	bodyBytes, err := json.Marshal(bodyObj)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		"https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
		bytes.NewReader(bodyBytes),
	)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("X-YouTube-Client-Name", clientID)
	req.Header.Set("X-YouTube-Client-Version", clientVer)
	if cookies != "" {
		req.Header.Set("Cookie", cookies)
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("YouTube InnerTube HTTP %d", resp.StatusCode)
	}

	var parsed innerTubeResponse
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, fmt.Errorf("decode YouTube player response: %w", err)
	}

	if parsed.PlayabilityStatus.Status != "OK" {
		reason := parsed.PlayabilityStatus.Reason
		if reason == "" {
			reason = parsed.PlayabilityStatus.Status
		}
		return nil, fmt.Errorf("YouTube video unavailable: %s", reason)
	}

	hasFFmpeg := s.mp4Muxer != nil && s.mp4Muxer.HasFFmpeg()
	return buildYouTubeMediaInfoFromPlayerResponseWithOptions(rawURL, videoID, userAgent, "youtube-innertube", false, hasFFmpeg, &parsed)
}

// extractYouTubeWatchHTML fetches the YouTube watch page (same single HTTP GET the browser uses)
// and parses embedded ytInitialPlayerResponse JSON for ultra-reliable resolution detection on slow
// or bot-checked networks where InnerTube mobile clients fail or time out.
func (s *MediaExtractorService) extractYouTubeWatchHTML(ctx context.Context, rawURL, videoID, cookies string) (*models.MediaInfo, error) {
	watchURL := "https://www.youtube.com/watch?v=" + videoID + "&hl=en"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, watchURL, nil)
	if err != nil {
		return nil, err
	}
	const desktopUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
	req.Header.Set("User-Agent", desktopUA)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	req.Header.Set("Accept-Encoding", "gzip")
	if cookies != "" {
		req.Header.Set("Cookie", cookies)
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("YouTube watch page HTTP %d", resp.StatusCode)
	}

	var reader io.Reader = resp.Body
	if strings.EqualFold(resp.Header.Get("Content-Encoding"), "gzip") {
		gz, gzErr := gzip.NewReader(resp.Body)
		if gzErr != nil {
			return nil, gzErr
		}
		defer gz.Close()
		reader = gz
	}

	rawHTML, err := io.ReadAll(io.LimitReader(reader, 4*1024*1024))
	if err != nil {
		return nil, err
	}

	parsed, err := parseYTInitialPlayerResponse(string(rawHTML))
	if err != nil {
		return nil, err
	}
	if parsed.PlayabilityStatus.Status != "" && parsed.PlayabilityStatus.Status != "OK" {
		reason := parsed.PlayabilityStatus.Reason
		if reason == "" {
			reason = parsed.PlayabilityStatus.Status
		}
		return nil, fmt.Errorf("YouTube video unavailable: %s", reason)
	}

	canonicalURL := "https://www.youtube.com/watch?v=" + videoID
	hasFFmpeg := s.mp4Muxer != nil && s.mp4Muxer.HasFFmpeg()
	return buildYouTubeMediaInfoFromPlayerResponseWithOptions(canonicalURL, videoID, desktopUA, "youtube-html", true, hasFFmpeg, parsed)
}

func parseYTInitialPlayerResponse(htmlText string) (*innerTubeResponse, error) {
	markers := []string{
		"var ytInitialPlayerResponse = ",
		"window[\"ytInitialPlayerResponse\"] = ",
		"ytInitialPlayerResponse = ",
	}
	startIdx := -1
	for _, m := range markers {
		if idx := strings.Index(htmlText, m); idx >= 0 {
			startIdx = idx + len(m)
			break
		}
	}
	if startIdx < 0 {
		return nil, fmt.Errorf("ytInitialPlayerResponse not found in watch HTML")
	}
	rest := strings.TrimLeft(htmlText[startIdx:], " \t\r\n")
	if !strings.HasPrefix(rest, "{") {
		return nil, fmt.Errorf("invalid ytInitialPlayerResponse JSON prefix")
	}
	var parsed innerTubeResponse
	dec := json.NewDecoder(strings.NewReader(rest))
	if err := dec.Decode(&parsed); err != nil {
		return nil, fmt.Errorf("decode ytInitialPlayerResponse: %w", err)
	}
	return &parsed, nil
}

func isBetterYTQualityCandidate(curFPS, oldFPS float64, curBitrate, oldBitrate float64, curSize, oldSize int64) bool {
	if curFPS != oldFPS {
		return curFPS > oldFPS
	}
	if curBitrate != oldBitrate {
		return curBitrate > oldBitrate
	}
	return curSize > oldSize
}

func buildYouTubeMediaInfoFromPlayerResponse(
	rawURL, videoID, userAgent, extractor string,
	allowPreviewPlaceholder bool,
	parsed *innerTubeResponse,
) (*models.MediaInfo, error) {
	return buildYouTubeMediaInfoFromPlayerResponseWithOptions(rawURL, videoID, userAgent, extractor, allowPreviewPlaceholder, false, parsed)
}

func buildYouTubeMediaInfoFromPlayerResponseWithOptions(
	rawURL, videoID, userAgent, extractor string,
	allowPreviewPlaceholder, includeVP9 bool,
	parsed *innerTubeResponse,
) (*models.MediaInfo, error) {
	if parsed == nil {
		return nil, fmt.Errorf("empty YouTube player response")
	}
	previewStreamURL := func(f innerTubeFormat) string {
		if f.URL != "" {
			return f.URL
		}
		if allowPreviewPlaceholder && f.Itag > 0 {
			return fmt.Sprintf("https://www.youtube.com/watch?v=%s&itag=%d", videoID, f.Itag)
		}
		return ""
	}

	title := strings.TrimSpace(parsed.VideoDetails.Title)
	if title == "" {
		title = "youtube_" + videoID
	}
	safeTitle := utils.SanitizeFileName(title)
	durSec, _ := strconv.Atoi(parsed.VideoDetails.LengthSeconds)

	thumb := fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", videoID)
	if n := len(parsed.VideoDetails.Thumbnail.Thumbnails); n > 0 {
		thumb = parsed.VideoDetails.Thumbnail.Thumbnails[n-1].URL
	}

	// Find best stereo AAC audio/mp4 stream (for pairing with adaptive video streams; prefer itag 140 over low-bitrate/DRC)
	var bestMP4Audio *innerTubeFormat
	var audioTracks []innerTubeFormat
	for i := range parsed.StreamingData.AdaptiveFormats {
		f := parsed.StreamingData.AdaptiveFormats[i]
		if previewStreamURL(f) == "" {
			continue
		}
		mimeLower := strings.ToLower(f.MimeType)
		if strings.HasPrefix(mimeLower, "audio/mp4") {
			audioTracks = append(audioTracks, f)
			if bestMP4Audio == nil || f.Itag == 140 || (bestMP4Audio.Itag != 140 && f.Bitrate > bestMP4Audio.Bitrate) {
				cp := f
				bestMP4Audio = &cp
			}
		} else if strings.HasPrefix(mimeLower, "audio/webm") {
			audioTracks = append(audioTracks, f)
		}
	}

	var audioURL string
	var audioSize int64
	if bestMP4Audio != nil {
		audioURL = previewStreamURL(*bestMP4Audio)
		audioSize, _ = strconv.ParseInt(bestMP4Audio.ContentLength, 10, 64)
	}

	// 1. Progressive combined streams (kept after adaptive high-bitrate streams of the same resolution)
	progressiveByHeight := make(map[int][]models.MediaFormat)
	for _, f := range parsed.StreamingData.Formats {
		u := previewStreamURL(f)
		if u == "" {
			continue
		}
		sz, _ := strconv.ParseInt(f.ContentLength, 10, 64)
		q := f.QualityLabel
		if q == "" && f.Height > 0 {
			q = fmt.Sprintf("%dp", f.Height)
		}
		progressiveByHeight[f.Height] = append(progressiveByHeight[f.Height], models.MediaFormat{
			ID:            fmt.Sprintf("prog-%d", f.Itag),
			Label:         fmt.Sprintf("%s MP4 (Direct Video + Audio)", q),
			Quality:       q,
			Container:     "mp4",
			VideoCodec:    extractCodec(f.MimeType),
			URL:           u,
			FileSize:      sz,
			HasVideo:      true,
			HasAudio:      true,
			NeedsMux:      false,
			SuggestedName: fmt.Sprintf("%s [%s].mp4", safeTitle, q),
			Category:      "Video",
			UserAgent:     userAgent,
			Referer:       rawURL,
		})
	}

	// 2. Adaptive video tracks per resolution: track best VP9 (when ffmpeg is available), H.264 (avc1), and AV1 (av01)
	vp9ByHeight := make(map[int]innerTubeFormat)
	h264ByHeight := make(map[int]innerTubeFormat)
	av1ByHeight := make(map[int]innerTubeFormat)
	allHeightSet := make(map[int]bool)
	for h := range progressiveByHeight {
		allHeightSet[h] = true
	}

	for _, f := range parsed.StreamingData.AdaptiveFormats {
		if previewStreamURL(f) == "" || f.Height <= 0 {
			continue
		}
		mimeLower := strings.ToLower(f.MimeType)
		sz, _ := strconv.ParseInt(f.ContentLength, 10, 64)
		switch {
		case includeVP9 && (strings.HasPrefix(mimeLower, "video/webm") || strings.Contains(mimeLower, "vp9") || strings.Contains(mimeLower, "vp09")):
			prev, ok := vp9ByHeight[f.Height]
			prevSz, _ := strconv.ParseInt(prev.ContentLength, 10, 64)
			if !ok || isBetterYTQualityCandidate(float64(f.FPS), float64(prev.FPS), float64(f.Bitrate), float64(prev.Bitrate), sz, prevSz) {
				vp9ByHeight[f.Height] = f
				allHeightSet[f.Height] = true
			}
		case strings.HasPrefix(mimeLower, "video/mp4") && strings.Contains(mimeLower, "avc1"):
			prev, ok := h264ByHeight[f.Height]
			prevSz, _ := strconv.ParseInt(prev.ContentLength, 10, 64)
			if !ok || isBetterYTQualityCandidate(float64(f.FPS), float64(prev.FPS), float64(f.Bitrate), float64(prev.Bitrate), sz, prevSz) {
				h264ByHeight[f.Height] = f
				allHeightSet[f.Height] = true
			}
		case strings.HasPrefix(mimeLower, "video/mp4") && strings.Contains(mimeLower, "av01"):
			prev, ok := av1ByHeight[f.Height]
			prevSz, _ := strconv.ParseInt(prev.ContentLength, 10, 64)
			if !ok || isBetterYTQualityCandidate(float64(f.FPS), float64(prev.FPS), float64(f.Bitrate), float64(prev.Bitrate), sz, prevSz) {
				av1ByHeight[f.Height] = f
				allHeightSet[f.Height] = true
			}
		}
	}

	heights := make([]int, 0, len(allHeightSet))
	for h := range allHeightSet {
		heights = append(heights, h)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(heights)))

	formats := make([]models.MediaFormat, 0, len(heights)*2+6)
	appendAdaptive := func(idPrefix string, f innerTubeFormat) {
		sz, _ := strconv.ParseInt(f.ContentLength, 10, 64)
		q := f.QualityLabel
		if q == "" {
			q = fmt.Sprintf("%dp", f.Height)
			if f.FPS >= 50 {
				q = fmt.Sprintf("%dp%d", f.Height, f.FPS)
			}
		}
		codec := shortVideoCodec(f.MimeType)
		hasAudio := audioURL != ""
		label := fmt.Sprintf("%s MP4 • %s", q, codec)
		if hasAudio {
			label += " (Video + Audio)"
		} else {
			label += " (Video Only)"
		}

		formats = append(formats, models.MediaFormat{
			ID:            fmt.Sprintf("%s-%d", idPrefix, f.Itag),
			Label:         label,
			Quality:       q,
			Container:     "mp4",
			VideoCodec:    codec,
			AudioCodec:    "AAC",
			URL:           previewStreamURL(f),
			AudioURL:      audioURL,
			FileSize:      sz,
			AudioSize:     audioSize,
			HasVideo:      true,
			HasAudio:      hasAudio,
			NeedsMux:      hasAudio,
			SuggestedName: fmt.Sprintf("%s [%s].mp4", safeTitle, q),
			Category:      "Video",
			UserAgent:     userAgent,
			Referer:       rawURL,
		})
	}

	for _, h := range heights {
		hasVP9 := false
		hasH264 := false
		if vf, ok := vp9ByHeight[h]; ok {
			appendAdaptive("vp9", vf)
			hasVP9 = true
		}
		if hf, ok := h264ByHeight[h]; ok {
			appendAdaptive("mp4", hf)
			hasH264 = true
		}
		if !hasVP9 && !hasH264 {
			if af, ok := av1ByHeight[h]; ok {
				appendAdaptive("mp4", af)
			}
		}
		if progs := progressiveByHeight[h]; len(progs) > 0 {
			formats = append(formats, progs...)
		}
	}

	// 3. Audio-only tracks (M4A / WebM)
	sort.Slice(audioTracks, func(i, j int) bool {
		return audioTracks[i].Bitrate > audioTracks[j].Bitrate
	})
	seenAudio := make(map[string]bool)
	for _, a := range audioTracks {
		mimeLower := strings.ToLower(a.MimeType)
		ext := "m4a"
		codec := "AAC"
		if strings.HasPrefix(mimeLower, "audio/webm") {
			ext = "webm"
			codec = "Opus"
		}
		kbps := a.Bitrate / 1000
		dedupKey := fmt.Sprintf("%s-%d", ext, kbps/16)
		if seenAudio[dedupKey] {
			continue
		}
		seenAudio[dedupKey] = true

		sz, _ := strconv.ParseInt(a.ContentLength, 10, 64)
		formats = append(formats, models.MediaFormat{
			ID:            fmt.Sprintf("audio-%d", a.Itag),
			Label:         fmt.Sprintf("Audio Only • %s (%d kbps)", strings.ToUpper(ext), kbps),
			Quality:       fmt.Sprintf("%d kbps", kbps),
			Container:     ext,
			AudioCodec:    codec,
			URL:           previewStreamURL(a),
			FileSize:      sz,
			HasVideo:      false,
			HasAudio:      true,
			NeedsMux:      false,
			SuggestedName: fmt.Sprintf("%s.%s", safeTitle, ext),
			Category:      "Music",
			UserAgent:     userAgent,
			Referer:       rawURL,
		})
	}

	if len(formats) == 0 {
		return nil, fmt.Errorf("no direct media streams returned by YouTube")
	}

	return &models.MediaInfo{
		Platform:        "YouTube",
		Title:           title,
		Author:          parsed.VideoDetails.Author,
		DurationSeconds: durSec,
		ThumbnailURL:    thumb,
		SourceURL:       rawURL,
		Extractor:       extractor,
		Formats:         formats,
	}, nil
}

// ExtractFromHTML parses a generic HTML webpage to detect embedded video or audio streams.
func (s *MediaExtractorService) ExtractFromHTML(
	ctx context.Context,
	rawURL, cookies, userAgent, referer string,
) (*models.MediaInfo, error) {
	// If yt-dlp is installed on the host and URL is a known video platform, try it first
	if isKnownVideoPlatform(rawURL) {
		if info, err := s.extractViaYtDlp(ctx, rawURL); err == nil && info != nil && len(info.Formats) > 0 {
			return info, nil
		}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	if userAgent != "" {
		req.Header.Set("User-Agent", userAgent)
	}
	if cookies != "" {
		req.Header.Set("Cookie", cookies)
	}
	if referer != "" {
		req.Header.Set("Referer", referer)
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("HTML page HTTP %d", resp.StatusCode)
	}

	// Read up to 2 MB of HTML
	bodyBytes, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return nil, err
	}
	page := string(bodyBytes)
	baseURL := resp.Request.URL

	title := extractMetaContent(page, "og:title")
	if title == "" {
		title = extractHTMLTitle(page)
	}
	if title == "" {
		title = "web_video"
	}
	title = strings.TrimSpace(html.UnescapeString(title))
	safeTitle := utils.SanitizeFileName(title)
	thumb := resolveRelativeURL(baseURL, extractMetaContent(page, "og:image"))

	candidates := collectHTMLMediaURLs(page, baseURL)
	if len(candidates) == 0 {
		// Check embedded player <iframe> URLs (1 level deep) for .m3u8 / .mp4 streams
		candidates = s.probeIframeEmbeds(ctx, page, baseURL, cookies, userAgent, rawURL)
	}

	// Forward cookies set by the embed page (e.g. Laravel/Cloudflare session cookies) to media probes
	probeCookies := cookies
	if setCookies := resp.Cookies(); len(setCookies) > 0 {
		parts := make([]string, 0, len(setCookies)+1)
		if probeCookies != "" {
			parts = append(parts, probeCookies)
		}
		for _, sc := range setCookies {
			if sc.Name != "" && sc.Value != "" {
				parts = append(parts, sc.Name+"="+sc.Value)
			}
		}
		probeCookies = strings.Join(parts, "; ")
	}

	formats := make([]models.MediaFormat, 0, len(candidates))
	for _, mediaURL := range candidates {
		if IsHLSURL(mediaURL) {
			if hlsRes, hErr := s.ProbeHLS(ctx, mediaURL, title, nil, probeCookies, userAgent, rawURL); hErr == nil && hlsRes != nil && hlsRes.Media != nil {
				formats = append(formats, hlsRes.Media.Formats...)
				continue
			}
		}

		// Probe stream via HEAD with GET Range=0-15 fallback (resolves 302 chains, true size, Content-Disposition, and MIME type)
		hasClassicExt := hasDirectMediaExt(mediaURL)
		probedSize, probedCT, probedName, probedFinalURL, probedStatus := s.probeHTMLMediaCandidate(ctx, mediaURL, probeCookies, userAgent, rawURL)
		// Reject dead/protected SEO schema URLs (e.g. og:video returning HTTP 401/403/404/410)
		if probedStatus >= 400 {
			continue
		}
		if IsHLSContentType(probedCT) || IsHLSURL(probedFinalURL) {
			hlsTarget := probedFinalURL
			if hlsTarget == "" {
				hlsTarget = mediaURL
			}
			if hlsRes, hErr := s.ProbeHLS(ctx, hlsTarget, title, nil, probeCookies, userAgent, rawURL); hErr == nil && hlsRes != nil && hlsRes.Media != nil {
				formats = append(formats, hlsRes.Media.Formats...)
				continue
			}
		}
		// For extensionless JS player URLs (e.g. /video/13751), require confirmed media Content-Type or media filename
		if !hasClassicExt && !isMediaProbeResponse(probedCT, probedFinalURL, probedName) {
			continue
		}

		resolvedURL := mediaURL
		if probedFinalURL != "" && (hasDirectMediaExt(probedFinalURL) || isMediaProbeResponse(probedCT, probedFinalURL, probedName)) {
			resolvedURL = probedFinalURL
		}

		ext := detectMediaExtFromProbe(resolvedURL, probedCT, probedName)
		cat := "Video"
		hasVideo := true
		if ext == "mp3" || ext == "m4a" || ext == "wav" || ext == "ogg" || ext == "flac" {
			cat = "Music"
			hasVideo = false
		}
		fileName := probedName
		if fileName == "" {
			fileName = utils.ExtractFileName(resolvedURL, "")
		}
		if fileName == "" || !strings.Contains(fileName, ".") {
			fileName = fmt.Sprintf("%s.%s", safeTitle, ext)
		}
		fileName = utils.SanitizeFileName(fileName)

		label := fmt.Sprintf("Detected %s Stream #%d", strings.ToUpper(ext), len(formats)+1)
		formats = append(formats, models.MediaFormat{
			ID:            fmt.Sprintf("web-%d", len(formats)+1),
			Label:         label,
			Quality:       strings.ToUpper(ext),
			Container:     ext,
			URL:           resolvedURL,
			FileSize:      probedSize,
			HasVideo:      hasVideo,
			HasAudio:      true,
			NeedsMux:      false,
			SuggestedName: fileName,
			Category:      cat,
			UserAgent:     userAgent,
			Referer:       rawURL,
		})
	}
	if len(formats) == 0 {
		// Fallback to yt-dlp for dynamic AJAX/JS video sites (e.g. eporner, vimeo, dailymotion, 1000+ supported extractors)
		if ytInfo, ytErr := s.extractViaYtDlpWithProvision(ctx, rawURL, false); ytErr == nil && ytInfo != nil && len(ytInfo.Formats) > 0 {
			return ytInfo, nil
		}
		return nil, fmt.Errorf("no embedded video found on page")
	}

	return &models.MediaInfo{
		Platform:     baseURL.Hostname(),
		Title:        title,
		ThumbnailURL: thumb,
		SourceURL:    rawURL,
		Extractor:    "html5-detector",
		Formats:      formats,
	}, nil
}

func (s *MediaExtractorService) findOrProvisionYtDlp(ctx context.Context) string {
	if s.mediaTools == nil {
		return ""
	}
	if existing := s.mediaTools.FindYtDlp(); existing != "" {
		return existing
	}
	// Auto-provision yt-dlp on first video URL on fresh PCs (when DataDir is configured)
	if s.mediaTools.dataDir != "" {
		if provisioned, err := s.mediaTools.EnsureYtDlp(ctx); err == nil {
			return provisioned
		}
	}
	return ""
}

// extractViaYtDlp invokes yt-dlp (auto-provisioning it if missing) to support YouTube + 1000+ video sites.
func (s *MediaExtractorService) extractViaYtDlp(ctx context.Context, rawURL string) (*models.MediaInfo, error) {
	return s.extractViaYtDlpWithOptions(ctx, rawURL, "", true)
}

func (s *MediaExtractorService) extractViaYtDlpWithCookies(ctx context.Context, rawURL, cookies string) (*models.MediaInfo, error) {
	return s.extractViaYtDlpWithOptions(ctx, rawURL, cookies, true)
}

func (s *MediaExtractorService) extractViaYtDlpWithProvision(ctx context.Context, rawURL string, provision bool) (*models.MediaInfo, error) {
	return s.extractViaYtDlpWithOptions(ctx, rawURL, "", provision)
}

func hasYTJSRuntime() bool {
	for _, rt := range []string{"deno", "node", "bun", "qjs"} {
		if _, err := exec.LookPath(rt); err == nil {
			return true
		}
	}
	return false
}

func (s *MediaExtractorService) extractViaYtDlpWithOptions(ctx context.Context, rawURL, cookies string, provision bool) (*models.MediaInfo, error) {
	bin := ""
	if provision {
		bin = s.findOrProvisionYtDlp(ctx)
	} else if s.mediaTools != nil {
		bin = s.mediaTools.FindYtDlp()
	}
	if bin == "" {
		return nil, fmt.Errorf("yt-dlp not available")
	}

	cookieFile := ""
	if strings.TrimSpace(cookies) != "" {
		if path, err := writeNetscapeCookiesFile(rawURL, cookies); err == nil && path != "" {
			cookieFile = path
			defer func() { _ = os.Remove(cookieFile) }()
		}
	}

	runOnceWithBin := func(binPath string, useCookies bool, timeout time.Duration, extraArgs ...string) ([]byte, error) {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		cmdCtx, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()

		args := append([]string{}, extraArgs...)
		// Explicitly allow adaptive video+audio or single-stream matches so fresh Linux systems
		// without ffmpeg don't fail with "Requested format is not available" during JSON inspection.
		args = append(args,
			"-f", "bv*+ba/b/bv*/ba",
			"--socket-timeout", "20",
			"--extractor-retries", "2",
			"--dump-single-json",
			"--no-playlist",
			"--no-warnings",
		)
		if useCookies && cookieFile != "" {
			args = append(args, "--cookies", cookieFile)
		}
		args = append(args, rawURL)

		var stdout, stderr bytes.Buffer
		cmd := exec.CommandContext(cmdCtx, binPath, args...)
		cmd.WaitDelay = 2 * time.Second
		hideConsoleWindow(cmd)
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		err := cmd.Run()
		if err == nil && stdout.Len() > 0 {
			return stdout.Bytes(), nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		detail := conciseYtDlpError(stderr.String())
		if cmdCtx.Err() != nil {
			if detail != "" {
				return nil, fmt.Errorf("%w (%s)", cmdCtx.Err(), detail)
			}
			return nil, cmdCtx.Err()
		}
		if detail != "" {
			if err != nil {
				return nil, fmt.Errorf("%w: %s", err, detail)
			}
			return nil, fmt.Errorf("%s", detail)
		}
		if err != nil {
			return nil, err
		}
		return nil, fmt.Errorf("yt-dlp produced empty output")
	}

	_, isYTURL := s.IsYouTubeURL(rawURL)
	ipFlag := probePreferredIPFlag(ctx, rawURL)
	withIP := func(flag string, extra ...string) []string {
		if flag == "" {
			return extra
		}
		return append([]string{flag}, extra...)
	}
	hasJS := hasYTJSRuntime()

	runExtractionStrategy := func(binPath string) ([]byte, error) {
		runOnce := func(timeout time.Duration, extraArgs ...string) ([]byte, error) {
			return runOnceWithBin(binPath, true, timeout, extraArgs...)
		}

		// Attempt 1: Use detected working IP family (avoids 20-60s stalls when IPv4 or IPv6 is blackholed).
		// On machines with a JS runtime (Node/Deno), tv_samsung returns full Range-capable streams faster.
		// On fresh Linux systems without Deno/Node, tv_samsung fails with "Requested format is not available",
		// so start directly with yt-dlp's default clients (VISIONOS / android_sdkless).
		var out []byte
		var err error
		if isYTURL && hasJS {
			out, err = runOnce(35*time.Second, withIP(ipFlag, "--extractor-args", "youtube:player_client=tv_samsung")...)
		} else {
			out, err = runOnce(40*time.Second, withIP(ipFlag)...)
		}
		if err != nil && ctx.Err() == nil {
			lowerErr := strings.ToLower(err.Error())
			if strings.Contains(lowerErr, "not a bot") || strings.Contains(lowerErr, "sign in") {
				altFlag := "-6"
				if ipFlag == "-6" {
					altFlag = "-4"
				}
				if isYTURL && hasJS {
					if outAlt, errAlt := runOnce(30*time.Second, altFlag, "--extractor-args", "youtube:player_client=tv_samsung"); errAlt == nil {
						out, err = outAlt, nil
					} else if ctx.Err() != nil {
						return nil, ctx.Err()
					}
				}
				if err != nil {
					if outAlt, errAlt := runOnce(35*time.Second, altFlag); errAlt == nil {
						out, err = outAlt, nil
					} else if ctx.Err() != nil {
						return nil, ctx.Err()
					}
				}
			} else {
				// If Attempt 1 used tv_samsung, fall back to yt-dlp default clients on the same IP family.
				if isYTURL && hasJS {
					if outDef, errDef := runOnce(35*time.Second, withIP(ipFlag)...); errDef == nil {
						out, err = outDef, nil
					} else if ctx.Err() != nil {
						return nil, ctx.Err()
					} else {
						err = errDef
					}
				}
				// If default clients failed (e.g. cookies disabled unauthenticated mobile clients or format mismatch),
				// retry WITHOUT browser cookies and/or with android_sdkless (works without JS runtime on Linux).
				if err != nil && isYTURL && cookieFile != "" {
					if outNoCk, errNoCk := runOnceWithBin(binPath, false, 35*time.Second, withIP(ipFlag)...); errNoCk == nil {
						out, err = outNoCk, nil
					} else if ctx.Err() != nil {
						return nil, ctx.Err()
					}
				}
				if err != nil && isYTURL {
					if outMob, errMob := runOnceWithBin(binPath, false, 30*time.Second, withIP(ipFlag, "--extractor-args", "youtube:player_client=android_sdkless")...); errMob == nil {
						out, err = outMob, nil
					} else if ctx.Err() != nil {
						return nil, ctx.Err()
					}
				}
				if err != nil {
					altFlag := "-4"
					if ipFlag == "-4" {
						altFlag = "-6"
					}
					if outAlt, errAlt := runOnce(30*time.Second, altFlag); errAlt == nil {
						out, err = outAlt, nil
					} else if ctx.Err() != nil {
						return nil, ctx.Err()
					} else if strings.Contains(strings.ToLower(errAlt.Error()), "not a bot") && altFlag == "-4" {
						if out6, err6 := runOnce(30*time.Second, "-6"); err6 == nil {
							out, err = out6, nil
						}
					}
				}
			}
		}
		return out, err
	}

	out, err := runExtractionStrategy(bin)
	// Self-heal on Linux Mint / Ubuntu / Fedora: if a distro-installed /usr/bin/yt-dlp failed
	// with "Requested format is not available", automatically download the latest official
	// yt-dlp into NGUN-X's managed bin dir and retry once.
	if err != nil && isYTURL && provision && s.mediaTools != nil && !s.mediaTools.isManagedPath(bin) {
		low := strings.ToLower(err.Error())
		if strings.Contains(low, "requested format is not available") || strings.Contains(low, "unable to extract") {
			if freshBin, upErr := s.mediaTools.UpdateYtDlp(ctx); upErr == nil && freshBin != "" && freshBin != bin {
				if out2, err2 := runExtractionStrategy(freshBin); err2 == nil {
					out, err = out2, nil
				}
			}
		}
	}
	if err != nil {
		return nil, err
	}

	type ytdlpFmt struct {
		FormatID   string            `json:"format_id"`
		URL        string            `json:"url"`
		Ext        string            `json:"ext"`
		Height     int               `json:"height"`
		FPS        float64           `json:"fps"`
		TBR        float64           `json:"tbr"`
		VBR        float64           `json:"vbr"`
		ABR        float64           `json:"abr"`
		VCodec     string            `json:"vcodec"`
		ACodec     string            `json:"acodec"`
		Filesize   int64             `json:"filesize"`
		FilesizeAp int64             `json:"filesize_approx"`
		FormatNote string            `json:"format_note"`
		Protocol   string            `json:"protocol"`
		Headers    map[string]string `json:"http_headers"`
	}
	var doc struct {
		Title     string     `json:"title"`
		Uploader  string     `json:"uploader"`
		Duration  float64    `json:"duration"`
		Thumbnail string     `json:"thumbnail"`
		Extractor string     `json:"extractor_key"`
		Formats   []ytdlpFmt `json:"formats"`
	}
	if err := json.Unmarshal(out, &doc); err != nil {
		return nil, err
	}

	safeTitle := utils.SanitizeFileName(doc.Title)
	if safeTitle == "" {
		safeTitle = "video"
	}

	// Find best non-DRC stereo M4A/AAC audio stream (itag 140 preferred over DRC/low-bitrate)
	var bestAudio *ytdlpFmt
	for i := range doc.Formats {
		f := &doc.Formats[i]
		if f.URL == "" || strings.Contains(f.Protocol, "m3u8") {
			continue
		}
		explicitNoV := strings.EqualFold(f.VCodec, "none")
		hasA := f.ACodec != "" && !strings.EqualFold(f.ACodec, "none")
		if explicitNoV && hasA && (f.Ext == "m4a" || strings.HasPrefix(f.ACodec, "mp4a")) {
			isDRC := strings.Contains(strings.ToLower(f.FormatID), "drc")
			bestDRC := bestAudio != nil && strings.Contains(strings.ToLower(bestAudio.FormatID), "drc")
			if bestAudio == nil ||
				(f.FormatID == "140" && bestAudio.FormatID != "140") ||
				(bestAudio.FormatID != "140" && ((!isDRC && bestDRC) || (isDRC == bestDRC && f.ABR > bestAudio.ABR))) {
				bestAudio = f
			}
		}
	}

	hasFFmpeg := s.mp4Muxer != nil && s.mp4Muxer.HasFFmpeg()

	type scoredFormat struct {
		fmt    models.MediaFormat
		height int
		isAV1  bool
	}
	progressiveVideos := make([]scoredFormat, 0)
	audioOnlyFormats := make([]models.MediaFormat, 0)
	vp9ByHeight := make(map[int]ytdlpFmt)
	h264ByHeight := make(map[int]ytdlpFmt)
	av1ByHeight := make(map[int]ytdlpFmt)
	heightSet := make(map[int]bool)

	fmtBitrate := func(f ytdlpFmt) float64 {
		if f.VBR > 0 {
			return f.VBR
		}
		return f.TBR
	}
	fmtSize := func(f ytdlpFmt) int64 {
		if f.Filesize > 0 {
			return f.Filesize
		}
		return f.FilesizeAp
	}

	for _, f := range doc.Formats {
		if f.URL == "" || strings.Contains(f.Protocol, "m3u8") || f.Ext == "mhtml" {
			continue
		}
		explicitNoV := strings.EqualFold(f.VCodec, "none")
		explicitNoA := strings.EqualFold(f.ACodec, "none")
		extLower := strings.ToLower(f.Ext)
		isAudioExt := extLower == "m4a" || extLower == "mp3" || extLower == "opus" || extLower == "ogg" || extLower == "aac" || extLower == "flac" || extLower == "wav"

		// Note: many non-YouTube yt-dlp extractors omit vcodec/acodec ("") for muxed progressive MP4s;
		// only explicit "none" indicates absence of video or audio tracks.
		hasV := !explicitNoV && (f.VCodec != "" || f.Height > 0 || (!isAudioExt && !explicitNoA))
		hasA := !explicitNoA && (f.ACodec != "" || isAudioExt || hasV)
		if !hasV && !hasA {
			continue
		}

		sz := fmtSize(f)
		ua, ref := "", ""
		if f.Headers != nil {
			ua = f.Headers["User-Agent"]
			ref = f.Headers["Referer"]
		}

		if ref == "" {
			ref = rawURL
		}
		if hasV && hasA {
			q := f.FormatNote
			if f.Height > 0 {
				q = fmt.Sprintf("%dp", f.Height)
			}
			if q == "" {
				q = strings.ToUpper(f.Ext)
			}
			vcLower := strings.ToLower(f.VCodec)
			vCodecLabel := ""
			isAV1 := strings.Contains(vcLower, "av01") || vcLower == "av1"
			if isAV1 {
				vCodecLabel = "AV1"
			} else if strings.Contains(vcLower, "vp9") || strings.Contains(vcLower, "vp09") {
				vCodecLabel = "VP9"
			} else if strings.Contains(vcLower, "avc") || strings.Contains(vcLower, "h264") {
				vCodecLabel = "H.264"
			}
			label := fmt.Sprintf("%s %s (Video + Audio)", q, strings.ToUpper(f.Ext))
			if vCodecLabel != "" {
				label = fmt.Sprintf("%s %s • %s (Video + Audio)", q, strings.ToUpper(f.Ext), vCodecLabel)
			}
			progressiveVideos = append(progressiveVideos, scoredFormat{
				height: f.Height,
				isAV1:  isAV1,
				fmt: models.MediaFormat{
					ID:            "ytdlp-" + f.FormatID,
					Label:         label,
					Quality:       q,
					Container:     f.Ext,
					VideoCodec:    vCodecLabel,
					URL:           f.URL,
					FileSize:      sz,
					HasVideo:      true,
					HasAudio:      true,
					SuggestedName: fmt.Sprintf("%s [%s].%s", safeTitle, q, f.Ext),
					Category:      "Video",
					UserAgent:     ua,
					Referer:       ref,
				},
			})
		} else if hasV && !hasA && f.Height > 0 {
			vcLower := strings.ToLower(f.VCodec)
			switch {
			case hasFFmpeg && (strings.Contains(vcLower, "vp9") || strings.Contains(vcLower, "vp09")):
				prev, ok := vp9ByHeight[f.Height]
				if !ok || isBetterYTQualityCandidate(f.FPS, prev.FPS, fmtBitrate(f), fmtBitrate(prev), sz, fmtSize(prev)) {
					vp9ByHeight[f.Height] = f
					heightSet[f.Height] = true
				}
			case extLower == "mp4" && (strings.HasPrefix(vcLower, "avc") || strings.Contains(vcLower, "h264") || vcLower == ""):
				prev, ok := h264ByHeight[f.Height]
				if !ok || isBetterYTQualityCandidate(f.FPS, prev.FPS, fmtBitrate(f), fmtBitrate(prev), sz, fmtSize(prev)) {
					h264ByHeight[f.Height] = f
					heightSet[f.Height] = true
				}
			case extLower == "mp4" && (strings.Contains(vcLower, "av01") || vcLower == "av1"):
				prev, ok := av1ByHeight[f.Height]
				if !ok || isBetterYTQualityCandidate(f.FPS, prev.FPS, fmtBitrate(f), fmtBitrate(prev), sz, fmtSize(prev)) {
					av1ByHeight[f.Height] = f
					heightSet[f.Height] = true
				}
			}
		} else if !hasV && hasA && (f.Ext == "m4a" || f.Ext == "mp3" || f.Ext == "webm") {
			q := fmt.Sprintf("%d kbps", int(f.ABR))
			audioOnlyFormats = append(audioOnlyFormats, models.MediaFormat{
				ID:            "ytdlp-audio-" + f.FormatID,
				Label:         fmt.Sprintf("Audio Only • %s (%s)", strings.ToUpper(f.Ext), q),
				Quality:       q,
				Container:     f.Ext,
				URL:           f.URL,
				FileSize:      sz,
				HasVideo:      false,
				HasAudio:      true,
				SuggestedName: fmt.Sprintf("%s.%s", safeTitle, f.Ext),
				Category:      "Music",
				UserAgent:     ua,
				Referer:       ref,
			})
		}
	}

	// Sort progressive video formats by resolution descending, preferring standard/H.264 before AV1
	sort.SliceStable(progressiveVideos, func(i, j int) bool {
		if progressiveVideos[i].height != progressiveVideos[j].height {
			return progressiveVideos[i].height > progressiveVideos[j].height
		}
		return !progressiveVideos[i].isAV1 && progressiveVideos[j].isAV1
	})

	heights := make([]int, 0, len(heightSet))
	for h := range heightSet {
		heights = append(heights, h)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(heights)))

	videoFormats := make([]models.MediaFormat, 0, len(progressiveVideos)+len(heights)*2)

	appendYtAdaptive := func(idPrefix, codecLabel string, f ytdlpFmt) {
		sz := fmtSize(f)
		var aURL string
		var aSize int64
		if bestAudio != nil {
			aURL = bestAudio.URL
			aSize = fmtSize(*bestAudio)
		}
		ua, ref := "", rawURL
		if f.Headers != nil {
			ua = f.Headers["User-Agent"]
			if r := f.Headers["Referer"]; r != "" {
				ref = r
			}
		}
		q := fmt.Sprintf("%dp", f.Height)
		if f.FPS >= 50 {
			q = fmt.Sprintf("%dp%d", f.Height, int(f.FPS+0.5))
		}
		label := fmt.Sprintf("%s MP4 • %s (Video + Audio)", q, codecLabel)
		if codecLabel == "" {
			label = fmt.Sprintf("%s MP4 (Video + Audio)", q)
		}
		if aURL == "" {
			label = fmt.Sprintf("%s MP4 • %s (Video Only)", q, codecLabel)
			if codecLabel == "" {
				label = fmt.Sprintf("%s MP4 (Video Only)", q)
			}
		}
		videoFormats = append(videoFormats, models.MediaFormat{
			ID:            idPrefix + f.FormatID,
			Label:         label,
			Quality:       q,
			Container:     "mp4",
			VideoCodec:    codecLabel,
			AudioCodec:    "AAC",
			URL:           f.URL,
			AudioURL:      aURL,
			FileSize:      sz,
			AudioSize:     aSize,
			HasVideo:      true,
			HasAudio:      aURL != "",
			NeedsMux:      aURL != "",
			SuggestedName: fmt.Sprintf("%s [%s].mp4", safeTitle, q),
			Category:      "Video",
			UserAgent:     ua,
			Referer:       ref,
		})
	}

	// Emit adaptive high-quality streams (VP9 first when FFmpeg is present, then H.264) ordered by resolution descending,
	// interleaving progressive formats at matching or lower heights AFTER adaptive HD streams so PickBestFormat chooses sharp adaptive streams.
	progIdx := 0
	for _, h := range heights {
		for progIdx < len(progressiveVideos) && progressiveVideos[progIdx].height > h {
			videoFormats = append(videoFormats, progressiveVideos[progIdx].fmt)
			progIdx++
		}
		hasVP9 := false
		hasH264 := false
		if vf, ok := vp9ByHeight[h]; ok {
			appendYtAdaptive("ytdlp-vp9-", "VP9", vf)
			hasVP9 = true
		}
		if hf, ok := h264ByHeight[h]; ok {
			appendYtAdaptive("ytdlp-mp4-", "H.264", hf)
			hasH264 = true
		}
		if !hasVP9 && !hasH264 {
			if af, ok := av1ByHeight[h]; ok {
				appendYtAdaptive("ytdlp-mp4-", "AV1", af)
			}
		}
		for progIdx < len(progressiveVideos) && progressiveVideos[progIdx].height == h {
			videoFormats = append(videoFormats, progressiveVideos[progIdx].fmt)
			progIdx++
		}
	}
	for progIdx < len(progressiveVideos) {
		videoFormats = append(videoFormats, progressiveVideos[progIdx].fmt)
		progIdx++
	}

	formats := append(videoFormats, audioOnlyFormats...)

	if len(formats) == 0 {
		return nil, fmt.Errorf("yt-dlp returned no direct formats")
	}

	return &models.MediaInfo{
		Platform:        doc.Extractor,
		Title:           doc.Title,
		Author:          doc.Uploader,
		DurationSeconds: int(doc.Duration),
		ThumbnailURL:    doc.Thumbnail,
		SourceURL:       rawURL,
		Extractor:       "yt-dlp",
		Formats:         formats,
	}, nil
}

// PickBestFormat chooses a sensible default format (HD 720p-1080p MP4 with audio preferred).
func PickBestFormat(info *models.MediaInfo) *models.MediaFormat {
	if info == nil || len(info.Formats) == 0 {
		return nil
	}
	for _, pref := range []string{"720p", "1080p", "480p", "360p"} {
		for i := range info.Formats {
			f := &info.Formats[i]
			if f.HasVideo && f.HasAudio && strings.HasPrefix(f.Quality, pref) {
				return f
			}
		}
	}
	// Handle ultrawide/cinema heights (e.g. 1012p, 676p) near 720p-1080p
	for i := range info.Formats {
		f := &info.Formats[i]
		if f.HasVideo && f.HasAudio && strings.HasSuffix(f.Quality, "p") {
			if h, err := strconv.Atoi(strings.TrimSuffix(f.Quality, "p")); err == nil && h >= 600 && h <= 1150 {
				return f
			}
		}
	}
	for i := range info.Formats {
		if info.Formats[i].HasVideo && info.Formats[i].HasAudio {
			return &info.Formats[i]
		}
	}
	return &info.Formats[0]
}

func isKnownVideoPlatform(rawURL string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return false
	}
	h := strings.ToLower(u.Hostname())
	known := []string{
		"tiktok.com", "vimeo.com", "instagram.com", "facebook.com", "fb.watch",
		"twitter.com", "x.com", "dailymotion.com", "twitch.tv", "bilibili.com",
		"soundcloud.com", "reddit.com", "v.redd.it",
	}
	for _, k := range known {
		if h == k || strings.HasSuffix(h, "."+k) {
			return true
		}
	}
	return false
}

func extractCodec(mimeType string) string {
	idx := strings.Index(mimeType, `codecs="`)
	if idx < 0 {
		return ""
	}
	rest := mimeType[idx+len(`codecs="`):]
	if end := strings.Index(rest, `"`); end >= 0 {
		return rest[:end]
	}
	return ""
}

func shortVideoCodec(mimeType string) string {
	lower := strings.ToLower(mimeType)
	switch {
	case strings.Contains(lower, "avc1"):
		return "H.264"
	case strings.Contains(lower, "av01"):
		return "AV1"
	case strings.Contains(lower, "vp9"), strings.Contains(lower, "vp09"):
		return "VP9"
	default:
		return "MP4"
	}
}

var (
	reTitleTag       = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
	reMetaProp       = regexp.MustCompile(`(?is)<meta[^>]+(?:property|name)=["']([^"']+)["'][^>]+content=["']([^"']+)["']`)
	reMetaRev        = regexp.MustCompile(`(?is)<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']([^"']+)["']`)
	reVideoSrc       = regexp.MustCompile(`(?is)<(?:video|source)[^>]+src=["']([^"']+)["']`)
	reIframeSrc      = regexp.MustCompile(`(?is)<iframe[^>]+src=["']([^"']+)["']`)
	reDirectMedia    = regexp.MustCompile(`(?i)https?:\\?/\\?/[^\s"'<>\\]+\.(?:m3u8|mp4|webm|mkv|mov|m4a|mp3)(?:\?[^\s"'<>\\]*)?`)
	reJSVideoVarURL  = regexp.MustCompile(`(?i)\b(?:var|let|const)\s+[a-zA-Z0-9_$]*(?:video|stream|media|mp4|hls|play|source)[a-zA-Z0-9_$]*\s*=\s*["']((?:https?:\\?/\\?/|/)[^\s"'<>\\]+)["']`)
	reJSPlayerSrcURL = regexp.MustCompile(`(?is)(?:\.src\s*\(\s*\{[^}]{0,300}?\bsrc|\bsources?\s*:\s*\[\s*\{[^}]{0,300}?\b(?:src|file)|\btype\s*:\s*["'](?:video|audio|application/x-mpegurl|application/vnd\.apple\.mpegurl)[^"']*["'][^}]{0,200}?\b(?:src|file))\s*:\s*["']((?:https?:\\?/\\?/|/)[^\s"'<>\\]+)["']`)
	reJSPlayerSrcVar = regexp.MustCompile(`(?is)\.src\s*\(\s*\{[^}]{0,300}?\bsrc\s*:\s*([a-zA-Z_$][a-zA-Z0-9_$]*)`)
	reJSStringAssign = regexp.MustCompile(`\b(?:var|let|const)?\s*([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=\s*["']((?:https?:\\?/\\?/|/)[^\s"'<>\\]+)["']`)
)

func (s *MediaExtractorService) probeIframeEmbeds(
	ctx context.Context,
	page string,
	baseURL *url.URL,
	cookies, userAgent, referer string,
) []string {
	var iframes []string
	seen := make(map[string]bool)
	for _, m := range reIframeSrc.FindAllStringSubmatch(page, 10) {
		resolved := resolveRelativeURL(baseURL, strings.TrimSpace(m[1]))
		if resolved == "" || seen[resolved] {
			continue
		}
		lower := strings.ToLower(resolved)
		if strings.Contains(lower, "challenges.cloudflare") ||
			strings.Contains(lower, "recaptcha") ||
			strings.Contains(lower, "doubleclick") ||
			strings.Contains(lower, "googletagmanager") ||
			strings.HasPrefix(lower, "about:") ||
			strings.HasPrefix(lower, "javascript:") {
			continue
		}
		seen[resolved] = true
		iframes = append(iframes, resolved)
		if len(iframes) >= 3 {
			break
		}
	}

	var found []string
	seenMedia := make(map[string]bool)
	for _, frameURL := range iframes {
		fCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
		req, err := http.NewRequestWithContext(fCtx, http.MethodGet, frameURL, nil)
		if err != nil {
			cancel()
			continue
		}
		if userAgent != "" {
			req.Header.Set("User-Agent", userAgent)
		}
		if cookies != "" {
			req.Header.Set("Cookie", cookies)
		}
		if referer != "" {
			req.Header.Set("Referer", referer)
		}
		resp, err := s.client.Do(req)
		if err != nil {
			cancel()
			continue
		}
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024*1024))
		_ = resp.Body.Close()
		cancel()
		for _, mediaURL := range collectHTMLMediaURLs(string(body), resp.Request.URL) {
			if !seenMedia[mediaURL] {
				seenMedia[mediaURL] = true
				found = append(found, mediaURL)
			}
		}
	}
	return found
}

func extractHTMLTitle(page string) string {
	if m := reTitleTag.FindStringSubmatch(page); len(m) > 1 {
		return strings.TrimSpace(m[1])
	}
	return ""
}

func extractMetaContent(page, key string) string {
	lowerKey := strings.ToLower(key)
	for _, m := range reMetaProp.FindAllStringSubmatch(page, -1) {
		if strings.ToLower(m[1]) == lowerKey {
			return html.UnescapeString(strings.TrimSpace(m[2]))
		}
	}
	for _, m := range reMetaRev.FindAllStringSubmatch(page, -1) {
		if strings.ToLower(m[2]) == lowerKey {
			return html.UnescapeString(strings.TrimSpace(m[1]))
		}
	}
	return ""
}

func collectHTMLMediaURLs(page string, baseURL *url.URL) []string {
	seen := make(map[string]bool)
	var out []string
	add := func(raw string) {
		cleaned := strings.ReplaceAll(html.UnescapeString(strings.TrimSpace(raw)), `\/`, `/`)
		if cleaned == "" || strings.HasPrefix(cleaned, "blob:") || strings.HasPrefix(cleaned, "data:") {
			return
		}
		resolved := resolveRelativeURL(baseURL, cleaned)
		if resolved == "" || seen[resolved] {
			return
		}
		seen[resolved] = true
		out = append(out, resolved)
	}

	for _, prop := range []string{"og:video:secure_url", "og:video:url", "og:video"} {
		if v := extractMetaContent(page, prop); v != "" {
			ext := detectMediaExt(v)
			if ext != "" {
				add(v)
			}
		}
	}

	for _, m := range reVideoSrc.FindAllStringSubmatch(page, -1) {
		add(m[1])
	}

	for _, raw := range reDirectMedia.FindAllString(page, 20) {
		add(raw)
	}

	// Detect JS-configured Video.js / JWPlayer / embed video endpoints (including extensionless redirect URLs like /video/13751)
	for _, m := range reJSPlayerSrcURL.FindAllStringSubmatch(page, 10) {
		add(m[1])
	}
	for _, m := range reJSVideoVarURL.FindAllStringSubmatch(page, 10) {
		add(m[1])
	}
	if varRefs := reJSPlayerSrcVar.FindAllStringSubmatch(page, 6); len(varRefs) > 0 {
		assigns := make(map[string]string)
		for _, am := range reJSStringAssign.FindAllStringSubmatch(page, 80) {
			if _, exists := assigns[am[1]]; !exists {
				assigns[am[1]] = am[2]
			}
		}
		for _, vr := range varRefs {
			if u, ok := assigns[vr[1]]; ok {
				add(u)
			}
		}
	}

	if len(out) > 12 {
		out = out[:12]
	}
	return out
}

func (s *MediaExtractorService) probeHTMLMediaCandidate(
	ctx context.Context,
	mediaURL, cookies, userAgent, referer string,
) (size int64, contentType, fileName, finalURL string, statusCode int) {
	doProbe := func(method string) (int64, string, string, string, int, bool) {
		pCtx, cancel := context.WithTimeout(ctx, 7*time.Second)
		defer cancel()

		req, err := http.NewRequestWithContext(pCtx, method, mediaURL, nil)
		if err != nil {
			return 0, "", "", "", 0, false
		}
		if userAgent != "" {
			req.Header.Set("User-Agent", userAgent)
		}
		if cookies != "" {
			req.Header.Set("Cookie", cookies)
		}
		if referer != "" {
			req.Header.Set("Referer", referer)
		}
		if method == http.MethodGet {
			req.Header.Set("Range", "bytes=0-15")
		}
		resp, err := s.client.Do(req)
		if err != nil {
			return 0, "", "", "", 0, false
		}
		defer resp.Body.Close()

		if resp.StatusCode >= 400 {
			return 0, "", "", "", resp.StatusCode, false
		}

		ct := resp.Header.Get("Content-Type")
		if method == http.MethodGet {
			headBuf, _ := io.ReadAll(io.LimitReader(resp.Body, 32))
			if strings.HasPrefix(strings.TrimSpace(string(headBuf)), "#EXTM3U") {
				ct = "application/vnd.apple.mpegurl"
			}
		}

		sz := resp.ContentLength
		if resp.StatusCode == http.StatusPartialContent {
			if cr := resp.Header.Get("Content-Range"); cr != "" {
				if total := parseContentRangeTotal(cr); total > 0 {
					sz = total
				}
			}
		}
		fURL := resp.Request.URL.String()
		disp := resp.Header.Get("Content-Disposition")
		fName := ""
		if disp != "" {
			fName = utils.ExtractFileName(fURL, disp)
		}
		return sz, ct, fName, fURL, resp.StatusCode, true
	}

	sz, ct, name, fURL, code, ok := doProbe(http.MethodHead)
	if !ok || sz <= 0 || !isMediaProbeResponse(ct, fURL, name) {
		gSz, gCT, gName, gFinal, gCode, gOK := doProbe(http.MethodGet)
		if gOK {
			if !ok || gSz > 0 || isMediaProbeResponse(gCT, gFinal, gName) {
				return gSz, gCT, gName, gFinal, gCode
			}
		} else if !ok && gCode > 0 {
			return 0, "", "", "", gCode
		}
	}
	return sz, ct, name, fURL, code
}

func hasDirectMediaExt(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	ext := strings.TrimPrefix(strings.ToLower(path.Ext(u.Path)), ".")
	switch ext {
	case "m3u8", "mp4", "m4v", "webm", "mkv", "mov", "m4a", "mp3", "wav", "ogg", "flac":
		return true
	default:
		return false
	}
}

func isMediaProbeResponse(contentType, finalURL, fileName string) bool {
	ct := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	if strings.HasPrefix(ct, "video/") || strings.HasPrefix(ct, "audio/") || IsHLSContentType(ct) {
		return true
	}
	if ct == "application/octet-stream" && (hasDirectMediaExt(finalURL) || hasDirectMediaExt("https://x/"+fileName)) {
		return true
	}
	return hasDirectMediaExt(finalURL)
}

func detectMediaExtFromProbe(rawURL, contentType, fileName string) string {
	if fileName != "" {
		if ext := strings.TrimPrefix(strings.ToLower(path.Ext(fileName)), "."); ext != "" {
			switch ext {
			case "m3u8", "mp4", "m4v", "webm", "mkv", "mov", "m4a", "mp3", "wav", "ogg", "flac":
				return ext
			}
		}
	}
	if hasDirectMediaExt(rawURL) {
		return detectMediaExt(rawURL)
	}
	ct := strings.ToLower(contentType)
	switch {
	case strings.Contains(ct, "mpegurl"):
		return "m3u8"
	case strings.Contains(ct, "webm"):
		return "webm"
	case strings.Contains(ct, "mpeg"), strings.Contains(ct, "mp3"):
		return "mp3"
	case strings.Contains(ct, "audio/mp4"), strings.Contains(ct, "m4a"):
		return "m4a"
	case strings.Contains(ct, "ogg"):
		return "ogg"
	default:
		return "mp4"
	}
}

func resolveRelativeURL(base *url.URL, ref string) string {
	if ref == "" {
		return ""
	}
	u, err := url.Parse(ref)
	if err != nil {
		return ""
	}
	if base != nil {
		return base.ResolveReference(u).String()
	}
	return u.String()
}

func detectMediaExt(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return "mp4"
	}
	ext := strings.TrimPrefix(strings.ToLower(path.Ext(u.Path)), ".")
	switch ext {
	case "m3u8", "mp4", "webm", "mkv", "mov", "m4a", "mp3", "wav", "ogg", "flac":
		return ext
	default:
		return "mp4"
	}
}

func writeNetscapeCookiesFile(rawURL, rawCookies string) (string, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return "", err
	}
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	if host == "" {
		return "", nil
	}

	var domains []string
	if host == "youtu.be" || host == "youtube.com" || strings.HasSuffix(host, ".youtube.com") || strings.HasSuffix(host, ".googlevideo.com") {
		domains = []string{".youtube.com", ".google.com"}
	} else {
		base := strings.TrimPrefix(strings.TrimPrefix(host, "www."), "m.")
		if !strings.HasPrefix(base, ".") {
			base = "." + base
		}
		domains = []string{base}
	}

	type cookieKV struct{ name, val string }
	var parsed []cookieKV
	seen := make(map[string]bool)
	for _, part := range strings.Split(rawCookies, ";") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		name, val, ok := strings.Cut(part, "=")
		if !ok {
			continue
		}
		name = strings.TrimSpace(name)
		val = strings.TrimSpace(val)
		if name == "" || strings.ContainsAny(name, "\r\n\t") || strings.ContainsAny(val, "\r\n\t") {
			continue
		}
		switch strings.ToLower(name) {
		case "path", "domain", "expires", "max-age", "samesite", "secure", "httponly":
			continue
		}
		if seen[name] {
			continue
		}
		seen[name] = true
		parsed = append(parsed, cookieKV{name: name, val: val})
	}
	if len(parsed) == 0 {
		return "", nil
	}

	var buf strings.Builder
	buf.WriteString("# Netscape HTTP Cookie File\n")
	for _, dom := range domains {
		for _, c := range parsed {
			buf.WriteString(dom)
			buf.WriteString("\tTRUE\t/\tTRUE\t0\t")
			buf.WriteString(c.name)
			buf.WriteByte('\t')
			buf.WriteString(c.val)
			buf.WriteByte('\n')
		}
	}

	f, err := os.CreateTemp("", "ngunx-cookies-*.txt")
	if err != nil {
		return "", err
	}
	path := f.Name()
	if _, err := f.WriteString(buf.String()); err != nil {
		_ = f.Close()
		_ = os.Remove(path)
		return "", err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(path)
		return "", err
	}
	return path, nil
}

func conciseYtDlpError(stderrText string) string {
	lines := strings.Split(stderrText, "\n")
	var lastNonEmpty, lastError string
	for _, line := range lines {
		t := strings.TrimSpace(line)
		if t == "" {
			continue
		}
		lastNonEmpty = t
		if strings.HasPrefix(t, "ERROR:") {
			lastError = strings.TrimSpace(strings.TrimPrefix(t, "ERROR:"))
		}
	}
	msg := lastError
	if msg == "" {
		msg = lastNonEmpty
	}
	if len(msg) > 220 {
		msg = msg[:217] + "..."
	}
	return msg
}

// probePreferredIPFlag performs a fast (~1.5s max) parallel TCP dial race on IPv4 vs IPv6
// so yt-dlp immediately uses whichever address family is routable on the user's current network.
func probePreferredIPFlag(ctx context.Context, rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}
	host := strings.TrimSpace(u.Hostname())
	if host == "" || net.ParseIP(host) != nil {
		return ""
	}
	port := u.Port()
	if port == "" {
		if strings.EqualFold(u.Scheme, "http") {
			port = "80"
		} else {
			port = "443"
		}
	}
	addr := net.JoinHostPort(host, port)

	raceCtx, cancel := context.WithTimeout(ctx, 3000*time.Millisecond)
	defer cancel()

	type dialRes struct {
		family string
		ok     bool
	}
	ch := make(chan dialRes, 2)
	for _, fam := range []string{"tcp4", "tcp6"} {
		go func(network string) {
			d := net.Dialer{Timeout: 2800 * time.Millisecond}
			conn, dErr := d.DialContext(raceCtx, network, addr)
			if dErr == nil && conn != nil {
				_ = conn.Close()
				ch <- dialRes{family: network, ok: true}
				return
			}
			ch <- dialRes{family: network, ok: false}
		}(fam)
	}

	var ok4, ok6 bool
	var firstWin string
	for i := 0; i < 2; i++ {
		select {
		case r := <-ch:
			if r.ok {
				if r.family == "tcp4" {
					ok4 = true
				} else {
					ok6 = true
				}
				if firstWin == "" {
					firstWin = r.family
				}
			}
		case <-raceCtx.Done():
		}
	}
	if ok6 && !ok4 {
		return "-6"
	}
	if ok4 && !ok6 {
		return "-4"
	}
	return ""
}
