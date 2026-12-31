package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	defaultGitHubReleaseAPI = "https://api.github.com/repos/fnarf26/NGUN-X/releases/latest"
	defaultGitHubWebBase    = "https://github.com/fnarf26/NGUN-X"
)

var reExpandedAssetHref = regexp.MustCompile(`href="(/[^"]+/releases/download/[^"]+)"`)

// UpdateCheckResult describes the latest GitHub Release compared with the running NGUN-X version.
type UpdateCheckResult struct {
	CurrentVersion string `json:"currentVersion"`
	LatestVersion  string `json:"latestVersion"`
	HasUpdate      bool   `json:"hasUpdate"`
	ReleaseName    string `json:"releaseName"`
	ReleaseNotes   string `json:"releaseNotes"`
	ReleaseURL     string `json:"releaseUrl"`
	AssetName      string `json:"assetName"`
	AssetURL       string `json:"assetUrl"`
	AssetSize      int64  `json:"assetSize"`
	PublishedAt    string `json:"publishedAt"`
}

// UpdateDownloadState tracks real-time progress for downloading and installing a release update.
type UpdateDownloadState struct {
	Status        string  `json:"status"` // idle | downloading | ready | installing | error
	LatestVersion string  `json:"latestVersion"`
	AssetName     string  `json:"assetName"`
	FilePath      string  `json:"filePath"`
	Downloaded    int64   `json:"downloaded"`
	TotalSize     int64   `json:"totalSize"`
	Progress      float64 `json:"progress"`
	TransferRate  int64   `json:"transferRate"`
	ErrorMessage  string  `json:"errorMessage,omitempty"`
}

type githubReleaseAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
	Size               int64  `json:"size"`
}

type githubReleaseDoc struct {
	TagName     string               `json:"tag_name"`
	Name        string               `json:"name"`
	Body        string               `json:"body"`
	HTMLURL     string               `json:"html_url"`
	PublishedAt string               `json:"published_at"`
	Assets      []githubReleaseAsset `json:"assets"`
}

// UpdateService checks GitHub Releases, downloads platform installers with live GUI progress,
// and launches in-place update installation.
type UpdateService struct {
	currentVersion string
	dataDir        string
	apiURL         string
	webBaseURL     string
	httpClient     *http.Client
	events         *EventBus

	mu            sync.RWMutex
	lastCheck     *UpdateCheckResult
	state         UpdateDownloadState
	cancelDL      context.CancelFunc
	onQuitRequest func()
}

// NewUpdateService initializes the GitHub Releases auto-updater service.
func NewUpdateService(currentVersion, dataDir string, events *EventBus) *UpdateService {
	return &UpdateService{
		currentVersion: strings.TrimSpace(currentVersion),
		dataDir:        dataDir,
		apiURL:         defaultGitHubReleaseAPI,
		webBaseURL:     defaultGitHubWebBase,
		httpClient:     &http.Client{Timeout: 0},
		events:         events,
		state:          UpdateDownloadState{Status: "idle"},
	}
}

// CurrentVersion returns the running NGUN-X semantic version string.
func (s *UpdateService) CurrentVersion() string {
	return s.currentVersion
}

// SetOnQuitRequest registers the callback that gracefully closes NGUN-X so the installer can replace binaries.
func (s *UpdateService) SetOnQuitRequest(fn func()) {
	s.mu.Lock()
	s.onQuitRequest = fn
	s.mu.Unlock()
}

// Status returns a snapshot of the current update download/install state.
func (s *UpdateService) Status() UpdateDownloadState {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state
}

// CheckForUpdate queries GitHub's latest release API and compares versions cleanly.
func (s *UpdateService) CheckForUpdate(ctx context.Context) (*UpdateCheckResult, error) {
	reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, s.apiURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "NGUN-X/"+s.currentVersion)

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("gagal terhubung ke GitHub Releases: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return &UpdateCheckResult{
			CurrentVersion: normalizeVersion(s.currentVersion),
			LatestVersion:  normalizeVersion(s.currentVersion),
			HasUpdate:      false,
		}, nil
	}
	// On GitHub API rate limit (HTTP 403/429 on shared CGNAT/WARP IPs) or server error,
	// seamlessly fall back to GitHub's rate-limit-free web release redirect + expanded_assets.
	if resp.StatusCode >= 400 {
		if webRes, webErr := s.checkViaGitHubWeb(reqCtx); webErr == nil && webRes != nil {
			s.mu.Lock()
			s.lastCheck = webRes
			s.mu.Unlock()
			return webRes, nil
		}
		return nil, fmt.Errorf("GitHub API mengembalikan HTTP %d", resp.StatusCode)
	}

	var doc githubReleaseDoc
	if err := json.NewDecoder(resp.Body).Decode(&doc); err != nil {
		return nil, fmt.Errorf("gagal membaca data rilis GitHub: %w", err)
	}

	latestVer := normalizeVersion(doc.TagName)
	currentVer := normalizeVersion(s.currentVersion)
	hasUpdate := CompareVersions(currentVer, latestVer) < 0

	asset := selectPlatformAsset(doc.Assets, runtime.GOOS, runtime.GOARCH)

	result := &UpdateCheckResult{
		CurrentVersion: currentVer,
		LatestVersion:  latestVer,
		HasUpdate:      hasUpdate,
		ReleaseName:    strings.TrimSpace(doc.Name),
		ReleaseNotes:   strings.TrimSpace(doc.Body),
		ReleaseURL:     doc.HTMLURL,
		PublishedAt:    doc.PublishedAt,
	}
	if asset != nil {
		result.AssetName = asset.Name
		result.AssetURL = asset.BrowserDownloadURL
		result.AssetSize = asset.Size
	}

	s.mu.Lock()
	s.lastCheck = result
	s.mu.Unlock()

	return result, nil
}

// checkViaGitHubWeb resolves the latest release tag via github.com/<owner>/<repo>/releases/latest
// redirect (no 60 req/hr API rate limit) and discovers downloadable assets via expanded_assets.
func (s *UpdateService) checkViaGitHubWeb(ctx context.Context) (*UpdateCheckResult, error) {
	base := strings.TrimRight(s.webBaseURL, "/")
	if base == "" {
		base = defaultGitHubWebBase
	}

	// Don't auto-follow redirects so we can read Location: .../releases/tag/vX.Y.Z in 1 fast hop
	noRedirectClient := &http.Client{
		Transport: s.httpClient.Transport,
		Timeout:   12 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodHead, base+"/releases/latest", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "NGUN-X/"+s.currentVersion)

	resp, err := noRedirectClient.Do(req)
	if err != nil {
		return nil, err
	}
	_ = resp.Body.Close()

	loc := resp.Header.Get("Location")
	tag := ""
	if idx := strings.LastIndex(loc, "/tag/"); idx >= 0 {
		tag = strings.TrimSpace(loc[idx+len("/tag/"):])
		if q := strings.IndexAny(tag, "?#"); q >= 0 {
			tag = tag[:q]
		}
	}
	if tag == "" {
		return nil, fmt.Errorf("gagal membaca tag rilis terbaru dari GitHub")
	}

	latestVer := normalizeVersion(tag)
	currentVer := normalizeVersion(s.currentVersion)
	hasUpdate := CompareVersions(currentVer, latestVer) < 0

	result := &UpdateCheckResult{
		CurrentVersion: currentVer,
		LatestVersion:  latestVer,
		HasUpdate:      hasUpdate,
		ReleaseName:    "NGUN-X " + tag,
		ReleaseURL:     base + "/releases/tag/" + tag,
	}
	if !hasUpdate {
		return result, nil
	}

	// Fetch expanded_assets HTML to discover exact download URLs
	origin := "https://github.com"
	if u, err := url.Parse(base); err == nil && u.Scheme != "" && u.Host != "" {
		origin = u.Scheme + "://" + u.Host
	}

	aReq, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/releases/expanded_assets/"+url.PathEscape(tag), nil)
	if err == nil {
		aReq.Header.Set("User-Agent", "NGUN-X/"+s.currentVersion)
		if aResp, aErr := s.httpClient.Do(aReq); aErr == nil {
			bodyBytes, _ := io.ReadAll(io.LimitReader(aResp.Body, 512*1024))
			_ = aResp.Body.Close()
			if aResp.StatusCode == http.StatusOK {
				matches := reExpandedAssetHref.FindAllStringSubmatch(string(bodyBytes), -1)
				assets := make([]githubReleaseAsset, 0, len(matches))
				seen := make(map[string]bool)
				for _, m := range matches {
					href := m[1]
					if seen[href] {
						continue
					}
					seen[href] = true
					name := filepath.Base(href)
					if unesc, uErr := url.PathUnescape(name); uErr == nil {
						name = unesc
					}
					assets = append(assets, githubReleaseAsset{
						Name:               name,
						BrowserDownloadURL: origin + href,
					})
				}
				if picked := selectPlatformAsset(assets, runtime.GOOS, runtime.GOARCH); picked != nil {
					result.AssetName = picked.Name
					result.AssetURL = picked.BrowserDownloadURL
				}
			}
		}
	}

	// Best-effort HEAD to populate AssetSize
	if result.AssetURL != "" && result.AssetSize <= 0 {
		hCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
		if hReq, hErr := http.NewRequestWithContext(hCtx, http.MethodHead, result.AssetURL, nil); hErr == nil {
			hReq.Header.Set("User-Agent", "NGUN-X/"+s.currentVersion)
			if hResp, dErr := s.httpClient.Do(hReq); dErr == nil {
				if hResp.ContentLength > 0 {
					result.AssetSize = hResp.ContentLength
				}
				_ = hResp.Body.Close()
			}
		}
		cancel()
	}

	return result, nil
}

// StartDownload begins downloading the latest release asset in the background and broadcasts progress events.
func (s *UpdateService) StartDownload() (UpdateDownloadState, error) {
	s.mu.Lock()
	if s.state.Status == "downloading" {
		st := s.state
		s.mu.Unlock()
		return st, nil
	}
	check := s.lastCheck
	s.mu.Unlock()

	if check == nil || !check.HasUpdate {
		var err error
		check, err = s.CheckForUpdate(context.Background())
		if err != nil {
			return s.Status(), err
		}
	}
	if !check.HasUpdate {
		return s.Status(), fmt.Errorf("aplikasi sudah menggunakan versi terbaru (%s)", check.CurrentVersion)
	}
	if check.AssetURL == "" || check.AssetName == "" {
		return s.Status(), fmt.Errorf("file rilis untuk %s/%s belum tersedia di GitHub Release %s", runtime.GOOS, runtime.GOARCH, check.LatestVersion)
	}

	updatesDir := filepath.Join(s.dataDir, "updates")
	if err := os.MkdirAll(updatesDir, 0o755); err != nil {
		return s.Status(), fmt.Errorf("buat folder update: %w", err)
	}
	finalPath := filepath.Join(updatesDir, filepath.Base(check.AssetName))

	// If already downloaded completely on disk, mark ready immediately
	if info, err := os.Stat(finalPath); err == nil && !info.IsDir() && check.AssetSize > 0 && info.Size() == check.AssetSize {
		readyState := UpdateDownloadState{
			Status:        "ready",
			LatestVersion: check.LatestVersion,
			AssetName:     check.AssetName,
			FilePath:      finalPath,
			Downloaded:    info.Size(),
			TotalSize:     info.Size(),
			Progress:      100,
			TransferRate:  0,
		}
		s.setStateAndEmit(readyState)
		return readyState, nil
	}

	ctx, cancel := context.WithCancel(context.Background())
	initState := UpdateDownloadState{
		Status:        "downloading",
		LatestVersion: check.LatestVersion,
		AssetName:     check.AssetName,
		FilePath:      finalPath,
		Downloaded:    0,
		TotalSize:     check.AssetSize,
		Progress:      0,
		TransferRate:  0,
	}

	s.mu.Lock()
	s.cancelDL = cancel
	s.state = initState
	s.mu.Unlock()
	s.emitProgress(initState)

	go s.runDownload(ctx, check, finalPath)
	return initState, nil
}

// CancelDownload aborts any active update download and resets status to idle.
func (s *UpdateService) CancelDownload() {
	s.mu.Lock()
	cancel := s.cancelDL
	s.cancelDL = nil
	s.state = UpdateDownloadState{Status: "idle"}
	st := s.state
	s.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	s.emitProgress(st)
}

func (s *UpdateService) runDownload(ctx context.Context, check *UpdateCheckResult, finalPath string) {
	partPath := finalPath + ".part"
	defer func() {
		s.mu.Lock()
		s.cancelDL = nil
		s.mu.Unlock()
	}()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, check.AssetURL, nil)
	if err != nil {
		s.failDownload(check, err)
		return
	}
	req.Header.Set("User-Agent", "NGUN-X/"+s.currentVersion)

	resp, err := s.httpClient.Do(req)
	if err != nil {
		if errors.Is(err, context.Canceled) || ctx.Err() != nil {
			_ = os.Remove(partPath)
			return
		}
		s.failDownload(check, fmt.Errorf("unduh update gagal: %w", err))
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		s.failDownload(check, fmt.Errorf("unduh update gagal: HTTP %d", resp.StatusCode))
		return
	}

	totalSize := resp.ContentLength
	if totalSize <= 0 {
		totalSize = check.AssetSize
	}

	out, err := os.Create(partPath)
	if err != nil {
		s.failDownload(check, fmt.Errorf("buat file sementara update: %w", err))
		return
	}

	buf := make([]byte, 64*1024)
	var downloaded int64
	var lastBytes int64
	lastTick := time.Now()
	var smoothRate float64

	for {
		if ctx.Err() != nil {
			_ = out.Close()
			_ = os.Remove(partPath)
			return
		}

		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if _, wErr := out.Write(buf[:n]); wErr != nil {
				_ = out.Close()
				_ = os.Remove(partPath)
				s.failDownload(check, fmt.Errorf("tulis file update: %w", wErr))
				return
			}
			downloaded += int64(n)

			if elapsed := time.Since(lastTick).Seconds(); elapsed >= 0.18 {
				instant := float64(downloaded-lastBytes) / elapsed
				if smoothRate == 0 {
					smoothRate = instant
				} else {
					smoothRate = smoothRate*0.65 + instant*0.35
				}
				lastBytes = downloaded
				lastTick = time.Now()

				var pct float64
				if totalSize > 0 {
					pct = (float64(downloaded) / float64(totalSize)) * 100
					if pct > 100 {
						pct = 100
					}
				}

				s.setStateAndEmit(UpdateDownloadState{
					Status:        "downloading",
					LatestVersion: check.LatestVersion,
					AssetName:     check.AssetName,
					FilePath:      finalPath,
					Downloaded:    downloaded,
					TotalSize:     totalSize,
					Progress:      pct,
					TransferRate:  int64(smoothRate),
				})
			}
		}

		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			_ = out.Close()
			_ = os.Remove(partPath)
			if errors.Is(readErr, context.Canceled) || ctx.Err() != nil {
				return
			}
			s.failDownload(check, fmt.Errorf("koneksi terputus saat mengunduh update: %w", readErr))
			return
		}
	}

	if err := out.Sync(); err != nil {
		_ = out.Close()
		_ = os.Remove(partPath)
		s.failDownload(check, err)
		return
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(partPath)
		s.failDownload(check, err)
		return
	}

	_ = os.Remove(finalPath)
	if err := os.Rename(partPath, finalPath); err != nil {
		_ = os.Remove(partPath)
		s.failDownload(check, fmt.Errorf("simpan file update: %w", err))
		return
	}

	if totalSize <= 0 {
		totalSize = downloaded
	}
	s.setStateAndEmit(UpdateDownloadState{
		Status:        "ready",
		LatestVersion: check.LatestVersion,
		AssetName:     check.AssetName,
		FilePath:      finalPath,
		Downloaded:    downloaded,
		TotalSize:     totalSize,
		Progress:      100,
		TransferRate:  0,
	})
}

// InstallUpdate launches the downloaded update package and gracefully closes NGUN-X so installation succeeds cleanly.
func (s *UpdateService) InstallUpdate() error {
	s.mu.RLock()
	st := s.state
	quitFn := s.onQuitRequest
	s.mu.RUnlock()

	if st.Status != "ready" || st.FilePath == "" {
		return fmt.Errorf("belum ada file update yang siap dipasang")
	}
	if _, err := os.Stat(st.FilePath); err != nil {
		return fmt.Errorf("file update tidak ditemukan di disk: %w", err)
	}

	st.Status = "installing"
	s.setStateAndEmit(st)

	if err := launchPlatformUpdateInstaller(st.FilePath); err != nil {
		st.Status = "error"
		st.ErrorMessage = err.Error()
		s.setStateAndEmit(st)
		return err
	}

	if quitFn != nil {
		go func() {
			time.Sleep(350 * time.Millisecond)
			quitFn()
		}()
	}
	return nil
}

func (s *UpdateService) failDownload(check *UpdateCheckResult, err error) {
	s.setStateAndEmit(UpdateDownloadState{
		Status:        "error",
		LatestVersion: check.LatestVersion,
		AssetName:     check.AssetName,
		ErrorMessage:  err.Error(),
	})
}

func (s *UpdateService) setStateAndEmit(st UpdateDownloadState) {
	s.mu.Lock()
	s.state = st
	s.mu.Unlock()
	s.emitProgress(st)
}

func (s *UpdateService) emitProgress(st UpdateDownloadState) {
	if s.events != nil {
		s.events.Emit("update:progress", st)
	}
}

func normalizeVersion(v string) string {
	v = strings.TrimSpace(v)
	v = strings.TrimPrefix(v, "v")
	v = strings.TrimPrefix(v, "V")
	if v == "" {
		return "0.0.0"
	}
	return v
}

// CompareVersions compares two semantic version strings (e.g. "1.2.0" vs "1.10.0").
// Returns -1 if a < b, 0 if a == b, +1 if a > b.
func CompareVersions(a, b string) int {
	pa := parseSemverParts(a)
	pb := parseSemverParts(b)
	for i := 0; i < 3; i++ {
		if pa[i] < pb[i] {
			return -1
		}
		if pa[i] > pb[i] {
			return 1
		}
	}
	return 0
}

func parseSemverParts(v string) [3]int {
	v = normalizeVersion(v)
	if idx := strings.IndexAny(v, "-+"); idx >= 0 {
		v = v[:idx]
	}
	parts := strings.Split(v, ".")
	var out [3]int
	for i := 0; i < 3 && i < len(parts); i++ {
		n, _ := strconv.Atoi(strings.TrimSpace(parts[i]))
		out[i] = n
	}
	return out
}

func selectPlatformAsset(assets []githubReleaseAsset, goos, goarch string) *githubReleaseAsset {
	if len(assets) == 0 {
		return nil
	}
	arch := strings.ToLower(goarch)
	switch goos {
	case "windows":
		// 1. Prefer NSIS Setup installer (.exe)
		for i := range assets {
			lower := strings.ToLower(assets[i].Name)
			if strings.Contains(lower, "setup") && strings.Contains(lower, "windows") &&
				strings.Contains(lower, arch) && strings.HasSuffix(lower, ".exe") {
				return &assets[i]
			}
		}
		// 2. Fallback: portable Windows ZIP (exclude browser extension ZIPs)
		for i := range assets {
			lower := strings.ToLower(assets[i].Name)
			if strings.Contains(lower, "windows") && strings.Contains(lower, arch) &&
				!strings.Contains(lower, "extension") && strings.HasSuffix(lower, ".zip") {
				return &assets[i]
			}
		}
	case "linux":
		// 1. Prefer tar.gz portable/install.sh bundle (can update cleanly without root password)
		for i := range assets {
			lower := strings.ToLower(assets[i].Name)
			if strings.Contains(lower, "linux") && strings.Contains(lower, arch) &&
				strings.HasSuffix(lower, ".tar.gz") {
				return &assets[i]
			}
		}
		// 2. Fallback: .deb or .rpm package
		for i := range assets {
			lower := strings.ToLower(assets[i].Name)
			if strings.Contains(lower, "linux") && strings.Contains(lower, arch) &&
				(strings.HasSuffix(lower, ".deb") || strings.HasSuffix(lower, ".rpm")) {
				return &assets[i]
			}
		}
	}
	return nil
}
