package services

import (
	"bufio"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"ngun-x/app/models"
	"ngun-x/utils"
)

// IsHLSURL reports whether rawURL points to an HLS (.m3u8) playlist.
func IsHLSURL(rawURL string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return strings.Contains(strings.ToLower(rawURL), ".m3u8")
	}
	if strings.HasSuffix(strings.ToLower(u.Path), ".m3u8") {
		return true
	}
	return strings.Contains(strings.ToLower(rawURL), ".m3u8")
}

// IsHLSContentType reports whether Content-Type indicates an HLS playlist.
func IsHLSContentType(ct string) bool {
	lower := strings.ToLower(strings.Split(ct, ";")[0])
	lower = strings.TrimSpace(lower)
	return lower == "application/vnd.apple.mpegurl" ||
		lower == "application/x-mpegurl" ||
		lower == "audio/mpegurl" ||
		lower == "application/mpegurl"
}

type hlsVariant struct {
	URL        string
	Bandwidth  int64
	Width      int
	Height     int
	Quality    string
	Codecs     string
}

type hlsSegment struct {
	Index    int
	Sequence uint64
	URL      string
	Duration float64
	KeyURL   string
	IVHex    string
}

type hlsPlaylist struct {
	IsMaster      bool
	Variants      []hlsVariant
	InitURL       string
	MediaSequence uint64
	DurationSec   float64
	Segments      []hlsSegment
}

var reHlsAttr = regexp.MustCompile(`([A-Z0-9-]+)=("([^"]*)"|[^,]*)`)

func parseHLSAttributes(raw string) map[string]string {
	attrs := make(map[string]string)
	for _, m := range reHlsAttr.FindAllStringSubmatch(raw, -1) {
		key := strings.ToUpper(strings.TrimSpace(m[1]))
		val := m[2]
		if len(m) > 3 && strings.HasPrefix(val, `"`) && strings.HasSuffix(val, `"`) {
			val = m[3]
		}
		attrs[key] = strings.TrimSpace(val)
	}
	return attrs
}

// ParseM3U8 parses either an HLS master playlist or media playlist relative to baseURLStr.
func ParseM3U8(baseURLStr, content string) (*hlsPlaylist, error) {
	baseURL, err := url.Parse(baseURLStr)
	if err != nil {
		return nil, fmt.Errorf("invalid playlist URL: %w", err)
	}

	resolve := func(ref string) string {
		ref = strings.TrimSpace(ref)
		if ref == "" {
			return ""
		}
		u, err := url.Parse(ref)
		if err != nil {
			return ref
		}
		resolved := baseURL.ResolveReference(u)
		// Inherit auth query string (e.g. ?t=...) from parent playlist onto same-host child URIs that omit query params
		if resolved.RawQuery == "" && baseURL.RawQuery != "" && strings.EqualFold(resolved.Host, baseURL.Host) {
			resolved.RawQuery = baseURL.RawQuery
		}
		return resolved.String()
	}

	pl := &hlsPlaylist{}
	scanner := bufio.NewScanner(strings.NewReader(content))
	// Allow long attribute lines
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)

	var pendingStreamInf map[string]string
	var pendingDuration float64
	var curKeyURL string
	var curIVHex string
	seq := uint64(0)
	segIdx := 0

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}

		if strings.HasPrefix(line, "#") {
			switch {
			case strings.HasPrefix(line, "#EXT-X-STREAM-INF:"):
				pl.IsMaster = true
				pendingStreamInf = parseHLSAttributes(strings.TrimPrefix(line, "#EXT-X-STREAM-INF:"))

			case strings.HasPrefix(line, "#EXT-X-MEDIA-SEQUENCE:"):
				val := strings.TrimSpace(strings.TrimPrefix(line, "#EXT-X-MEDIA-SEQUENCE:"))
				if n, err := strconv.ParseUint(val, 10, 64); err == nil {
					pl.MediaSequence = n
					seq = n
				}

			case strings.HasPrefix(line, "#EXT-X-MAP:"):
				attrs := parseHLSAttributes(strings.TrimPrefix(line, "#EXT-X-MAP:"))
				if uri := attrs["URI"]; uri != "" && pl.InitURL == "" {
					pl.InitURL = resolve(uri)
				}

			case strings.HasPrefix(line, "#EXT-X-KEY:"):
				attrs := parseHLSAttributes(strings.TrimPrefix(line, "#EXT-X-KEY:"))
				method := strings.ToUpper(attrs["METHOD"])
				if method == "NONE" || method == "" {
					curKeyURL = ""
					curIVHex = ""
				} else if method == "AES-128" && attrs["URI"] != "" {
					curKeyURL = resolve(attrs["URI"])
					curIVHex = attrs["IV"]
				}

			case strings.HasPrefix(line, "#EXTINF:"):
				rest := strings.TrimPrefix(line, "#EXTINF:")
				if comma := strings.IndexByte(rest, ','); comma >= 0 {
					rest = rest[:comma]
				}
				if d, err := strconv.ParseFloat(strings.TrimSpace(rest), 64); err == nil && d > 0 {
					pendingDuration = d
				}
			}
			continue
		}

		// Non-comment URI line
		resolved := resolve(line)
		if pendingStreamInf != nil {
			bw, _ := strconv.ParseInt(pendingStreamInf["BANDWIDTH"], 10, 64)
			w, h := 0, 0
			if resStr := pendingStreamInf["RESOLUTION"]; resStr != "" {
				parts := strings.Split(strings.ToLower(resStr), "x")
				if len(parts) == 2 {
					w, _ = strconv.Atoi(strings.TrimSpace(parts[0]))
					h, _ = strconv.Atoi(strings.TrimSpace(parts[1]))
				}
			}
			q := pendingStreamInf["NAME"]
			if h > 0 {
				q = fmt.Sprintf("%dp", h)
			} else if q == "" && bw > 0 {
				q = fmt.Sprintf("%dk", bw/1000)
			} else if q == "" {
				q = "HLS"
			}
			pl.Variants = append(pl.Variants, hlsVariant{
				URL:       resolved,
				Bandwidth: bw,
				Width:     w,
				Height:    h,
				Quality:   q,
				Codecs:    pendingStreamInf["CODECS"],
			})
			pendingStreamInf = nil
			continue
		}

		pl.DurationSec += pendingDuration
		pl.Segments = append(pl.Segments, hlsSegment{
			Index:    segIdx,
			Sequence: seq,
			URL:      resolved,
			Duration: pendingDuration,
			KeyURL:   curKeyURL,
			IVHex:    curIVHex,
		})
		segIdx++
		seq++
		pendingDuration = 0
	}

	if len(pl.Variants) > 0 {
		sort.SliceStable(pl.Variants, func(i, j int) bool {
			if pl.Variants[i].Height != pl.Variants[j].Height {
				return pl.Variants[i].Height > pl.Variants[j].Height
			}
			return pl.Variants[i].Bandwidth > pl.Variants[j].Bandwidth
		})
	}

	return pl, nil
}

// ProbeHLS inspects an HLS .m3u8 URL and returns selectable resolution formats.
func (s *MediaExtractorService) ProbeHLS(
	ctx context.Context,
	rawURL, titleHint string,
	headers map[string]string,
	cookies, userAgent, referer string,
) (*models.ProbeResult, error) {
	body, finalURL, err := fetchHLSText(ctx, s.client, rawURL, headers, cookies, userAgent, referer)
	if err != nil {
		return nil, err
	}
	pl, err := ParseM3U8(finalURL, body)
	if err != nil {
		return nil, err
	}

	title := strings.TrimSpace(titleHint)
	if title == "" {
		if u, err := url.Parse(finalURL); err == nil {
			title = u.Hostname() + " Video"
		} else {
			title = "HLS Video"
		}
	}
	safeTitle := utils.SanitizeFileName(title)
	if safeTitle == "" {
		safeTitle = "hls_video"
	}

	var formats []models.MediaFormat
	if pl.IsMaster && len(pl.Variants) > 0 {
		seenURL := make(map[string]bool)
		for i, v := range pl.Variants {
			if seenURL[v.URL] {
				continue
			}
			seenURL[v.URL] = true
			formats = append(formats, models.MediaFormat{
				ID:            fmt.Sprintf("hls-%d-%s", i+1, v.Quality),
				Label:         fmt.Sprintf("%s MP4 (HLS Stream)", v.Quality),
				Quality:       v.Quality,
				Container:     "mp4",
				VideoCodec:    v.Codecs,
				URL:           v.URL,
				FileSize:      0,
				HasVideo:      true,
				HasAudio:      true,
				SuggestedName: fmt.Sprintf("%s [%s].mp4", safeTitle, v.Quality),
				Category:      "Video",
				UserAgent:     userAgent,
				Referer:       referer,
			})
		}
	} else if len(pl.Segments) > 0 {
		formats = append(formats, models.MediaFormat{
			ID:            "hls-1",
			Label:         fmt.Sprintf("HLS Stream (%d segments • %ds)", len(pl.Segments), int(pl.DurationSec)),
			Quality:       "HLS",
			Container:     "mp4",
			URL:           finalURL,
			FileSize:      0,
			HasVideo:      true,
			HasAudio:      true,
			SuggestedName: fmt.Sprintf("%s.mp4", safeTitle),
			Category:      "Video",
			UserAgent:     userAgent,
			Referer:       referer,
		})
	} else {
		return nil, fmt.Errorf("empty HLS playlist (no streams or segments)")
	}

	best := &formats[0]
	return &models.ProbeResult{
		URL:           rawURL,
		FinalURL:      best.URL,
		FileName:      best.SuggestedName,
		FileSize:      0,
		ContentType:   "video/mp4",
		ResumeCapable: true,
		Category:      "Video",
		StatusCode:    http.StatusOK,
		IsMediaPage:   true,
		Media: &models.MediaInfo{
			Platform:        "HLS Stream",
			Title:           title,
			DurationSeconds: int(pl.DurationSec),
			SourceURL:       rawURL,
			Extractor:       "hls-m3u8",
			Formats:         formats,
		},
	}, nil
}

func fetchHLSText(
	ctx context.Context,
	client *http.Client,
	rawURL string,
	headers map[string]string,
	cookies, userAgent, referer string,
) (string, string, error) {
	data, finalURL, err := fetchHLSBytes(ctx, client, rawURL, headers, cookies, userAgent, referer, 4*1024*1024)
	if err != nil {
		return "", "", err
	}
	return string(data), finalURL, nil
}

type hlsHTTPError struct {
	StatusCode int
	BodyHint   string
}

func (e *hlsHTTPError) Error() string {
	if e.BodyHint != "" {
		return fmt.Sprintf("HLS HTTP %d (%s)", e.StatusCode, e.BodyHint)
	}
	return fmt.Sprintf("HLS HTTP %d", e.StatusCode)
}

func appendQueryToURL(rawURL, rawQuery string) string {
	if rawQuery == "" {
		return rawURL
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return rawURL
	}
	if u.RawQuery == "" {
		u.RawQuery = rawQuery
	} else {
		u.RawQuery = u.RawQuery + "&" + rawQuery
	}
	return u.String()
}

func fetchHLSBytes(
	ctx context.Context,
	client *http.Client,
	rawURL string,
	headers map[string]string,
	cookies, userAgent, referer string,
	limitBytes int64,
	parentQuery ...string,
) ([]byte, string, error) {
	pQuery := ""
	if len(parentQuery) > 0 {
		pQuery = parentQuery[0]
	}

	doReq := func(target string, includeOrigin bool, includeCookies bool, customReferer string) ([]byte, string, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
		if err != nil {
			return nil, "", err
		}
		ck := ""
		if includeCookies {
			ck = cookies
		}
		applyRequestHeaders(req, headers, ck, userAgent, customReferer)
		if req.Header.Get("Accept") == "" {
			req.Header.Set("Accept", "*/*")
		}
		if includeOrigin && customReferer != "" && req.Header.Get("Origin") == "" {
			if u, err := url.Parse(customReferer); err == nil && u.Scheme != "" && u.Host != "" {
				req.Header.Set("Origin", u.Scheme+"://"+u.Host)
			}
		}
		if !includeOrigin {
			req.Header.Del("Origin")
		}

		resp, err := client.Do(req)
		if err != nil {
			return nil, "", err
		}
		defer resp.Body.Close()

		if resp.StatusCode >= 400 {
			errSnippet, _ := io.ReadAll(io.LimitReader(resp.Body, 256))
			hint := strings.TrimSpace(strings.ReplaceAll(string(errSnippet), "\n", " "))
			return nil, "", &hlsHTTPError{StatusCode: resp.StatusCode, BodyHint: hint}
		}

		var r io.Reader = resp.Body
		if limitBytes > 0 {
			r = io.LimitReader(resp.Body, limitBytes)
		}
		data, err := io.ReadAll(r)
		if err != nil {
			return nil, "", err
		}
		return data, resp.Request.URL.String(), nil
	}

	data, finalURL, err := doReq(rawURL, true, true, referer)
	if err == nil {
		return data, finalURL, nil
	}

	var httpErr *hlsHTTPError
	if errorsAsHLSHTTP(err, &httpErr) && (httpErr.StatusCode == http.StatusUnauthorized || httpErr.StatusCode == http.StatusForbidden) {
		// 1. If target URL lacked the parent playlist's auth query (?t=...), try appending it (including cross-host CDN segments)
		if pQuery != "" {
			if uParsed, pErr := url.Parse(rawURL); pErr == nil && uParsed.RawQuery == "" {
				withQ := appendQueryToURL(rawURL, pQuery)
				if d, u, e2 := doReq(withQ, true, true, referer); e2 == nil {
					return d, u, nil
				}
				if d, u, e2 := doReq(withQ, false, false, referer); e2 == nil {
					return d, u, nil
				}
			}
		}
		// 2. Retry without Origin / foreign Cookies
		if d, u, e2 := doReq(rawURL, false, true, referer); e2 == nil {
			return d, u, nil
		}
		if d, u, e2 := doReq(rawURL, true, false, referer); e2 == nil {
			return d, u, nil
		}
		// 3. Retry with bare URL (without inherited query) in case segment endpoint rejects unknown query
		if uParsed, pErr := url.Parse(rawURL); pErr == nil && uParsed.RawQuery != "" {
			uParsed.RawQuery = ""
			if d, u, e2 := doReq(uParsed.String(), true, true, referer); e2 == nil {
				return d, u, nil
			}
		}
		log.Printf("[NGUN-X HLS] Auth failed: url=%s referer=%s hasCookies=%v err=%v", rawURL, referer, cookies != "", err)
	}
	return nil, "", err
}

func errorsAsHLSHTTP(err error, target **hlsHTTPError) bool {
	if he, ok := err.(*hlsHTTPError); ok {
		*target = he
		return true
	}
	return false
}

// stripDisguisedImageHeader removes fake PNG/GIF/JPEG header bytes prepended by some streaming CDNs
// before MPEG-TS sync packets (0x47 every 188 bytes), leaving normal TS / fMP4 segments untouched.
func stripDisguisedImageHeader(raw []byte) []byte {
	if len(raw) < 400 {
		return raw
	}
	// Already valid MPEG-TS or ISO BMFF (fMP4)
	if raw[0] == 0x47 {
		return raw
	}
	isFakeImg := (raw[0] == 0x89 && raw[1] == 'P' && raw[2] == 'N' && raw[3] == 'G') ||
		(raw[0] == 'G' && raw[1] == 'I' && raw[2] == 'F' && raw[3] == '8') ||
		(raw[0] == 0xFF && raw[1] == 0xD8 && raw[2] == 0xFF) ||
		(raw[0] == 'B' && raw[1] == 'M')
	if !isFakeImg {
		return raw
	}
	limit := len(raw) - 377
	if limit > 4096 {
		limit = 4096
	}
	for i := 1; i < limit; i++ {
		if raw[i] == 0x47 && raw[i+188] == 0x47 && raw[i+376] == 0x47 {
			return raw[i:]
		}
	}
	return raw
}

func decryptHLSBytes(data, key []byte, seg hlsSegment) ([]byte, error) {
	if len(key) != 16 {
		return data, nil
	}
	if len(data)%aes.BlockSize != 0 || len(data) == 0 {
		return data, nil
	}

	var iv [16]byte
	if seg.IVHex != "" {
		cleanHex := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(seg.IVHex)), "0x")
		if len(cleanHex)%2 == 1 {
			cleanHex = "0" + cleanHex
		}
		if decoded, err := hex.DecodeString(cleanHex); err == nil && len(decoded) <= 16 {
			copy(iv[16-len(decoded):], decoded)
		}
	} else {
		binary.BigEndian.PutUint64(iv[8:], seg.Sequence)
	}

	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	out := make([]byte, len(data))
	copy(out, data)
	cipher.NewCBCDecrypter(block, iv[:]).CryptBlocks(out, out)

	// Strip PKCS#7 padding if valid
	pad := int(out[len(out)-1])
	if pad > 0 && pad <= aes.BlockSize && pad <= len(out) {
		validPad := true
		for i := len(out) - pad; i < len(out); i++ {
			if int(out[i]) != pad {
				validPad = false
				break
			}
		}
		if validPad {
			out = out[:len(out)-pad]
		}
	}
	return out, nil
}

// runHLSDownload executes a multi-threaded HLS (.m3u8) segment download + optional AES-128
// decryption + FFmpeg/MP4 assembly, keeping NGUN-X Progress UI, Speed Limiter, and Cancel live.
func (e *DownloadEngineService) runHLSDownload(ctx context.Context, task *activeTask, playlistURL string) {
	dl := task.download

	dl.Status = models.StatusConnecting
	dl.StatusText = "Fetching HLS playlist..."
	_ = e.downloadRepo.Update(dl)
	e.events.Emit("download:updated", dl)

	var body string
	resolvedPlURL := playlistURL

	e.hlsManifestMu.RLock()
	preCaptured := e.hlsManifests[dl.ID]
	e.hlsManifestMu.RUnlock()

	if strings.HasPrefix(strings.TrimSpace(preCaptured), "#EXTM3U") {
		body = preCaptured
	} else {
		plCtx, cancelPl := context.WithTimeout(ctx, 25*time.Second)
		var err error
		body, resolvedPlURL, err = fetchHLSText(plCtx, e.probeClient, playlistURL, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer)
		cancelPl()
		if err != nil {
			if ctx.Err() != nil {
				e.markHLSPaused(dl)
				return
			}
			e.failTask(dl, fmt.Errorf("fetch HLS playlist: %w", err))
			return
		}
	}

	pl, err := ParseM3U8(resolvedPlURL, body)
	if err != nil {
		e.failTask(dl, err)
		return
	}

	// If caller passed a master playlist directly, pick highest resolution variant
	if pl.IsMaster && len(pl.Variants) > 0 {
		bestVarURL := pl.Variants[0].URL
		vCtx, cancelV := context.WithTimeout(ctx, 25*time.Second)
		vBody, vResolved, vErr := fetchHLSText(vCtx, e.probeClient, bestVarURL, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer)
		cancelV()
		if vErr != nil {
			if ctx.Err() != nil {
				e.markHLSPaused(dl)
				return
			}
			e.failTask(dl, fmt.Errorf("fetch HLS variant playlist: %w", vErr))
			return
		}
		pl, err = ParseM3U8(vResolved, vBody)
		if err != nil {
			e.failTask(dl, err)
			return
		}
	}

	if len(pl.Segments) == 0 {
		e.failTask(dl, fmt.Errorf("HLS playlist contains no video segments"))
		return
	}

	parentQuery := ""
	if uPl, pErr := url.Parse(resolvedPlURL); pErr == nil {
		parentQuery = uPl.RawQuery
	}
	log.Printf("[NGUN-X HLS] Starting download: playlist=%s segments=%d sampleSeg=%s referer=%s",
		resolvedPlURL, len(pl.Segments), pl.Segments[0].URL, dl.Referer)

	partsDir := dl.SavePath + ".hls_parts"
	if err := os.MkdirAll(partsDir, 0o755); err != nil {
		e.failTask(dl, fmt.Errorf("create HLS temp dir: %w", err))
		return
	}
	segPathFor := func(index int) string {
		return filepath.Join(partsDir, fmt.Sprintf("seg_%06d.part", index))
	}

	var initBytes []byte
	if pl.InitURL != "" {
		iCtx, cancelI := context.WithTimeout(ctx, 20*time.Second)
		b, _, iErr := fetchHLSBytes(iCtx, e.httpClient, pl.InitURL, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer, 0)
		cancelI()
		if iErr == nil {
			initBytes = b
		}
	}

	numWorkers := dl.Connections
	if numWorkers < 1 {
		numWorkers = 4
	}
	if numWorkers > len(pl.Segments) {
		numWorkers = len(pl.Segments)
	}

	totalSegs := len(pl.Segments)
	// Keep the parts directory across pauses so Resume can continue from downloaded segments.
	// Segments are assigned round-robin to workers; any segment whose .part file already exists
	// (committed atomically via rename) is skipped on resume.
	workerAssigned := make([][]hlsSegment, numWorkers)
	workerRemaining := make([][]hlsSegment, numWorkers)
	workerBaseBytes := make([]int64, numWorkers)
	workerBaseDone := make([]int64, numWorkers)
	for i := 0; i < totalSegs; i++ {
		w := i % numWorkers
		workerAssigned[w] = append(workerAssigned[w], pl.Segments[i])
	}

	var existingDone int64
	var existingBytes int64
	for w := 0; w < numWorkers; w++ {
		for _, seg := range workerAssigned[w] {
			if info, statErr := os.Stat(segPathFor(seg.Index)); statErr == nil && !info.IsDir() && info.Size() > 0 {
				existingDone++
				existingBytes += info.Size()
				workerBaseDone[w]++
				workerBaseBytes[w] += info.Size()
				continue
			}
			workerRemaining[w] = append(workerRemaining[w], seg)
		}
	}

	modelChunks := make([]models.Chunk, numWorkers)
	for w := 0; w < numWorkers; w++ {
		modelChunks[w] = models.Chunk{
			DownloadID: dl.ID,
			Index:      w + 1,
			StartByte:  0,
			EndByte:    int64(len(workerAssigned[w])),
			Downloaded: workerBaseBytes[w],
			Status:     models.ChunkPending,
			Info:       fmt.Sprintf("Queued (%d segments)", len(workerAssigned[w])),
		}
	}
	_ = e.chunkRepo.ReplaceForDownload(dl.ID, modelChunks)

	liveChunks := make([]*LiveChunk, numWorkers)
	for w := 0; w < numWorkers; w++ {
		liveChunks[w] = NewLiveChunk(modelChunks[w])
	}
	task.mu.Lock()
	task.chunks = liveChunks
	task.mu.Unlock()

	dl.Status = models.StatusDownloading
	dl.StatusText = fmt.Sprintf("Downloading %d HLS segments...", totalSegs)
	dl.ResumeCapable = true
	dl.Downloaded = existingBytes
	if dl.TotalSize < existingBytes {
		dl.TotalSize = existingBytes
	}
	_ = e.downloadRepo.Update(dl)

	var doneSegs atomic.Int64
	doneSegs.Store(existingDone)
	var totalBytes atomic.Int64
	totalBytes.Store(existingBytes)
	var keyMu sync.Mutex
	keyCache := make(map[string][]byte)

	fetchKey := func(keyURL string) ([]byte, error) {
		if keyURL == "" {
			return nil, nil
		}
		keyMu.Lock()
		if k, ok := keyCache[keyURL]; ok {
			keyMu.Unlock()
			return k, nil
		}
		keyMu.Unlock()

		kCtx, cancelK := context.WithTimeout(ctx, 15*time.Second)
		kBytes, _, err := fetchHLSBytes(kCtx, e.httpClient, keyURL, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer, 1024, parentQuery)
		cancelK()
		if err != nil {
			return nil, err
		}
		keyMu.Lock()
		keyCache[keyURL] = kBytes
		keyMu.Unlock()
		return kBytes, nil
	}

	// Real-time progress ticker adapted for multi-segment HLS streaming
	stopTicker := make(chan struct{})
	tickerDone := make(chan struct{})
	go func() {
		defer close(tickerDone)
		uiTicker := time.NewTicker(300 * time.Millisecond)
		defer uiTicker.Stop()

		lastTick := time.Now()
		lastB := totalBytes.Load()
		var smoothSpeed float64

		for {
			select {
			case <-stopTicker:
				return
			case now := <-uiTicker.C:
				curBytes := totalBytes.Load()
				curSegs := doneSegs.Load()

				elapsed := now.Sub(lastTick).Seconds()
				if elapsed > 0 {
					delta := curBytes - lastB
					if delta < 0 {
						delta = 0
					}
					instant := float64(delta) / elapsed
					if smoothSpeed == 0 {
						smoothSpeed = instant
					} else {
						smoothSpeed = smoothSpeed*0.65 + instant*0.35
					}
					lastB = curBytes
					lastTick = now
				}
				speedBPS := int64(smoothSpeed)

				estTotal := curBytes
				if curSegs > 0 && curBytes > 0 {
					estTotal = (curBytes * int64(totalSegs)) / curSegs
					if estTotal < curBytes {
						estTotal = curBytes
					}
				}
				eta := utils.CalculateETA(estTotal, curBytes, speedBPS)

				snaps, _ := snapshotChunks(liveChunks)
				task.mu.Lock()
				task.speedBPS = speedBPS
				task.etaSec = eta
				dl.Downloaded = curBytes
				dl.TotalSize = estTotal
				dl.TransferRate = speedBPS
				dl.TimeLeftSec = eta
				dl.StatusText = fmt.Sprintf("Downloading HLS (%d/%d segments)...", curSegs, totalSegs)
				dl.Progress = dl.ComputeProgress()
				dlCopy := *dl
				task.mu.Unlock()

				e.emitProgressSnapshot(&dlCopy, snaps)
			}
		}
	}()

	errCh := make(chan error, numWorkers)
	var wg sync.WaitGroup
	workerCtx, cancelWorkers := context.WithCancel(ctx)
	defer cancelWorkers()

	for w := 0; w < numWorkers; w++ {
		wg.Add(1)
		go func(workerIdx int, segs []hlsSegment, totalAssigned int, lc *LiveChunk) {
			defer wg.Done()
			if len(segs) == 0 {
				lc.CompleteHLS()
				return
			}
			lc.SetState(models.ChunkDownloading, "Downloading HLS segments...")

			for i, seg := range segs {
				if workerCtx.Err() != nil {
					lc.SetState(models.ChunkPaused, "Paused")
					return
				}

				var segErr error
				for attempt := 0; attempt < 4; attempt++ {
					if workerCtx.Err() != nil {
						lc.SetState(models.ChunkPaused, "Paused")
						return
					}

					var keyBytes []byte
					if seg.KeyURL != "" {
						keyBytes, segErr = fetchKey(seg.KeyURL)
						if segErr != nil {
							time.Sleep(time.Duration(attempt+1) * 500 * time.Millisecond)
							continue
						}
					}

					sCtx, cancelS := context.WithTimeout(workerCtx, 35*time.Second)
					raw, _, fErr := fetchHLSBytes(sCtx, e.httpClient, seg.URL, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer, 0, parentQuery)
					cancelS()
					if fErr != nil {
						segErr = fErr
						time.Sleep(time.Duration(attempt+1) * 500 * time.Millisecond)
						continue
					}

					if err := e.speedLimiter.Wait(workerCtx, dl.ID, len(raw)); err != nil {
						lc.SetState(models.ChunkPaused, "Paused")
						return
					}

					if len(keyBytes) == 16 {
						dec, dErr := decryptHLSBytes(raw, keyBytes, seg)
						if dErr != nil {
							segErr = dErr
							break
						}
						raw = dec
					}
					raw = stripDisguisedImageHeader(raw)

					segPath := segPathFor(seg.Index)
					tmpPath := segPath + ".tmp"
					if wErr := os.WriteFile(tmpPath, raw, 0o644); wErr != nil {
						segErr = wErr
						break
					}
					if rErr := os.Rename(tmpPath, segPath); rErr != nil {
						_ = os.Remove(tmpPath)
						segErr = rErr
						break
					}

					doneSegs.Add(1)
					totalBytes.Add(int64(len(raw)))
					curChunkDL := lc.Downloaded() + int64(len(raw))
					doneInWorker := workerBaseDone[workerIdx] + int64(i+1)
					var estChunkTotal int64
					if totalAssigned > 0 && doneInWorker > 0 {
						avgPerSeg := curChunkDL / doneInWorker
						if avgPerSeg > 0 {
							estChunkTotal = avgPerSeg * int64(totalAssigned)
						}
					}
					lc.AddHLSProgress(int64(len(raw)), estChunkTotal, fmt.Sprintf("Segment %d/%d", workerBaseDone[workerIdx]+int64(i+1), totalAssigned))
					segErr = nil
					break
				}

				if segErr != nil {
					lc.SetState(models.ChunkError, segErr.Error())
					errCh <- fmt.Errorf("segment %d: %w", seg.Index, segErr)
					cancelWorkers()
					return
				}
			}

			lc.CompleteHLS()
		}(w, workerRemaining[w], len(workerAssigned[w]), liveChunks[w])
	}

	wg.Wait()
	close(stopTicker)
	<-tickerDone

	var workerErr error
	select {
	case workerErr = <-errCh:
	default:
	}

	snaps, finalDownloaded := snapshotChunks(liveChunks)
	dl.Downloaded = finalDownloaded

	if ctx.Err() != nil {
		if dl.TotalSize < finalDownloaded {
			dl.TotalSize = finalDownloaded
		}
		dl.Downloaded = finalDownloaded
		_ = e.chunkRepo.BatchUpdateProgress(dl.ID, snaps)
		e.markHLSPaused(dl)
		e.emitProgressSnapshot(dl, snaps)
		return
	}
	if workerErr != nil {
		_ = e.chunkRepo.BatchUpdateProgress(dl.ID, snaps)
		e.failTask(dl, workerErr)
		return
	}

	// Concatenate segments in order and remux to clean MP4
	dl.Status = models.StatusAssembling
	dl.StatusText = "Assembling MP4 from HLS segments..."
	dl.TotalSize = finalDownloaded
	dl.Progress = 99.5
	e.emitProgressSnapshot(dl, snaps)

	rawCombined := filepath.Join(partsDir, "combined.ts")
	outF, err := os.Create(rawCombined)
	if err != nil {
		e.failTask(dl, fmt.Errorf("create combined HLS file: %w", err))
		return
	}
	if len(initBytes) > 0 {
		if _, err := outF.Write(initBytes); err != nil {
			_ = outF.Close()
			e.failTask(dl, err)
			return
		}
	}
	for i := 0; i < totalSegs; i++ {
		segPath := filepath.Join(partsDir, fmt.Sprintf("seg_%06d.part", i))
		b, rErr := os.ReadFile(segPath)
		if rErr != nil {
			_ = outF.Close()
			e.failTask(dl, fmt.Errorf("read segment %d: %w", i, rErr))
			return
		}
		if _, wErr := outF.Write(b); wErr != nil {
			_ = outF.Close()
			e.failTask(dl, wErr)
			return
		}
	}
	_ = outF.Close()

	// If master playlist specified a separate HLS audio track (#EXT-X-MEDIA:TYPE=AUDIO), download & mux it too
	var audioCombined string
	if dl.AudioURL != "" {
		dl.StatusText = "Downloading HLS audio track..."
		e.emitProgressSnapshot(dl, snaps)
		if aPath, aErr := e.downloadHLSAudioTrack(ctx, dl, partsDir, fetchKey); aErr == nil && aPath != "" {
			audioCombined = aPath
		}
	}

	// Remux cleanly to faststart MP4 via ffmpeg when available
	dl.StatusText = "Assembling MP4 from HLS segments..."
	e.emitProgressSnapshot(dl, snaps)
	finalWritten := false
	if ffmpegPath := e.mp4Muxer.findFFmpeg(); ffmpegPath != "" {
		mCtx, cancelM := context.WithTimeout(context.Background(), 4*time.Minute)
		var args1, args2 []string
		if audioCombined != "" {
			args1 = []string{"-nostdin", "-y", "-i", rawCombined, "-i", audioCombined, "-c", "copy", "-bsf:a", "aac_adtstoasc", "-movflags", "+faststart", dl.SavePath}
			args2 = []string{"-nostdin", "-y", "-i", rawCombined, "-i", audioCombined, "-c", "copy", "-movflags", "+faststart", dl.SavePath}
		} else {
			args1 = []string{"-nostdin", "-y", "-i", rawCombined, "-c", "copy", "-bsf:a", "aac_adtstoasc", "-movflags", "+faststart", dl.SavePath}
			args2 = []string{"-nostdin", "-y", "-i", rawCombined, "-c", "copy", "-movflags", "+faststart", dl.SavePath}
		}
		cmd := exec.CommandContext(mCtx, ffmpegPath, args1...)
		hideConsoleWindow(cmd)
		if err := cmd.Run(); err == nil {
			finalWritten = true
		} else {
			cmd2 := exec.CommandContext(mCtx, ffmpegPath, args2...)
			hideConsoleWindow(cmd2)
			if err2 := cmd2.Run(); err2 == nil {
				finalWritten = true
			}
		}
		cancelM()
	}

	if !finalWritten {
		if err := os.Rename(rawCombined, dl.SavePath); err != nil {
			if cpErr := copyFileFallback(rawCombined, dl.SavePath); cpErr != nil {
				e.failTask(dl, fmt.Errorf("finalize HLS file: %w", cpErr))
				return
			}
		}
	}

	if info, err := os.Stat(dl.SavePath); err == nil {
		dl.TotalSize = info.Size()
		dl.Downloaded = info.Size()
	} else {
		dl.TotalSize = finalDownloaded
	}
	// Final output is safely in place; segment cache is no longer needed.
	_ = os.RemoveAll(partsDir)

	completedAt := time.Now().UTC()
	dl.Status = models.StatusCompleted
	dl.StatusText = "Complete"
	dl.TransferRate = 0
	dl.TimeLeftSec = 0
	dl.Progress = 100
	dl.CompletedAt = &completedAt
	dl.ErrorMessage = ""

	_ = e.chunkRepo.BatchUpdateProgress(dl.ID, snaps)
	_ = e.downloadRepo.Update(dl)
	e.speedLimiter.RemoveDownloadLimit(dl.ID)

	e.emitProgressSnapshot(dl, snaps)
	e.events.Emit("download:updated", dl)
	e.events.Emit("download:completed", dl)
	e.executeCompletionActions(dl)
}

func (e *DownloadEngineService) downloadHLSAudioTrack(
	ctx context.Context,
	dl *models.Download,
	partsDir string,
	fetchKey func(string) ([]byte, error),
) (string, error) {
	plCtx, cancelPl := context.WithTimeout(ctx, 25*time.Second)
	body, resolvedURL, err := fetchHLSText(plCtx, e.probeClient, dl.AudioURL, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer)
	cancelPl()
	if err != nil {
		return "", err
	}
	pl, err := ParseM3U8(resolvedURL, body)
	if err != nil || len(pl.Segments) == 0 {
		return "", fmt.Errorf("empty HLS audio playlist")
	}

	var initBytes []byte
	if pl.InitURL != "" {
		iCtx, cancelI := context.WithTimeout(ctx, 20*time.Second)
		b, _, iErr := fetchHLSBytes(iCtx, e.httpClient, pl.InitURL, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer, 0)
		cancelI()
		if iErr == nil {
			initBytes = b
		}
	}

	total := len(pl.Segments)
	workers := 4
	if workers > total {
		workers = total
	}
	segCh := make(chan hlsSegment, total)
	for _, s := range pl.Segments {
		segCh <- s
	}
	close(segCh)

	errCh := make(chan error, workers)
	var wg sync.WaitGroup
	wCtx, cancelW := context.WithCancel(ctx)
	defer cancelW()

	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for seg := range segCh {
				if wCtx.Err() != nil {
					return
				}
				var lastErr error
				for attempt := 0; attempt < 3; attempt++ {
					var keyBytes []byte
					if seg.KeyURL != "" {
						keyBytes, lastErr = fetchKey(seg.KeyURL)
						if lastErr != nil {
							continue
						}
					}
					sCtx, cancelS := context.WithTimeout(wCtx, 30*time.Second)
					raw, _, fErr := fetchHLSBytes(sCtx, e.httpClient, seg.URL, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer, 0)
					cancelS()
					if fErr != nil {
						lastErr = fErr
						continue
					}
					if len(keyBytes) == 16 {
						if dec, dErr := decryptHLSBytes(raw, keyBytes, seg); dErr == nil {
							raw = dec
						}
					}
					segPath := filepath.Join(partsDir, fmt.Sprintf("aseg_%06d.part", seg.Index))
					if wErr := os.WriteFile(segPath, raw, 0o644); wErr != nil {
						lastErr = wErr
						break
					}
					lastErr = nil
					break
				}
				if lastErr != nil {
					errCh <- lastErr
					cancelW()
					return
				}
			}
		}()
	}
	wg.Wait()
	select {
	case err := <-errCh:
		return "", err
	default:
	}

	audioPath := filepath.Join(partsDir, "audio_combined.ts")
	outF, err := os.Create(audioPath)
	if err != nil {
		return "", err
	}
	if len(initBytes) > 0 {
		_, _ = outF.Write(initBytes)
	}
	for i := 0; i < total; i++ {
		b, rErr := os.ReadFile(filepath.Join(partsDir, fmt.Sprintf("aseg_%06d.part", i)))
		if rErr != nil {
			_ = outF.Close()
			return "", rErr
		}
		if _, wErr := outF.Write(b); wErr != nil {
			_ = outF.Close()
			return "", wErr
		}
	}
	if err := outF.Close(); err != nil {
		return "", err
	}
	return audioPath, nil
}

func (e *DownloadEngineService) markHLSPaused(dl *models.Download) {
	dl.Status = models.StatusPaused
	dl.StatusText = "Paused"
	dl.TransferRate = 0
	dl.TimeLeftSec = -1
	dl.Progress = dl.ComputeProgress()
	_ = e.downloadRepo.Update(dl)
	e.events.Emit("download:updated", dl)
}

func copyFileFallback(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}
