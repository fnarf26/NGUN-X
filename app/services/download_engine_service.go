package services

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"ngun-x/app/models"
	"ngun-x/app/repositories"
	"ngun-x/config"
	"ngun-x/utils"

	"github.com/google/uuid"
)

type cachedProbe struct {
	result    *models.ProbeResult
	expiresAt time.Time
}

type ytPreviewRef struct {
	sourceURL string
	videoID   string
	formatID  string
	quality   string
	fromYtDlp bool
	expiresAt time.Time
}

type ytResolvedEntry struct {
	info      *models.MediaInfo
	err       error
	done      chan struct{}
	expiresAt time.Time
}

type activeTask struct {
	download *models.Download
	chunks   []*LiveChunk
	cancel   context.CancelFunc
	done     chan struct{}
	mu       sync.RWMutex
	speedBPS int64
	etaSec   int64
}

// DownloadEngineService coordinates probing, multi-threaded downloading,
// pause/resume persistence, rate limiting, and real-time UI progress events.
type DownloadEngineService struct {
	appCfg         config.AppConfig
	dlCfg          config.DownloaderConfig
	downloadRepo   *repositories.DownloadRepository
	chunkRepo      *repositories.ChunkRepository
	categoryRepo   *repositories.CategoryRepository
	settingRepo    *repositories.SettingRepository
	speedLimiter   *SpeedLimiterService
	assembler      *FileAssemblerService
	worker         *ChunkWorkerService
	mediaTools     *MediaToolService
	mp4Muxer       *MP4MuxerService
	mediaExtractor *MediaExtractorService
	events         *EventBus
	httpClient     *http.Client
	probeClient    *http.Client

	mu             sync.RWMutex
	active         map[string]*activeTask
	bgCtx          context.Context
	bgCancel       context.CancelFunc
	probeCacheMu   sync.RWMutex
	probeCache     map[string]cachedProbe
	ytPreviewMu    sync.RWMutex
	ytPreviewMap   map[string]ytPreviewRef
	ytResolvedMu   sync.Mutex
	ytResolvedMap  map[string]*ytResolvedEntry
	hlsManifestMu  sync.RWMutex
	hlsManifests   map[string]string
	onTaskFinished func(downloadID, queueName string)
	onQuitRequest  func()
}

type ipFamilyRoundTripper struct {
	def *http.Transport
	v4  *http.Transport
	v6  *http.Transport
}

func dialNetworkForURL(u *url.URL) string {
	if u == nil || !strings.Contains(strings.ToLower(u.Hostname()), "googlevideo.com") {
		return ""
	}
	ipParam := strings.TrimSpace(u.Query().Get("ip"))
	if ipParam == "" {
		return ""
	}
	parsed := net.ParseIP(ipParam)
	if parsed == nil {
		return ""
	}
	if parsed.To4() != nil {
		return "tcp4"
	}
	return "tcp6"
}

func (rt *ipFamilyRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	switch dialNetworkForURL(req.URL) {
	case "tcp4":
		return rt.v4.RoundTrip(req)
	case "tcp6":
		return rt.v6.RoundTrip(req)
	default:
		return rt.def.RoundTrip(req)
	}
}

func newBaseHTTPTransport(connectTimeout time.Duration, forcedNetwork string) *http.Transport {
	dialer := &net.Dialer{
		Timeout:   connectTimeout,
		KeepAlive: 30 * time.Second,
	}
	dialCtx := dialer.DialContext
	if forcedNetwork != "" {
		dialCtx = func(ctx context.Context, _, addr string) (net.Conn, error) {
			return dialer.DialContext(ctx, forcedNetwork, addr)
		}
	}
	return &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           dialCtx,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          256,
		MaxIdleConnsPerHost:   64,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   30 * time.Second,
		ResponseHeaderTimeout: 45 * time.Second,
		DisableCompression:    true,
	}
}

// NewDownloadEngineService initializes the core multi-threaded download engine.
func NewDownloadEngineService(
	appCfg config.AppConfig,
	dlCfg config.DownloaderConfig,
	downloadRepo *repositories.DownloadRepository,
	chunkRepo *repositories.ChunkRepository,
	categoryRepo *repositories.CategoryRepository,
	settingRepo *repositories.SettingRepository,
	speedLimiter *SpeedLimiterService,
	assembler *FileAssemblerService,
	events *EventBus,
) *DownloadEngineService {
	connTimeout := time.Duration(dlCfg.ConnectTimeoutSeconds) * time.Second
	transport := &ipFamilyRoundTripper{
		def: newBaseHTTPTransport(connTimeout, ""),
		v4:  newBaseHTTPTransport(connTimeout, "tcp4"),
		v6:  newBaseHTTPTransport(connTimeout, "tcp6"),
	}

	httpClient := &http.Client{
		Transport: transport,
		// No overall Timeout so large multi-GB files never time out mid-stream.
	}

	probeClient := &http.Client{
		Transport: transport,
		Timeout:   35 * time.Second,
	}

	worker := NewChunkWorkerService(httpClient, speedLimiter)
	mediaTools := NewMediaToolService(appCfg.DataDir, events)
	mp4Muxer := NewMP4MuxerService(mediaTools)
	mediaExtractor := NewMediaExtractorService(probeClient, mp4Muxer, mediaTools)
	bgCtx, bgCancel := context.WithCancel(context.Background())

	return &DownloadEngineService{
		appCfg:         appCfg,
		dlCfg:          dlCfg,
		downloadRepo:   downloadRepo,
		chunkRepo:      chunkRepo,
		categoryRepo:   categoryRepo,
		settingRepo:    settingRepo,
		speedLimiter:   speedLimiter,
		assembler:      assembler,
		worker:         worker,
		mediaTools:     mediaTools,
		mp4Muxer:       mp4Muxer,
		mediaExtractor: mediaExtractor,
		events:         events,
		httpClient:     httpClient,
		probeClient:    probeClient,
		active:         make(map[string]*activeTask),
		bgCtx:          bgCtx,
		bgCancel:       bgCancel,
		probeCache:     make(map[string]cachedProbe),
		ytPreviewMap:   make(map[string]ytPreviewRef),
		ytResolvedMap:  make(map[string]*ytResolvedEntry),
		hlsManifests:   make(map[string]string),
	}
}

// MediaTools exposes the MediaToolService for startup warm-up and status inspection.
func (e *DownloadEngineService) MediaTools() *MediaToolService {
	return e.mediaTools
}

// SetOnTaskFinished hooks the queue scheduler when any download completes/stops.
func (e *DownloadEngineService) SetOnTaskFinished(fn func(downloadID, queueName string)) {
	e.mu.Lock()
	e.onTaskFinished = fn
	e.mu.Unlock()
}

// SetOnQuitRequest hooks Wails runtime.Quit when "Quit app on completion" triggers.
func (e *DownloadEngineService) SetOnQuitRequest(fn func()) {
	e.mu.Lock()
	e.onQuitRequest = fn
	e.mu.Unlock()
}

// ProbeURL inspects remote URL headers using HEAD with an automatic GET Range=0-0 fallback.
func (e *DownloadEngineService) ProbeURL(
	ctx context.Context,
	rawURL string,
	headers map[string]string,
	cookies, userAgent, referer string,
) (*models.ProbeResult, error) {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return nil, fmt.Errorf("URL is required")
	}

	// Return recently cached video/media page probe result immediately (avoids redundant lookups)
	e.probeCacheMu.RLock()
	if cached, ok := e.probeCache[rawURL]; ok && time.Now().Before(cached.expiresAt) {
		e.probeCacheMu.RUnlock()
		return cached.result, nil
	}
	e.probeCacheMu.RUnlock()

	settings, _ := e.settingRepo.LoadAppSettings()
	if userAgent == "" {
		userAgent = settings.UserAgent
	}

	// 1. Direct YouTube URL detection -> fast InnerTube metadata for UI selection.
	// Stream URLs shown here are preview-only; actual downloads are re-resolved through yt-dlp
	// in AddDownload (see resolveYouTubeRequest) so large Range chunks and resume never hit 403.
	if videoID, ok := e.mediaExtractor.IsYouTubeURL(rawURL); ok {
		info, err := e.mediaExtractor.ExtractYouTubeFast(ctx, rawURL, videoID, cookies)
		if err != nil {
			return nil, fmt.Errorf("detect YouTube video: %w", err)
		}
		best := PickBestFormat(info)
		out := &models.ProbeResult{
			URL:           rawURL,
			FinalURL:      best.URL,
			FileName:      best.SuggestedName,
			FileSize:      best.FileSize + best.AudioSize,
			ContentType:   "video/" + best.Container,
			ResumeCapable: true,
			Category:      best.Category,
			StatusCode:    http.StatusOK,
			IsMediaPage:   true,
			Media:         info,
		}
		e.recordYouTubePreview(videoID, rawURL, info)
		if info.Extractor == "ytdlp" {
			e.cacheYouTubeResolved(videoID, info)
		} else {
			// Pre-warm yt-dlp in the background while the user views the page/popup so
			// clicking Start Download begins transferring immediately without waiting 10-20s.
			e.PrewarmYouTube(rawURL, videoID, cookies)
		}
		e.probeCacheMu.Lock()
		e.probeCache[rawURL] = cachedProbe{result: out, expiresAt: time.Now().Add(2 * time.Minute)}
		e.probeCacheMu.Unlock()
		return out, nil
	}

	// 1b. Direct HLS (.m3u8) playlist detection -> extract resolution variants
	if IsHLSURL(rawURL) {
		if out, hlsErr := e.mediaExtractor.ProbeHLS(ctx, rawURL, "", headers, cookies, userAgent, referer); hlsErr == nil && out != nil {
			e.probeCacheMu.Lock()
			e.probeCache[rawURL] = cachedProbe{result: out, expiresAt: time.Now().Add(2 * time.Minute)}
			e.probeCacheMu.Unlock()
			return out, nil
		}
	}

	res, err := e.doHeadProbe(ctx, rawURL, headers, cookies, userAgent, referer)
	// Fallback to GET bytes=0-0 when HEAD is disallowed, fails, or doesn't confirm size/ranges.
	if err != nil || res.FileSize <= 0 || !res.ResumeCapable {
		if rangeRes, rangeErr := e.doRangeProbe(ctx, rawURL, headers, cookies, userAgent, referer); rangeErr == nil {
			if err != nil || rangeRes.FileSize > 0 || rangeRes.ResumeCapable {
				res = rangeRes
				err = nil
			}
		}
	}

	// 2. If server responded with an HLS playlist MIME type, parse variants
	if err == nil && res != nil && IsHLSContentType(res.ContentType) {
		if out, hlsErr := e.mediaExtractor.ProbeHLS(ctx, rawURL, "", headers, cookies, userAgent, referer); hlsErr == nil && out != nil {
			e.probeCacheMu.Lock()
			e.probeCache[rawURL] = cachedProbe{result: out, expiresAt: time.Now().Add(2 * time.Minute)}
			e.probeCacheMu.Unlock()
			return out, nil
		}
	}

	// 3. If the URL serves an HTML webpage (or known video platform), inspect for embedded video streams
	isHTML := err == nil && res != nil && strings.Contains(strings.ToLower(res.ContentType), "text/html")
	if isHTML || isKnownVideoPlatform(rawURL) {
		if info, mediaErr := e.mediaExtractor.ExtractFromHTML(ctx, rawURL, cookies, userAgent, referer); mediaErr == nil && info != nil && len(info.Formats) > 0 {
			best := PickBestFormat(info)
			out := &models.ProbeResult{
				URL:           rawURL,
				FinalURL:      best.URL,
				FileName:      best.SuggestedName,
				FileSize:      best.FileSize + best.AudioSize,
				ContentType:   "video/" + best.Container,
				ResumeCapable: true,
				Category:      best.Category,
				StatusCode:    http.StatusOK,
				IsMediaPage:   true,
				Media:         info,
			}
			e.probeCacheMu.Lock()
			e.probeCache[rawURL] = cachedProbe{result: out, expiresAt: time.Now().Add(2 * time.Minute)}
			e.probeCacheMu.Unlock()
			return out, nil
		}
	}

	if err != nil {
		return nil, err
	}

	cats, _ := e.categoryRepo.FindAll()
	res.Category = utils.DetectCategory(res.FileName, cats)
	return res, nil
}

func (e *DownloadEngineService) doHeadProbe(
	ctx context.Context,
	rawURL string,
	headers map[string]string,
	cookies, userAgent, referer string,
) (*models.ProbeResult, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, rawURL, nil)
	if err != nil {
		return nil, err
	}
	applyRequestHeaders(req, headers, cookies, userAgent, referer)

	resp, err := e.probeClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("HEAD returned HTTP %d", resp.StatusCode)
	}

	finalURL := resp.Request.URL.String()
	acceptRanges := strings.ToLower(resp.Header.Get("Accept-Ranges"))
	resumeCapable := strings.Contains(acceptRanges, "bytes") && resp.ContentLength > 0

	return &models.ProbeResult{
		URL:           rawURL,
		FinalURL:      finalURL,
		FileName:      utils.ExtractFileName(finalURL, resp.Header.Get("Content-Disposition")),
		FileSize:      resp.ContentLength,
		ContentType:   resp.Header.Get("Content-Type"),
		ResumeCapable: resumeCapable,
		StatusCode:    resp.StatusCode,
	}, nil
}

func (e *DownloadEngineService) doRangeProbe(
	ctx context.Context,
	rawURL string,
	headers map[string]string,
	cookies, userAgent, referer string,
) (*models.ProbeResult, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	applyRequestHeaders(req, headers, cookies, userAgent, referer)
	req.Header.Set("Range", "bytes=0-15")

	resp, err := e.probeClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("GET probe returned HTTP %d", resp.StatusCode)
	}

	// Sniff first few bytes so obfuscated HLS playlists (non-.m3u8 URL + text/plain) are detected
	headBuf, _ := io.ReadAll(io.LimitReader(resp.Body, 32))
	contentType := resp.Header.Get("Content-Type")
	if strings.HasPrefix(strings.TrimSpace(string(headBuf)), "#EXTM3U") {
		contentType = "application/vnd.apple.mpegurl"
	}

	finalURL := resp.Request.URL.String()
	fileSize := resp.ContentLength
	resumeCapable := false

	if resp.StatusCode == http.StatusPartialContent {
		resumeCapable = true
		if cr := resp.Header.Get("Content-Range"); cr != "" {
			if total := parseContentRangeTotal(cr); total > 0 {
				fileSize = total
			}
		}
	} else if strings.Contains(strings.ToLower(resp.Header.Get("Accept-Ranges")), "bytes") && fileSize > 0 {
		resumeCapable = true
	}

	return &models.ProbeResult{
		URL:           rawURL,
		FinalURL:      finalURL,
		FileName:      utils.ExtractFileName(finalURL, resp.Header.Get("Content-Disposition")),
		FileSize:      fileSize,
		ContentType:   contentType,
		ResumeCapable: resumeCapable,
		StatusCode:    resp.StatusCode,
	}, nil
}

func parseContentRangeTotal(header string) int64 {
	// Format: "bytes 0-0/123456"
	parts := strings.Split(header, "/")
	if len(parts) != 2 {
		return -1
	}
	totalStr := strings.TrimSpace(parts[1])
	if totalStr == "*" {
		return -1
	}
	v, err := strconv.ParseInt(totalStr, 10, 64)
	if err != nil {
		return -1
	}
	return v
}

// AddDownload probes metadata (best-effort), creates a persisted Download record, and optionally starts it.
func (e *DownloadEngineService) AddDownload(req models.AddDownloadRequest) (*models.Download, error) {
	req.URL = strings.TrimSpace(req.URL)
	req.SourceURL = strings.TrimSpace(req.SourceURL)
	req.PreferredFormatID = strings.TrimSpace(req.PreferredFormatID)
	req.PreferredQuality = strings.TrimSpace(req.PreferredQuality)
	if req.URL == "" && req.SourceURL == "" {
		return nil, fmt.Errorf("download URL is required")
	}

	settings, _ := e.settingRepo.LoadAppSettings()
	cats, _ := e.categoryRepo.FindAll()

	ua := req.UserAgent
	if ua == "" {
		ua = settings.UserAgent
	}

	fileName := strings.TrimSpace(req.FileName)
	finalURL := req.URL
	audioURL := strings.TrimSpace(req.AudioURL)
	audioSize := req.AudioSize
	referer := strings.TrimSpace(req.Referer)
	totalSize := req.FileSize
	resumeCapable := totalSize > 0

	// YouTube: resolve the final stream URL strictly through yt-dlp so multi-thread Range
	// requests and pause/resume never hit the InnerTube googlevideo HTTP 403 restriction.
	// Probe popups only return fast InnerTube preview URLs, which must never be persisted.
	youtubeSourceURL := ""
	youtubeVideoID := ""
	ytFromYtDlp := strings.HasPrefix(strings.TrimSpace(req.PreferredFormatID), "ytdlp-")
	if id, ok := e.mediaExtractor.IsYouTubeURL(req.SourceURL); ok && id != "" {
		youtubeSourceURL, youtubeVideoID = req.SourceURL, id
		if !ytFromYtDlp && strings.Contains(strings.ToLower(req.URL), "googlevideo.com") {
			if ref, found := e.lookupYouTubePreview(req.URL); found && ref.fromYtDlp {
				ytFromYtDlp = true
			}
		}
	} else if id, ok := e.mediaExtractor.IsYouTubeURL(req.URL); ok && id != "" {
		youtubeSourceURL, youtubeVideoID = req.URL, id
	} else if strings.Contains(strings.ToLower(req.URL), "googlevideo.com") {
		if id, ok := e.mediaExtractor.IsYouTubeURL(req.Referer); ok && id != "" {
			youtubeSourceURL, youtubeVideoID = req.Referer, id
			if ref, found := e.lookupYouTubePreview(req.URL); found {
				if req.PreferredFormatID == "" {
					req.PreferredFormatID = ref.formatID
				}
				if req.PreferredQuality == "" {
					req.PreferredQuality = ref.quality
				}
				if ref.fromYtDlp {
					ytFromYtDlp = true
				}
			}
		} else if ref, found := e.lookupYouTubePreview(req.URL); found {
			youtubeSourceURL, youtubeVideoID = ref.sourceURL, ref.videoID
			if req.PreferredFormatID == "" {
				req.PreferredFormatID = ref.formatID
			}
			if req.PreferredQuality == "" {
				req.PreferredQuality = ref.quality
			}
			if ref.fromYtDlp {
				ytFromYtDlp = true
			}
		}
	}
	if req.URL == "" && req.SourceURL != "" {
		req.URL = req.SourceURL
		finalURL = req.SourceURL
	}
	isYTResolved := false
	deferredYT := false
	ytOriginalURL := ""
	if youtubeVideoID != "" {
		canonicalWatchURL := "https://www.youtube.com/watch?v=" + youtubeVideoID
		ytOriginalURL = req.URL
		if cachedInfo := e.getCachedYouTubeResolved(youtubeVideoID); cachedInfo != nil {
			if matched := pickRequestedYouTubeFormat(cachedInfo, req.PreferredFormatID, req.PreferredQuality, ytOriginalURL); matched != nil && matched.URL != "" {
				req.URL = canonicalWatchURL
				finalURL = matched.URL
				audioURL = matched.AudioURL
				audioSize = matched.AudioSize
				if matched.FileSize > 0 {
					totalSize = matched.FileSize
				}
				resumeCapable = true
				if matched.UserAgent != "" {
					ua = matched.UserAgent
				}
				referer = canonicalWatchURL
				if fileName == "" {
					fileName = matched.SuggestedName
				}
				if strings.TrimSpace(req.Category) == "" && matched.Category != "" {
					req.Category = matched.Category
				}
				isYTResolved = true
			}
		}
		if !isYTResolved && ytFromYtDlp && strings.Contains(strings.ToLower(req.URL), "googlevideo.com") {
			// Already resolved via yt-dlp during ProbeURL; download directly without re-running yt-dlp.
			req.URL = canonicalWatchURL
			finalURL = ytOriginalURL
			referer = canonicalWatchURL
			resumeCapable = true
			isYTResolved = true
		} else if !isYTResolved && fileName != "" {
			// When filename is already known (e.g. from Download File Info modal or popup probe),
			// defer yt-dlp resolution into runTask so clicking Start Download closes the modal
			// and opens the progress window immediately instead of freezing the UI for 15-30s.
			deferredYT = true
			req.URL = canonicalWatchURL
			referer = canonicalWatchURL
			resumeCapable = true
		} else if !isYTResolved {
			resolveCtx, cancelResolve := context.WithTimeout(context.Background(), 90*time.Second)
			info, ytErr := e.resolveYouTubeCached(resolveCtx, youtubeSourceURL, youtubeVideoID, req.Cookies, false)
			cancelResolve()
			if ytErr != nil {
				return nil, fmt.Errorf("resolve YouTube stream: %w", ytErr)
			}
			matched := pickRequestedYouTubeFormat(info, req.PreferredFormatID, req.PreferredQuality, req.URL)
			if matched == nil || matched.URL == "" {
				return nil, fmt.Errorf("no matching YouTube format found for %s", youtubeVideoID)
			}
			req.URL = canonicalWatchURL
			finalURL = matched.URL
			audioURL = matched.AudioURL
			audioSize = matched.AudioSize
			totalSize = matched.FileSize
			resumeCapable = true
			if matched.UserAgent != "" {
				ua = matched.UserAgent
			}
			referer = canonicalWatchURL
			if fileName == "" {
				fileName = matched.SuggestedName
			}
			if strings.TrimSpace(req.Category) == "" && matched.Category != "" {
				req.Category = matched.Category
			}
			isYTResolved = true
		}
	}

	// Skip redundant synchronous HEAD/Range probe when caller already provides pre-probed stream metadata
	isHLSReq := req.IsHLS || req.HLSManifest != "" || IsHLSURL(req.URL)
	needsSyncProbe := !isYTResolved && !deferredYT && ((!req.OpenWindow && !isHLSReq && totalSize <= 0) || fileName == "" || isKnownVideoPlatform(req.URL))
	if needsSyncProbe {
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		probe, probeErr := e.ProbeURL(ctx, req.URL, req.Headers, req.Cookies, ua, req.Referer)
		cancel()

		if probeErr == nil && probe != nil {
			if probe.IsMediaPage && probe.Media != nil {
				if probe.Media.Extractor == "hls-m3u8" {
					isHLSReq = true
				}
				// User submitted a video page URL directly without pre-selecting a format
				if best := PickBestFormat(probe.Media); best != nil {
					finalURL = best.URL
					audioURL = best.AudioURL
					audioSize = best.AudioSize
					totalSize = best.FileSize
					resumeCapable = true
					if fileName == "" {
						fileName = best.SuggestedName
					}
					if req.UserAgent == "" && best.UserAgent != "" {
						ua = best.UserAgent
					}
					if referer == "" && best.Referer != "" {
						referer = best.Referer
					}
					if strings.TrimSpace(req.Category) == "" && best.Category != "" {
						req.Category = best.Category
					}
				}
			} else {
				if IsHLSContentType(probe.ContentType) || IsHLSURL(probe.FinalURL) {
					isHLSReq = true
				}
				finalURL = probe.FinalURL
				totalSize = probe.FileSize
				resumeCapable = probe.ResumeCapable
				if fileName == "" {
					fileName = probe.FileName
				}
			}
		}
	}
	if fileName == "" {
		fileName = utils.ExtractFileName(finalURL, "")
	}
	fileName = utils.SanitizeFileName(fileName)

	category := strings.TrimSpace(req.Category)
	if category == "" {
		category = utils.DetectCategory(fileName, cats)
	}

	saveDir := strings.TrimSpace(req.SaveDir)
	isDefaultDir := saveDir == "" || filepath.Clean(saveDir) == filepath.Clean(settings.DefaultSaveDir)
	if isDefaultDir {
		saveDir = settings.DefaultSaveDir
		// Check category-specific custom save dir
		hasCustomCatDir := false
		for _, c := range cats {
			if c.Name == category && strings.TrimSpace(c.SaveDir) != "" {
				saveDir = c.SaveDir
				hasCustomCatDir = true
				break
			}
		}
		if !hasCustomCatDir && settings.CategorizeSubfolders && category != "" {
			saveDir = filepath.Join(saveDir, category)
		}
	}
	if err := os.MkdirAll(saveDir, 0o755); err != nil {
		return nil, fmt.Errorf("create save directory: %w", err)
	}

	savePath, uniqueName := utils.UniqueFilePath(saveDir, fileName)

	connections := req.Connections
	if connections <= 0 {
		connections = settings.DefaultConnections
	}
	if connections > e.dlCfg.MaxConnections {
		connections = e.dlCfg.MaxConnections
	}

	queueName := strings.TrimSpace(req.QueueName)
	if queueName == "" {
		queueName = "Main Download Queue"
	}

	compAction := models.DefaultCompletionAction()
	if req.CompletionAction != nil {
		compAction = *req.CompletionAction
	}

	headersCopy := make(map[string]string, len(req.Headers)+5)
	for k, v := range req.Headers {
		if isYTResolved || deferredYT {
			lk := strings.ToLower(k)
			if strings.HasPrefix(lk, "x-browser-") || strings.HasPrefix(lk, "x-sec-") ||
				lk == "origin" || lk == "referer" || lk == "cookie" {
				continue
			}
		}
		headersCopy[k] = v
	}
	if deferredYT {
		headersCopy["X-NGUNX-YT-PENDING"] = "1"
		if req.PreferredFormatID != "" {
			headersCopy["X-NGUNX-YT-FMT"] = req.PreferredFormatID
		}
		if req.PreferredQuality != "" {
			headersCopy["X-NGUNX-YT-QUALITY"] = req.PreferredQuality
		}
		if ytOriginalURL != "" && !strings.EqualFold(ytOriginalURL, req.URL) {
			headersCopy["X-NGUNX-YT-PREVIEW"] = ytOriginalURL
		}
	}
	if isHLSReq {
		headersCopy["X-NGUNX-HLS"] = "1"
	}

	now := time.Now().UTC()
	dl := &models.Download{
		ID:               uuid.NewString(),
		URL:              req.URL,
		FinalURL:         finalURL,
		AudioURL:         audioURL,
		AudioSize:        audioSize,
		FileName:         uniqueName,
		SavePath:         savePath,
		Category:         category,
		QueueName:        queueName,
		TotalSize:        totalSize,
		Downloaded:       0,
		Status:           models.StatusQueued,
		StatusText:       "Queued",
		ResumeCapable:    resumeCapable,
		Connections:      connections,
		SpeedLimitBPS:    req.SpeedLimitBPS,
		TransferRate:     0,
		TimeLeftSec:      -1,
		Description:      req.Description,
		Headers:          headersCopy,
		Cookies:          req.Cookies,
		UserAgent:        ua,
		Referer:          referer,
		CompletionAction: compAction,
		LastTryAt:        &now,
		CreatedAt:        now,
		UpdatedAt:        now,
	}

	if err := e.downloadRepo.Create(dl); err != nil {
		return nil, err
	}

	if strings.TrimSpace(req.HLSManifest) != "" {
		e.hlsManifestMu.Lock()
		e.hlsManifests[dl.ID] = req.HLSManifest
		e.hlsManifestMu.Unlock()
	}

	if dl.SpeedLimitBPS > 0 {
		e.speedLimiter.SetDownloadLimit(dl.ID, dl.SpeedLimitBPS)
	}

	e.events.Emit("download:added", dl)

	if req.StartImmediately {
		if err := e.StartDownload(dl.ID); err != nil {
			return dl, err
		}
		// Refresh status for caller
		if fresh, err := e.downloadRepo.FindByID(dl.ID); err == nil && fresh != nil {
			dl = fresh
		}
	}

	return dl, nil
}

// pickRequestedYouTubeFormat selects the resolved yt-dlp format matching the format the user
// picked in the fast InnerTube popup (by format ID / itag, then quality label, then best).
func pickRequestedYouTubeFormat(info *models.MediaInfo, preferredID, preferredQuality, fallbackURL string) *models.MediaFormat {
	if info == nil || len(info.Formats) == 0 {
		return nil
	}
	if preferredID != "" {
		for i := range info.Formats {
			if info.Formats[i].ID == preferredID {
				return &info.Formats[i]
			}
		}
	}
	wantItag, wantAudioOnly, wantVideoOnly := itagHintFromFormatID(preferredID)
	if wantItag == "" && fallbackURL != "" {
		if u, err := url.Parse(fallbackURL); err == nil {
			wantItag = u.Query().Get("itag")
		}
	}
	if wantItag != "" {
		for i := range info.Formats {
			f := &info.Formats[i]
			if formatItag(f) != wantItag {
				continue
			}
			if wantAudioOnly && f.HasVideo {
				continue
			}
			if wantVideoOnly && !f.HasVideo {
				continue
			}
			return f
		}
	}
	pq := strings.TrimSpace(preferredQuality)
	if pq != "" {
		if strings.Contains(strings.ToLower(pq), "kbps") || wantAudioOnly {
			var firstAudio *models.MediaFormat
			for i := range info.Formats {
				f := &info.Formats[i]
				if f.HasVideo || !f.HasAudio {
					continue
				}
				if strings.EqualFold(strings.TrimSpace(f.Quality), pq) {
					return f
				}
				if firstAudio == nil {
					firstAudio = f
				}
			}
			if firstAudio != nil {
				return firstAudio
			}
		}
		for i := range info.Formats {
			f := &info.Formats[i]
			if f.HasVideo && f.HasAudio && strings.EqualFold(strings.TrimSpace(f.Quality), pq) {
				return f
			}
		}
		// Handle 720p60 <-> 720p or 1080p60 <-> 1080p base height matches cleanly
		baseQ := strings.SplitN(strings.ToLower(pq), "p", 2)[0] + "p"
		if len(baseQ) > 1 {
			for i := range info.Formats {
				f := &info.Formats[i]
				if f.HasVideo && f.HasAudio && strings.HasPrefix(strings.ToLower(strings.TrimSpace(f.Quality)), baseQ) {
					return f
				}
			}
		}
		for i := range info.Formats {
			f := &info.Formats[i]
			if f.HasVideo && strings.EqualFold(strings.TrimSpace(f.Quality), pq) {
				return f
			}
		}
	}
	return PickBestFormat(info)
}

// itagHintFromFormatID extracts the YouTube itag from popup/format IDs such as
// "mp4-136", "vp9-247", "prog-18", "audio-140", "ytdlp-mp4-136", "ytdlp-vp9-247", "ytdlp-18", "ytdlp-audio-140".
func itagHintFromFormatID(id string) (itag string, audioOnly bool, videoOnly bool) {
	id = strings.ToLower(strings.TrimSpace(id))
	if id == "" {
		return "", false, false
	}
	audioOnly = strings.HasPrefix(id, "audio-") || strings.HasPrefix(id, "ytdlp-audio-")
	if audioOnly {
		id = strings.TrimPrefix(id, "ytdlp-audio-")
		id = strings.TrimPrefix(id, "audio-")
	} else {
		for _, p := range []string{"ytdlp-vp9-", "ytdlp-mp4-", "ytdlp-av1-", "ytdlp-", "vp9-", "mp4-", "av1-", "prog-", "yt-"} {
			if strings.HasPrefix(id, p) {
				id = strings.TrimPrefix(id, p)
				break
			}
		}
	}
	if id == "" {
		return "", audioOnly, false
	}
	for i := 0; i < len(id); i++ {
		if id[i] < '0' || id[i] > '9' {
			return "", audioOnly, false
		}
	}
	return id, audioOnly, false
}

func formatItag(f *models.MediaFormat) string {
	if f == nil {
		return ""
	}
	if u, err := url.Parse(f.URL); err == nil {
		if t := u.Query().Get("itag"); t != "" {
			return t
		}
	}
	itag, _, _ := itagHintFromFormatID(f.ID)
	return itag
}

// StartDownload launches or resumes a download across parallel chunk goroutines.
func (e *DownloadEngineService) StartDownload(id string) error {
	e.mu.Lock()
	if _, alreadyRunning := e.active[id]; alreadyRunning {
		e.mu.Unlock()
		return nil
	}

	dl, err := e.downloadRepo.FindByID(id)
	if err != nil {
		e.mu.Unlock()
		return err
	}
	if dl == nil {
		e.mu.Unlock()
		return fmt.Errorf("download %s not found", id)
	}
	if dl.Status == models.StatusCompleted {
		e.mu.Unlock()
		return nil
	}

	ctx, cancel := context.WithCancel(context.Background())
	now := time.Now().UTC()
	dl.Status = models.StatusConnecting
	dl.StatusText = "Connecting..."
	dl.ErrorMessage = ""
	dl.LastTryAt = &now
	_ = e.downloadRepo.Update(dl)

	task := &activeTask{
		download: dl,
		cancel:   cancel,
		done:     make(chan struct{}),
		etaSec:   -1,
	}
	e.active[id] = task
	e.mu.Unlock()

	if dl.SpeedLimitBPS > 0 {
		e.speedLimiter.SetDownloadLimit(dl.ID, dl.SpeedLimitBPS)
	}

	e.events.Emit("download:updated", dl)

	go e.runTask(ctx, task)
	return nil
}

func (e *DownloadEngineService) runTask(ctx context.Context, task *activeTask) {
	defer close(task.done)
	dl := task.download

	defer func() {
		e.mu.Lock()
		delete(e.active, dl.ID)
		onFin := e.onTaskFinished
		e.mu.Unlock()

		if onFin != nil {
			onFin(dl.ID, dl.QueueName)
		}
	}()

	settings, _ := e.settingRepo.LoadAppSettings()

	// HLS (.m3u8 or flagged/obfuscated #EXTM3U) streaming downloads use dedicated multi-threaded segment worker
	if IsHLSURL(dl.URL) || dl.Headers["X-NGUNX-HLS"] == "1" {
		e.runHLSDownload(ctx, task, dl.URL)
		return
	}

	// Resolve deferred YouTube downloads via yt-dlp in the background worker so clicking
	// Start Download / Download Later returns immediately without blocking the modal UI.
	if dl.Headers["X-NGUNX-YT-PENDING"] == "1" {
		if ytID, ok := e.mediaExtractor.IsYouTubeURL(dl.URL); ok && ytID != "" {
			dl.Status = models.StatusConnecting
			dl.StatusText = "Resolving YouTube stream..."
			_ = e.downloadRepo.Update(dl)
			e.emitProgressSnapshot(dl, nil)

			resolveCtx, cancelResolve := context.WithTimeout(ctx, 75*time.Second)
			info, ytErr := e.resolveYouTubeCached(resolveCtx, dl.URL, ytID, dl.Cookies, false)
			cancelResolve()

			if ctx.Err() != nil {
				dl.Status = models.StatusPaused
				dl.StatusText = "Paused"
				dl.TransferRate = 0
				dl.TimeLeftSec = -1
				_ = e.downloadRepo.Update(dl)
				e.emitProgressSnapshot(dl, nil)
				e.events.Emit("download:updated", dl)
				return
			}
			if ytErr != nil {
				e.failTask(dl, fmt.Errorf("resolve YouTube stream: %w", ytErr))
				return
			}

			fmtID := dl.Headers["X-NGUNX-YT-FMT"]
			quality := dl.Headers["X-NGUNX-YT-QUALITY"]
			previewURL := dl.Headers["X-NGUNX-YT-PREVIEW"]
			matched := pickRequestedYouTubeFormat(info, fmtID, quality, previewURL)
			if matched == nil || matched.URL == "" {
				e.failTask(dl, fmt.Errorf("no matching YouTube format found for %s", ytID))
				return
			}

			dl.FinalURL = matched.URL
			dl.AudioURL = matched.AudioURL
			dl.AudioSize = matched.AudioSize
			if matched.FileSize > 0 {
				dl.TotalSize = matched.FileSize
			}
			dl.ResumeCapable = true
			if matched.UserAgent != "" {
				dl.UserAgent = matched.UserAgent
			}
			dl.Referer = dl.URL
			delete(dl.Headers, "X-NGUNX-YT-PENDING")
			delete(dl.Headers, "X-NGUNX-YT-FMT")
			delete(dl.Headers, "X-NGUNX-YT-QUALITY")
			delete(dl.Headers, "X-NGUNX-YT-PREVIEW")
			dl.StatusText = "Connecting..."
			_ = e.downloadRepo.Update(dl)
			e.emitProgressSnapshot(dl, nil)
			e.events.Emit("download:updated", dl)
		}
	}

	// Step 1: Probe if we don't yet know file size or resume capability
	var probedCT string
	if dl.TotalSize <= 0 {
		probeCtx, cancelProbe := context.WithTimeout(ctx, 20*time.Second)
		probe, err := e.ProbeURL(probeCtx, dl.URL, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer)
		cancelProbe()
		if err == nil && probe != nil {
			if probe.FinalURL != "" {
				dl.FinalURL = probe.FinalURL
			}
			probedCT = probe.ContentType
			if probe.IsMediaPage && probe.Media != nil && probe.Media.Extractor == "hls-m3u8" {
				probedCT = "application/vnd.apple.mpegurl"
			}
			if probe.FileSize > 0 {
				dl.TotalSize = probe.FileSize
			}
			// Never downgrade resume state for a download that already has partial bytes on disk.
			if dl.Downloaded <= 0 {
				dl.ResumeCapable = probe.ResumeCapable
			}
			_ = e.downloadRepo.Update(dl)
		}
	}

	targetURL := dl.FinalURL
	if targetURL == "" {
		targetURL = dl.URL
	}
	if IsHLSURL(targetURL) || IsHLSContentType(probedCT) {
		e.runHLSDownload(ctx, task, targetURL)
		return
	}

	// Step 2: Load existing chunks for resume, or split fresh chunks
	persistedChunks, _ := e.chunkRepo.FindByDownloadID(dl.ID)
	canResumeExisting := dl.ResumeCapable && len(persistedChunks) > 0 && e.assembler.TempExists(dl.SavePath)

	var modelChunks []models.Chunk
	if canResumeExisting {
		modelChunks = persistedChunks
	} else {
		modelChunks = e.buildChunks(dl)
		if err := e.chunkRepo.ReplaceForDownload(dl.ID, modelChunks); err != nil {
			e.failTask(dl, fmt.Errorf("init chunks: %w", err))
			return
		}
		dl.Downloaded = 0
	}

	liveChunks := make([]*LiveChunk, len(modelChunks))
	var initialDownloaded int64
	for i, c := range modelChunks {
		liveChunks[i] = NewLiveChunk(c)
		initialDownloaded += c.Downloaded
	}
	task.mu.Lock()
	task.chunks = liveChunks
	task.mu.Unlock()

	// Step 3: Prepare streaming random-access temp file
	targetFile, err := e.assembler.PrepareFile(dl.SavePath, dl.TotalSize, canResumeExisting)
	if err != nil {
		e.failTask(dl, err)
		return
	}

	dl.Status = models.StatusDownloading
	dl.StatusText = "Receiving data..."
	dl.Downloaded = initialDownloaded
	_ = e.downloadRepo.Update(dl)

	// Step 4 & 5: Execute chunk workers with automatic YouTube signed-URL refresh on HTTP 403/410
	var workerErr error
	for ytRefreshAttempt := 0; ytRefreshAttempt <= 2; ytRefreshAttempt++ {
		if ytRefreshAttempt > 0 {
			for _, lc := range liveChunks {
				if lc.Snapshot().Status != models.ChunkCompleted {
					lc.SetState(models.ChunkPending, "Resuming with refreshed URL...")
				}
			}
			dl.Status = models.StatusDownloading
			dl.StatusText = "Resuming download..."
			_ = e.downloadRepo.Update(dl)
		}

		stopTicker := make(chan struct{})
		tickerDone := make(chan struct{})
		_, curBase := snapshotChunks(liveChunks)
		go e.runProgressTicker(task, curBase, stopTicker, tickerDone)

		errCh := make(chan error, len(liveChunks))
		var wg sync.WaitGroup
		workerCtx, cancelWorkers := context.WithCancel(ctx)

		for _, lc := range liveChunks {
			wg.Add(1)
			go func(chunk *LiveChunk) {
				defer wg.Done()
				err := e.worker.Execute(workerCtx, ChunkWorkParams{
					DownloadID:    dl.ID,
					URL:           targetURL,
					ResumeCapable: dl.ResumeCapable,
					Headers:       dl.Headers,
					Cookies:       dl.Cookies,
					UserAgent:     dl.UserAgent,
					Referer:       dl.Referer,
					Target:        targetFile,
					Chunk:         chunk,
					MaxRetries:    settings.MaxRetries,
					RetryDelay:    time.Duration(e.dlCfg.RetryDelaySeconds) * time.Second,
					BufferSize:    e.dlCfg.BufferSizeBytes,
					TotalChunks:   len(liveChunks),
				})
				if err != nil {
					errCh <- err
					if !errors.Is(err, context.Canceled) {
						cancelWorkers()
					}
				}
			}(lc)
		}

		wg.Wait()
		cancelWorkers()
		close(errCh)

		// Stop progress ticker cleanly before checking result
		close(stopTicker)
		<-tickerDone

		workerErr = nil
		for err := range errCh {
			if err != nil && !errors.Is(err, context.Canceled) {
				workerErr = err
				break
			}
		}

		if workerErr == nil || ctx.Err() != nil {
			break
		}

		// If YouTube signed googlevideo.com URL expired / returned 403 on resume, refresh it automatically via yt-dlp
		if ytRefreshAttempt < 2 && isYouTubeAuthExpiredErr(targetURL, workerErr) {
			snapsNow, _ := snapshotChunks(liveChunks)
			dl.StatusText = "Refreshing YouTube stream link..."
			e.emitProgressSnapshot(dl, snapsNow)
			if freshURL, ok := e.refreshYouTubeStreamURL(ctx, dl, targetURL, true); ok {
				targetURL = freshURL
				continue
			}
		}
		break
	}

	// Graceful fallback if multi-range was rejected with 200 OK
	if errors.Is(workerErr, ErrRangeNotSupported) && dl.ResumeCapable {
		_ = targetFile.Close()
		dl.ResumeCapable = false
		dl.Connections = 1
		dl.Downloaded = 0
		_ = e.downloadRepo.Update(dl)
		_ = e.chunkRepo.DeleteByDownloadID(dl.ID)
		// Re-run cleanly as single stream
		e.runSingleStreamFallback(ctx, task, targetURL, settings.MaxRetries)
		return
	}

	// Gather final chunk snapshots and exact total downloaded bytes
	chunkSnaps, totalDownloaded := snapshotChunks(liveChunks)
	dl.Downloaded = totalDownloaded

	// Handle user-requested Pause / Cancel
	if ctx.Err() != nil {
		_ = targetFile.Close()
		for i := range chunkSnaps {
			if chunkSnaps[i].Status != models.ChunkCompleted {
				chunkSnaps[i].Status = models.ChunkPaused
				chunkSnaps[i].Info = "Paused"
			}
		}
		dl.Status = models.StatusPaused
		dl.StatusText = "Paused"
		dl.TransferRate = 0
		dl.TimeLeftSec = -1
		dl.Progress = dl.ComputeProgress()

		_ = e.chunkRepo.BatchUpdateProgress(dl.ID, chunkSnaps)
		_ = e.downloadRepo.Update(dl)
		e.emitProgressSnapshot(dl, chunkSnaps)
		e.events.Emit("download:updated", dl)
		return
	}

	// Handle fatal worker error
	if workerErr != nil {
		_ = targetFile.Close()
		_ = e.chunkRepo.BatchUpdateProgress(dl.ID, chunkSnaps)
		e.failTaskWithChunks(dl, workerErr, chunkSnaps)
		return
	}

	// All chunks finished! Finalize file atomically (with optional video+audio muxing)
	dl.Status = models.StatusAssembling
	dl.StatusText = "Finalizing file..."
	e.emitProgressSnapshot(dl, chunkSnaps)

	expectedSize := dl.TotalSize
	if expectedSize <= 0 {
		dl.TotalSize = totalDownloaded
	}

	if dl.AudioURL != "" {
		if err := e.finalizeWithAudioMux(ctx, task, targetFile, chunkSnaps); err != nil {
			_ = e.chunkRepo.BatchUpdateProgress(dl.ID, chunkSnaps)
			if ctx.Err() != nil {
				dl.Status = models.StatusPaused
				dl.StatusText = "Paused"
				_ = e.downloadRepo.Update(dl)
				e.events.Emit("download:updated", dl)
				return
			}
			e.failTask(dl, err)
			return
		}
	} else {
		if err := e.assembler.Finalize(targetFile, expectedSize); err != nil {
			_ = e.chunkRepo.BatchUpdateProgress(dl.ID, chunkSnaps)
			e.failTask(dl, err)
			return
		}
	}

	completedAt := time.Now().UTC()
	dl.Status = models.StatusCompleted
	dl.StatusText = "Complete"
	dl.TransferRate = 0
	dl.TimeLeftSec = 0
	dl.Downloaded = dl.TotalSize
	dl.Progress = 100
	dl.CompletedAt = &completedAt
	dl.ErrorMessage = ""

	_ = e.chunkRepo.BatchUpdateProgress(dl.ID, chunkSnaps)
	_ = e.downloadRepo.Update(dl)
	e.speedLimiter.RemoveDownloadLimit(dl.ID)

	e.emitProgressSnapshot(dl, chunkSnaps)
	e.events.Emit("download:updated", dl)
	e.events.Emit("download:completed", dl)

	e.executeCompletionActions(dl)
}

func (e *DownloadEngineService) runSingleStreamFallback(ctx context.Context, task *activeTask, targetURL string, maxRetries int) {
	dl := task.download
	singleChunk := models.Chunk{
		DownloadID: dl.ID,
		Index:      1,
		StartByte:  0,
		EndByte:    -1,
		Downloaded: 0,
		Status:     models.ChunkPending,
		Info:       "Connecting (single stream)...",
	}
	_ = e.chunkRepo.ReplaceForDownload(dl.ID, []models.Chunk{singleChunk})

	lc := NewLiveChunk(singleChunk)
	task.mu.Lock()
	task.chunks = []*LiveChunk{lc}
	task.mu.Unlock()

	targetFile, err := e.assembler.PrepareFile(dl.SavePath, 0, false)
	if err != nil {
		e.failTask(dl, err)
		return
	}

	stopTicker := make(chan struct{})
	tickerDone := make(chan struct{})
	go e.runProgressTicker(task, 0, stopTicker, tickerDone)

	err = e.worker.Execute(ctx, ChunkWorkParams{
		DownloadID:    dl.ID,
		URL:           targetURL,
		ResumeCapable: false,
		Headers:       dl.Headers,
		Cookies:       dl.Cookies,
		UserAgent:     dl.UserAgent,
		Referer:       dl.Referer,
		Target:        targetFile,
		Chunk:         lc,
		MaxRetries:    maxRetries,
		RetryDelay:    time.Duration(e.dlCfg.RetryDelaySeconds) * time.Second,
		BufferSize:    e.dlCfg.BufferSizeBytes,
		TotalChunks:   1,
	})

	close(stopTicker)
	<-tickerDone

	chunkSnaps, totalDownloaded := snapshotChunks([]*LiveChunk{lc})
	dl.Downloaded = totalDownloaded

	if ctx.Err() != nil {
		_ = targetFile.Close()
		dl.Status = models.StatusPaused
		dl.StatusText = "Paused"
		dl.TransferRate = 0
		dl.TimeLeftSec = -1
		_ = e.chunkRepo.BatchUpdateProgress(dl.ID, chunkSnaps)
		_ = e.downloadRepo.Update(dl)
		e.emitProgressSnapshot(dl, chunkSnaps)
		e.events.Emit("download:updated", dl)
		return
	}

	if err != nil {
		_ = targetFile.Close()
		e.failTask(dl, err)
		return
	}

	if err := e.assembler.Finalize(targetFile, 0); err != nil {
		e.failTask(dl, err)
		return
	}

	completedAt := time.Now().UTC()
	dl.TotalSize = totalDownloaded
	dl.Status = models.StatusCompleted
	dl.StatusText = "Complete"
	dl.TransferRate = 0
	dl.TimeLeftSec = 0
	dl.Progress = 100
	dl.CompletedAt = &completedAt
	_ = e.chunkRepo.BatchUpdateProgress(dl.ID, chunkSnaps)
	_ = e.downloadRepo.Update(dl)
	e.emitProgressSnapshot(dl, chunkSnaps)
	e.events.Emit("download:updated", dl)
	e.events.Emit("download:completed", dl)
	e.executeCompletionActions(dl)
}

func (e *DownloadEngineService) buildChunks(dl *models.Download) []models.Chunk {
	if !dl.ResumeCapable || dl.TotalSize <= 0 {
		return []models.Chunk{{
			DownloadID: dl.ID,
			Index:      1,
			StartByte:  0,
			EndByte:    -1,
			Downloaded: 0,
			Status:     models.ChunkPending,
			Info:       "Pending",
		}}
	}

	numChunks := dl.Connections
	if numChunks < 1 {
		numChunks = 1
	}
	maxSensible := int(dl.TotalSize / e.dlCfg.MinChunkSizeBytes)
	if maxSensible < 1 {
		maxSensible = 1
	}
	if numChunks > maxSensible {
		numChunks = maxSensible
	}

	chunks := make([]models.Chunk, 0, numChunks)
	partSize := dl.TotalSize / int64(numChunks)

	for i := 0; i < numChunks; i++ {
		start := int64(i) * partSize
		end := start + partSize - 1
		if i == numChunks-1 {
			end = dl.TotalSize - 1
		}
		chunks = append(chunks, models.Chunk{
			DownloadID: dl.ID,
			Index:      i + 1,
			StartByte:  start,
			EndByte:    end,
			Downloaded: 0,
			Status:     models.ChunkPending,
			Info:       "Pending",
		})
	}
	return chunks
}

func (e *DownloadEngineService) runProgressTicker(task *activeTask, startBytes int64, stop <-chan struct{}, done chan<- struct{}) {
	defer close(done)

	uiInterval := time.Duration(e.appCfg.ProgressTickMs) * time.Millisecond
	if uiInterval < 200*time.Millisecond {
		uiInterval = 300 * time.Millisecond
	}
	persistInterval := time.Duration(e.appCfg.PersistTickMs) * time.Millisecond
	if persistInterval < 500*time.Millisecond {
		persistInterval = 1500 * time.Millisecond
	}

	uiTicker := time.NewTicker(uiInterval)
	persistTicker := time.NewTicker(persistInterval)
	defer uiTicker.Stop()
	defer persistTicker.Stop()

	lastBytes := startBytes
	lastTick := time.Now()
	var smoothSpeed float64

	for {
		select {
		case <-stop:
			return
		case now := <-uiTicker.C:
			task.mu.RLock()
			liveChunks := task.chunks
			task.mu.RUnlock()

			chunkSnaps, totalDownloaded := snapshotChunks(liveChunks)
			elapsed := now.Sub(lastTick).Seconds()
			if elapsed > 0 {
				delta := totalDownloaded - lastBytes
				if delta < 0 {
					delta = 0
				}
				instant := float64(delta) / elapsed
				if smoothSpeed == 0 {
					smoothSpeed = instant
				} else {
					smoothSpeed = smoothSpeed*0.65 + instant*0.35
				}
				lastBytes = totalDownloaded
				lastTick = now
			}

			speedBPS := int64(smoothSpeed)
			dl := task.download
			eta := utils.CalculateETA(dl.TotalSize, totalDownloaded, speedBPS)

			task.mu.Lock()
			task.speedBPS = speedBPS
			task.etaSec = eta
			dl.Downloaded = totalDownloaded
			dl.TransferRate = speedBPS
			dl.TimeLeftSec = eta
			dl.Progress = dl.ComputeProgress()
			dlCopy := *dl
			task.mu.Unlock()

			e.emitProgressSnapshot(&dlCopy, chunkSnaps)

		case <-persistTicker.C:
			task.mu.RLock()
			liveChunks := task.chunks
			dl := task.download
			speedBPS := task.speedBPS
			eta := task.etaSec
			task.mu.RUnlock()

			chunkSnaps, totalDownloaded := snapshotChunks(liveChunks)
			_ = e.chunkRepo.BatchUpdateProgress(dl.ID, chunkSnaps)
			_ = e.downloadRepo.UpdateProgress(dl.ID, totalDownloaded, dl.TotalSize, speedBPS, eta, dl.Status, dl.StatusText)
		}
	}
}

func snapshotChunks(chunks []*LiveChunk) ([]models.ChunkProgress, int64) {
	snaps := make([]models.ChunkProgress, len(chunks))
	var total int64
	for i, c := range chunks {
		s := c.Snapshot()
		snaps[i] = s
		total += s.Downloaded
	}
	return snaps, total
}

func (e *DownloadEngineService) emitProgressSnapshot(dl *models.Download, chunks []models.ChunkProgress) {
	snap := models.ProgressSnapshot{
		DownloadID:    dl.ID,
		Status:        dl.Status,
		StatusText:    dl.StatusText,
		TotalSize:     dl.TotalSize,
		Downloaded:    dl.Downloaded,
		Progress:      dl.ComputeProgress(),
		TransferRate:  dl.TransferRate,
		TimeLeftSec:   dl.TimeLeftSec,
		ResumeCapable: dl.ResumeCapable,
		SpeedLimitBPS: dl.SpeedLimitBPS,
		ErrorMessage:  dl.ErrorMessage,
		Chunks:        chunks,
	}
	e.events.Emit("download:progress", snap)
}

func (e *DownloadEngineService) failTask(dl *models.Download, err error) {
	e.failTaskWithChunks(dl, err, nil)
}

func (e *DownloadEngineService) failTaskWithChunks(dl *models.Download, err error, chunks []models.ChunkProgress) {
	dl.Status = models.StatusError
	dl.StatusText = "Error"
	dl.TransferRate = 0
	dl.TimeLeftSec = -1
	dl.ErrorMessage = err.Error()
	_ = e.downloadRepo.Update(dl)
	e.emitProgressSnapshot(dl, chunks)
	e.events.Emit("download:updated", dl)
}

func isYouTubeAuthExpiredErr(targetURL string, err error) bool {
	if err == nil {
		return false
	}
	if !strings.Contains(strings.ToLower(targetURL), "googlevideo.com") {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "403") || strings.Contains(msg, "410") || strings.Contains(msg, "401")
}

func (e *DownloadEngineService) refreshYouTubeStreamURL(ctx context.Context, dl *models.Download, currentURL string, preferYtDlp bool) (string, bool) {
	sourceURL := dl.Referer
	videoID, ok := e.mediaExtractor.IsYouTubeURL(sourceURL)
	if !ok {
		sourceURL = dl.URL
		videoID, ok = e.mediaExtractor.IsYouTubeURL(sourceURL)
	}
	if !ok || videoID == "" {
		return "", false
	}

	var wantItag string
	if u, err := url.Parse(currentURL); err == nil {
		wantItag = u.Query().Get("itag")
	}

	rCtx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()

	info, err := e.mediaExtractor.ExtractYouTubeMode(rCtx, sourceURL, videoID, dl.Cookies, preferYtDlp)
	if (err != nil || info == nil || len(info.Formats) == 0) && strings.TrimSpace(dl.Cookies) != "" {
		info, err = e.mediaExtractor.ExtractYouTubeMode(rCtx, sourceURL, videoID, "", preferYtDlp)
	}
	if err != nil || info == nil || len(info.Formats) == 0 {
		return "", false
	}

	var matched *models.MediaFormat
	// 1. Exact itag match
	if wantItag != "" {
		for i := range info.Formats {
			f := &info.Formats[i]
			if u, uErr := url.Parse(f.URL); uErr == nil && u.Query().Get("itag") == wantItag {
				matched = f
				break
			}
		}
	}
	// 2. Exact FileSize match (ensures byte offsets match existing partial file)
	if matched == nil && dl.TotalSize > 0 {
		for i := range info.Formats {
			if info.Formats[i].FileSize == dl.TotalSize {
				matched = &info.Formats[i]
				break
			}
		}
	}
	if matched == nil || matched.URL == "" {
		return "", false
	}

	dl.FinalURL = matched.URL
	if matched.AudioURL != "" {
		dl.AudioURL = matched.AudioURL
		if matched.AudioSize > 0 {
			dl.AudioSize = matched.AudioSize
		}
	}
	if matched.UserAgent != "" {
		dl.UserAgent = matched.UserAgent
	}
	_ = e.downloadRepo.Update(dl)
	return matched.URL, true
}

func (e *DownloadEngineService) executeCompletionActions(dl *models.Download) {
	action := dl.CompletionAction
	if action.OpenFile {
		_ = utils.OpenFile(dl.SavePath)
	}
	if action.OpenFolder {
		_ = utils.OpenFolder(dl.SavePath)
	}
	if action.QuitApp {
		e.mu.RLock()
		activeCount := len(e.active)
		quitFn := e.onQuitRequest
		e.mu.RUnlock()
		if activeCount <= 1 && quitFn != nil {
			go func() {
				time.Sleep(1200 * time.Millisecond)
				quitFn()
			}()
		}
	}
}

func (e *DownloadEngineService) updateAndEmitStatus(
	task *activeTask,
	statusText string,
	transferRate, timeLeftSec int64,
	chunkSnaps []models.ChunkProgress,
) {
	task.mu.Lock()
	task.download.StatusText = statusText
	task.download.TransferRate = transferRate
	task.download.TimeLeftSec = timeLeftSec
	dlCopy := *task.download
	task.mu.Unlock()
	e.emitProgressSnapshot(&dlCopy, chunkSnaps)
}

func (e *DownloadEngineService) finalizeWithAudioMux(
	ctx context.Context,
	task *activeTask,
	targetFile *TargetFile,
	chunkSnaps []models.ChunkProgress,
) error {
	dl := task.download
	videoTempPath := targetFile.TempPath
	if err := targetFile.Close(); err != nil {
		return fmt.Errorf("close video temp file: %w", err)
	}

	audioTempPath := dl.SavePath + ".audio.m4a"
	muxedTempPath := dl.SavePath + ".muxed.mp4"

	e.updateAndEmitStatus(task, "Downloading audio track...", 0, -1, chunkSnaps)

	if err := e.downloadAudioTrack(ctx, task, audioTempPath, chunkSnaps); err != nil {
		if isYouTubeAuthExpiredErr(dl.AudioURL, err) {
			e.updateAndEmitStatus(task, "Refreshing YouTube audio link...", 0, -1, chunkSnaps)
			if _, ok := e.refreshYouTubeStreamURL(ctx, dl, dl.FinalURL, true); ok {
				_ = os.Remove(audioTempPath)
				if retryErr := e.downloadAudioTrack(ctx, task, audioTempPath, chunkSnaps); retryErr == nil {
					goto mergeAudio
				} else {
					err = retryErr
				}
			}
		}
		_ = os.Remove(audioTempPath)
		return fmt.Errorf("download audio track: %w", err)
	}

mergeAudio:
	e.updateAndEmitStatus(task, "Merging video & audio...", 0, -1, chunkSnaps)

	if err := e.mp4Muxer.Mux(videoTempPath, audioTempPath, muxedTempPath); err != nil {
		_ = os.Remove(audioTempPath)
		_ = os.Remove(muxedTempPath)
		return fmt.Errorf("merge video and audio: %w", err)
	}

	_ = os.Remove(videoTempPath)
	_ = os.Remove(audioTempPath)

	if _, err := os.Stat(dl.SavePath); err == nil {
		_ = os.Remove(dl.SavePath)
	}
	if err := os.Rename(muxedTempPath, dl.SavePath); err != nil {
		return fmt.Errorf("finalize merged mp4: %w", err)
	}

	if info, err := os.Stat(dl.SavePath); err == nil {
		task.mu.Lock()
		dl.TotalSize = info.Size()
		task.mu.Unlock()
	}
	return nil
}

func (e *DownloadEngineService) downloadAudioTrack(
	ctx context.Context,
	task *activeTask,
	destPath string,
	videoChunks []models.ChunkProgress,
) error {
	dl := task.download
	audioSize := dl.AudioSize
	resumeCapable := audioSize > 0
	if audioSize <= 0 {
		probeCtx, cancelProbe := context.WithTimeout(ctx, 15*time.Second)
		probe, err := e.doRangeProbe(probeCtx, dl.AudioURL, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer)
		cancelProbe()
		if err == nil && probe != nil && probe.FileSize > 0 {
			audioSize = probe.FileSize
			resumeCapable = probe.ResumeCapable
		}
	}

	// Fast multi-threaded HTTP Range download for the audio track (prevents GoogleVideo throttling/stalls)
	if resumeCapable && audioSize > 0 {
		err := e.downloadAudioSegmented(ctx, task, destPath, audioSize, videoChunks)
		if err == nil {
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if !errors.Is(err, ErrRangeNotSupported) {
			return err
		}
	}

	// Single-stream fallback with read-stall watchdog
	reqCtx, cancelReq := context.WithCancel(ctx)
	defer cancelReq()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, dl.AudioURL, nil)
	if err != nil {
		return err
	}
	applyRequestHeaders(req, dl.Headers, dl.Cookies, dl.UserAgent, dl.Referer)

	resp, err := e.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("audio stream HTTP %d", resp.StatusCode)
	}

	out, err := os.Create(destPath)
	if err != nil {
		return err
	}
	defer out.Close()

	var written int64
	lastTick := time.Now()
	var lastBytes int64
	buf := make([]byte, 32*1024)

	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		capSize := e.speedLimiter.MaxReadSize(dl.ID, len(buf))
		stallTimer := time.AfterFunc(30*time.Second, cancelReq)
		n, rerr := resp.Body.Read(buf[:capSize])
		stallTimer.Stop()

		if n > 0 {
			if err := e.speedLimiter.Wait(ctx, dl.ID, n); err != nil {
				return err
			}
			if _, werr := out.Write(buf[:n]); werr != nil {
				return werr
			}
			written += int64(n)
			if elapsed := time.Since(lastTick).Seconds(); elapsed >= 0.3 {
				rate := int64(float64(written-lastBytes) / elapsed)
				var statusText string
				var eta int64 = -1
				if audioSize > 0 {
					pct := (float64(written) / float64(audioSize)) * 100
					if pct > 100 {
						pct = 100
					}
					statusText = fmt.Sprintf("Downloading audio track (%.0f%%)...", pct)
					eta = utils.CalculateETA(audioSize, written, rate)
				} else {
					statusText = fmt.Sprintf("Downloading audio track (%s)...", utils.FormatBytes(written))
				}
				lastBytes = written
				lastTick = time.Now()
				e.updateAndEmitStatus(task, statusText, rate, eta, videoChunks)
			}
		}
		if rerr == io.EOF {
			return out.Sync()
		}
		if rerr != nil {
			return rerr
		}
	}
}

func (e *DownloadEngineService) downloadAudioSegmented(
	ctx context.Context,
	task *activeTask,
	destPath string,
	audioSize int64,
	videoChunks []models.ChunkProgress,
) error {
	dl := task.download
	if err := os.MkdirAll(filepath.Dir(destPath), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(destPath, os.O_CREATE|os.O_RDWR|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if err := f.Truncate(audioSize); err != nil {
		_ = f.Close()
		return err
	}
	target := &TargetFile{
		file:      f,
		FinalPath: destPath,
		TempPath:  destPath,
	}

	numChunks := 4
	if maxBySize := int(audioSize / (256 * 1024)); maxBySize < numChunks {
		numChunks = maxBySize
	}
	if numChunks < 1 {
		numChunks = 1
	}

	liveChunks := make([]*LiveChunk, numChunks)
	partSize := audioSize / int64(numChunks)
	for i := 0; i < numChunks; i++ {
		start := int64(i) * partSize
		end := start + partSize - 1
		if i == numChunks-1 {
			end = audioSize - 1
		}
		liveChunks[i] = NewLiveChunk(models.Chunk{
			DownloadID: dl.ID,
			Index:      i + 1,
			StartByte:  start,
			EndByte:    end,
			Status:     models.ChunkPending,
			Info:       "Pending",
		})
	}

	settings, _ := e.settingRepo.LoadAppSettings()
	workerCtx, cancelWorkers := context.WithCancel(ctx)
	defer cancelWorkers()

	stopTicker := make(chan struct{})
	tickerDone := make(chan struct{})
	go func() {
		defer close(tickerDone)
		ticker := time.NewTicker(300 * time.Millisecond)
		defer ticker.Stop()
		var lastBytes int64
		lastTime := time.Now()
		for {
			select {
			case <-stopTicker:
				return
			case now := <-ticker.C:
				_, dlAudio := snapshotChunks(liveChunks)
				elapsed := now.Sub(lastTime).Seconds()
				var rate int64
				if elapsed > 0 {
					rate = int64(float64(dlAudio-lastBytes) / elapsed)
					lastBytes = dlAudio
					lastTime = now
				}
				pct := (float64(dlAudio) / float64(audioSize)) * 100
				if pct > 100 {
					pct = 100
				}
				eta := utils.CalculateETA(audioSize, dlAudio, rate)
				statusText := fmt.Sprintf("Downloading audio track (%.0f%%)...", pct)
				e.updateAndEmitStatus(task, statusText, rate, eta, videoChunks)
			}
		}
	}()

	errCh := make(chan error, numChunks)
	var wg sync.WaitGroup
	for _, lc := range liveChunks {
		wg.Add(1)
		go func(c *LiveChunk) {
			defer wg.Done()
			err := e.worker.Execute(workerCtx, ChunkWorkParams{
				DownloadID:    dl.ID,
				URL:           dl.AudioURL,
				ResumeCapable: true,
				Headers:       dl.Headers,
				Cookies:       dl.Cookies,
				UserAgent:     dl.UserAgent,
				Referer:       dl.Referer,
				Target:        target,
				Chunk:         c,
				MaxRetries:    settings.MaxRetries,
				RetryDelay:    time.Duration(e.dlCfg.RetryDelaySeconds) * time.Second,
				BufferSize:    e.dlCfg.BufferSizeBytes,
				TotalChunks:   numChunks,
			})
			if err != nil {
				errCh <- err
				if !errors.Is(err, context.Canceled) {
					cancelWorkers()
				}
			}
		}(lc)
	}

	wg.Wait()
	close(errCh)
	close(stopTicker)
	<-tickerDone

	if err := target.Close(); err != nil {
		return err
	}
	for err := range errCh {
		if err != nil {
			return err
		}
	}
	return nil
}

// StopDownload pauses an active download and waits until chunk progress is safely persisted.
func (e *DownloadEngineService) StopDownload(id string) error {
	e.mu.RLock()
	task, ok := e.active[id]
	e.mu.RUnlock()

	if !ok {
		dl, err := e.downloadRepo.FindByID(id)
		if err != nil || dl == nil {
			return err
		}
		if dl.Status == models.StatusQueued || dl.Status == models.StatusConnecting || dl.Status == models.StatusDownloading {
			dl.Status = models.StatusPaused
			dl.StatusText = "Paused"
			dl.TransferRate = 0
			dl.TimeLeftSec = -1
			_ = e.downloadRepo.Update(dl)
			e.events.Emit("download:updated", dl)
		}
		return nil
	}

	task.cancel()
	<-task.done
	return nil
}

// StopAll pauses every active download concurrently.
func (e *DownloadEngineService) StopAll() error {
	e.mu.RLock()
	tasks := make([]*activeTask, 0, len(e.active))
	for _, t := range e.active {
		tasks = append(tasks, t)
	}
	e.mu.RUnlock()

	for _, t := range tasks {
		t.cancel()
	}
	for _, t := range tasks {
		<-t.done
	}
	return nil
}

// DeleteDownload stops an item if active, removes it from SQLite, and cleans up files.
func (e *DownloadEngineService) DeleteDownload(id string, deleteFromDisk bool) error {
	_ = e.StopDownload(id)

	dl, err := e.downloadRepo.FindByID(id)
	if err != nil {
		return err
	}
	if dl != nil {
		_ = e.assembler.CleanupTemp(dl.SavePath)
		_ = os.RemoveAll(dl.SavePath + ".hls_parts")
		_ = os.Remove(dl.SavePath + ".audio.m4a")
		_ = os.Remove(dl.SavePath + ".muxed.mp4")
		if deleteFromDisk && dl.SavePath != "" {
			_ = os.Remove(dl.SavePath)
		}
	}

	e.speedLimiter.RemoveDownloadLimit(id)
	if err := e.downloadRepo.Delete(id); err != nil {
		return err
	}
	e.events.Emit("download:removed", map[string]string{"id": id})
	return nil
}

// DeleteCompleted removes all completed records from the database (keeps finished files on disk).
func (e *DownloadEngineService) DeleteCompleted() (int64, error) {
	n, err := e.downloadRepo.DeleteCompleted()
	if err != nil {
		return 0, err
	}
	e.events.Emit("download:bulk_updated", map[string]any{"deletedCompleted": n})
	return n, nil
}

// GetLiveSnapshot returns real-time progress and per-connection chunks for any download ID.
func (e *DownloadEngineService) GetLiveSnapshot(id string) (*models.ProgressSnapshot, error) {
	e.mu.RLock()
	task, ok := e.active[id]
	e.mu.RUnlock()

	if ok {
		task.mu.RLock()
		dl := *task.download
		liveChunks := task.chunks
		task.mu.RUnlock()
		chunkSnaps, _ := snapshotChunks(liveChunks)
		return &models.ProgressSnapshot{
			DownloadID:    dl.ID,
			Status:        dl.Status,
			StatusText:    dl.StatusText,
			TotalSize:     dl.TotalSize,
			Downloaded:    dl.Downloaded,
			Progress:      dl.ComputeProgress(),
			TransferRate:  dl.TransferRate,
			TimeLeftSec:   dl.TimeLeftSec,
			ResumeCapable: dl.ResumeCapable,
			SpeedLimitBPS: dl.SpeedLimitBPS,
			ErrorMessage:  dl.ErrorMessage,
			Chunks:        chunkSnaps,
		}, nil
	}

	dl, err := e.downloadRepo.FindByID(id)
	if err != nil || dl == nil {
		return nil, err
	}

	chunks, _ := e.chunkRepo.FindByDownloadID(id)
	snaps := make([]models.ChunkProgress, len(chunks))
	for i, c := range chunks {
		total := c.TotalBytes()
		var pct float64
		if c.Status == models.ChunkCompleted || dl.Status == models.StatusCompleted {
			pct = 100
		} else if total > 0 {
			pct = (float64(c.Downloaded) / float64(total)) * 100
		}
		snaps[i] = models.ChunkProgress{
			Index:      c.Index,
			StartByte:  c.StartByte,
			EndByte:    c.EndByte,
			Downloaded: c.Downloaded,
			TotalBytes: total,
			Progress:   pct,
			Status:     c.Status,
			Info:       c.Info,
		}
	}

	return &models.ProgressSnapshot{
		DownloadID:    dl.ID,
		Status:        dl.Status,
		StatusText:    dl.StatusText,
		TotalSize:     dl.TotalSize,
		Downloaded:    dl.Downloaded,
		Progress:      dl.ComputeProgress(),
		TransferRate:  dl.TransferRate,
		TimeLeftSec:   dl.TimeLeftSec,
		ResumeCapable: dl.ResumeCapable,
		SpeedLimitBPS: dl.SpeedLimitBPS,
		ErrorMessage:  dl.ErrorMessage,
		Chunks:        snaps,
	}, nil
}

// SetDownloadSpeedLimit updates a download's real-time speed limit in bytes/sec (0 = unlimited).
func (e *DownloadEngineService) SetDownloadSpeedLimit(id string, limitBPS int64) error {
	if limitBPS < 0 {
		limitBPS = 0
	}
	if err := e.downloadRepo.UpdateSpeedLimit(id, limitBPS); err != nil {
		return err
	}
	e.speedLimiter.SetDownloadLimit(id, limitBPS)

	e.mu.RLock()
	if task, ok := e.active[id]; ok {
		task.mu.Lock()
		task.download.SpeedLimitBPS = limitBPS
		task.mu.Unlock()
	}
	e.mu.RUnlock()

	if dl, err := e.downloadRepo.FindByID(id); err == nil && dl != nil {
		e.events.Emit("download:updated", dl)
	}
	return nil
}

// SetCompletionAction updates the "Options on completion" flags for a download.
func (e *DownloadEngineService) SetCompletionAction(id string, action models.CompletionAction) error {
	if err := e.downloadRepo.UpdateCompletionAction(id, action); err != nil {
		return err
	}
	e.mu.RLock()
	if task, ok := e.active[id]; ok {
		task.mu.Lock()
		task.download.CompletionAction = action
		task.mu.Unlock()
	}
	e.mu.RUnlock()
	return nil
}

// ActiveCount returns the number of currently downloading items.
func (e *DownloadEngineService) ActiveCount() int {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return len(e.active)
}

// ActiveCountInQueue returns active downloads belonging to a specific queue.
func (e *DownloadEngineService) ActiveCountInQueue(queueName string) int {
	e.mu.RLock()
	defer e.mu.RUnlock()
	cnt := 0
	for _, t := range e.active {
		if t.download.QueueName == queueName {
			cnt++
		}
	}
	return cnt
}

// TotalTransferRate returns the aggregate download speed across all active tasks.
func (e *DownloadEngineService) TotalTransferRate() int64 {
	e.mu.RLock()
	defer e.mu.RUnlock()
	var sum int64
	for _, t := range e.active {
		t.mu.RLock()
		sum += t.speedBPS
		t.mu.RUnlock()
	}
	return sum
}

// Shutdown pauses all active downloads and ensures chunk progress is flushed to SQLite.
func (e *DownloadEngineService) Shutdown() {
	if e.bgCancel != nil {
		e.bgCancel()
	}
	_ = e.StopAll()
}

// PrewarmYouTube resolves a YouTube video's yt-dlp streams asynchronously in the background
// (singleflight deduplicated per videoID) so starting the download later is instantaneous.
func (e *DownloadEngineService) PrewarmYouTube(sourceURL, videoID, cookies string) {
	if videoID == "" || e.mediaExtractor == nil || e.bgCtx == nil || e.bgCtx.Err() != nil {
		return
	}
	canonical := sourceURL
	if canonical == "" {
		canonical = "https://www.youtube.com/watch?v=" + videoID
	}

	e.ytResolvedMu.Lock()
	if e.ytResolvedMap == nil {
		e.ytResolvedMap = make(map[string]*ytResolvedEntry)
	}
	now := time.Now()
	if existing, ok := e.ytResolvedMap[videoID]; ok && existing != nil {
		select {
		case <-existing.done:
			if existing.err == nil && existing.info != nil && now.Before(existing.expiresAt) {
				e.ytResolvedMu.Unlock()
				return
			}
		default:
			// Already resolving in background
			e.ytResolvedMu.Unlock()
			return
		}
	}
	if len(e.ytResolvedMap) > 64 {
		for k, v := range e.ytResolvedMap {
			select {
			case <-v.done:
				if now.After(v.expiresAt) {
					delete(e.ytResolvedMap, k)
				}
			default:
			}
		}
	}
	entry := &ytResolvedEntry{done: make(chan struct{})}
	e.ytResolvedMap[videoID] = entry
	e.ytResolvedMu.Unlock()

	go func() {
		pCtx, cancel := context.WithTimeout(e.bgCtx, 45*time.Second)
		defer cancel()
		info, err := e.mediaExtractor.ExtractYouTube(pCtx, canonical, videoID, cookies)

		e.ytResolvedMu.Lock()
		if err == nil && info != nil && len(info.Formats) > 0 {
			entry.info = info
			entry.expiresAt = time.Now().Add(10 * time.Minute)
		} else {
			if err == nil {
				err = fmt.Errorf("yt-dlp returned no formats")
			}
			entry.err = err
			if e.ytResolvedMap[videoID] == entry {
				delete(e.ytResolvedMap, videoID)
			}
		}
		e.ytResolvedMu.Unlock()
		close(entry.done)
	}()
}

// PrewarmYouTubeFromRequest detects whether a pending Download File Info request points to
// YouTube and starts warming its yt-dlp stream URLs while the user reviews the modal.
func (e *DownloadEngineService) PrewarmYouTubeFromRequest(req models.AddDownloadRequest) {
	if e.mediaExtractor == nil {
		return
	}
	var sourceURL, videoID string
	if id, ok := e.mediaExtractor.IsYouTubeURL(req.SourceURL); ok && id != "" {
		sourceURL, videoID = req.SourceURL, id
	} else if id, ok := e.mediaExtractor.IsYouTubeURL(req.URL); ok && id != "" {
		sourceURL, videoID = req.URL, id
	} else if strings.Contains(strings.ToLower(req.URL), "googlevideo.com") {
		if id, ok := e.mediaExtractor.IsYouTubeURL(req.Referer); ok && id != "" {
			sourceURL, videoID = req.Referer, id
		} else if ref, found := e.lookupYouTubePreview(req.URL); found {
			sourceURL, videoID = ref.sourceURL, ref.videoID
		}
	}
	if videoID != "" {
		e.PrewarmYouTube(sourceURL, videoID, req.Cookies)
	}
}

func (e *DownloadEngineService) cacheYouTubeResolved(videoID string, info *models.MediaInfo) {
	if videoID == "" || info == nil || len(info.Formats) == 0 {
		return
	}
	done := make(chan struct{})
	close(done)
	e.ytResolvedMu.Lock()
	if e.ytResolvedMap == nil {
		e.ytResolvedMap = make(map[string]*ytResolvedEntry)
	}
	e.ytResolvedMap[videoID] = &ytResolvedEntry{
		info:      info,
		done:      done,
		expiresAt: time.Now().Add(10 * time.Minute),
	}
	e.ytResolvedMu.Unlock()
}

func (e *DownloadEngineService) getCachedYouTubeResolved(videoID string) *models.MediaInfo {
	if videoID == "" {
		return nil
	}
	e.ytResolvedMu.Lock()
	entry := e.ytResolvedMap[videoID]
	e.ytResolvedMu.Unlock()
	if entry == nil {
		return nil
	}
	select {
	case <-entry.done:
		if entry.err == nil && entry.info != nil && time.Now().Before(entry.expiresAt) {
			return entry.info
		}
	default:
	}
	return nil
}

func (e *DownloadEngineService) resolveYouTubeCached(ctx context.Context, sourceURL, videoID, cookies string, forceRefresh bool) (*models.MediaInfo, error) {
	if videoID == "" {
		return nil, fmt.Errorf("missing YouTube video ID")
	}
	if !forceRefresh {
		e.ytResolvedMu.Lock()
		entry := e.ytResolvedMap[videoID]
		e.ytResolvedMu.Unlock()
		if entry != nil {
			select {
			case <-entry.done:
				if entry.err == nil && entry.info != nil && time.Now().Before(entry.expiresAt) {
					return entry.info, nil
				}
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
	}

	info, err := e.mediaExtractor.ExtractYouTube(ctx, sourceURL, videoID, cookies)
	if err == nil && info != nil && len(info.Formats) > 0 {
		e.cacheYouTubeResolved(videoID, info)
	}
	return info, err
}

func googleVideoIdentityKey(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil || !strings.Contains(strings.ToLower(u.Hostname()), "googlevideo.com") {
		return ""
	}
	q := u.Query()
	id := q.Get("id")
	if id == "" {
		return ""
	}
	return "gvid:" + id + "|" + q.Get("itag")
}

// recordYouTubePreview maps short-lived InnerTube preview stream URLs back to their canonical
// YouTube video ID and selected format so AddDownload can always re-resolve through yt-dlp even
// when an older browser extension omits sourceUrl or truncates Referer to https://www.youtube.com/.
func (e *DownloadEngineService) recordYouTubePreview(videoID, sourceURL string, info *models.MediaInfo) {
	if videoID == "" || info == nil || len(info.Formats) == 0 {
		return
	}
	now := time.Now()
	exp := now.Add(30 * time.Minute)
	canonical := sourceURL
	if canonical == "" {
		canonical = "https://www.youtube.com/watch?v=" + videoID
	}

	e.ytPreviewMu.Lock()
	defer e.ytPreviewMu.Unlock()

	if e.ytPreviewMap == nil {
		e.ytPreviewMap = make(map[string]ytPreviewRef)
	}
	if len(e.ytPreviewMap) > 500 {
		for k, v := range e.ytPreviewMap {
			if now.After(v.expiresAt) {
				delete(e.ytPreviewMap, k)
			}
		}
	}

	isYTDlp := info.Extractor == "ytdlp"
	for _, f := range info.Formats {
		if f.URL == "" {
			continue
		}
		ref := ytPreviewRef{
			sourceURL: canonical,
			videoID:   videoID,
			formatID:  f.ID,
			quality:   f.Quality,
			fromYtDlp: isYTDlp || strings.HasPrefix(f.ID, "ytdlp-"),
			expiresAt: exp,
		}
		e.ytPreviewMap[f.URL] = ref
		if idKey := googleVideoIdentityKey(f.URL); idKey != "" {
			e.ytPreviewMap[idKey] = ref
		}
	}
}

func (e *DownloadEngineService) lookupYouTubePreview(rawURL string) (ytPreviewRef, bool) {
	if rawURL == "" {
		return ytPreviewRef{}, false
	}
	now := time.Now()
	e.ytPreviewMu.RLock()
	defer e.ytPreviewMu.RUnlock()

	if ref, ok := e.ytPreviewMap[rawURL]; ok && now.Before(ref.expiresAt) {
		return ref, true
	}
	if idKey := googleVideoIdentityKey(rawURL); idKey != "" {
		if ref, ok := e.ytPreviewMap[idKey]; ok && now.Before(ref.expiresAt) {
			return ref, true
		}
	}
	return ytPreviewRef{}, false
}
