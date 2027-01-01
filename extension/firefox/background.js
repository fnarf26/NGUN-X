// NGUN-X Browser Extension Background Script (Chrome MV3 + Firefox MV3 compatible)
const IS_FIREFOX = typeof browser !== 'undefined';
const ext = IS_FIREFOX ? browser : chrome;
const BRIDGE_BASE = 'http://127.0.0.1:45890';
const NATIVE_HOST_NAME = 'com.ngunx.bridge';
let wakeDesktopPromise = null;

let userPrefs = {
  captureBrowserDownloads: true,
  askBeforeDownload: true,
};
let prefsLoaded = false;

function loadUserPrefs() {
  return new Promise((resolve) => {
    try {
      const defaults = { captureBrowserDownloads: true, askBeforeDownload: true };
      if (IS_FIREFOX) {
        ext.storage.local
          .get(defaults)
          .then((res) => {
            userPrefs = {
              captureBrowserDownloads: res?.captureBrowserDownloads !== false,
              askBeforeDownload: res?.askBeforeDownload !== false,
            };
            prefsLoaded = true;
            resolve(userPrefs);
          })
          .catch(() => resolve(userPrefs));
      } else {
        ext.storage.local.get(defaults, (res) => {
          userPrefs = {
            captureBrowserDownloads: res?.captureBrowserDownloads !== false,
            askBeforeDownload: res?.askBeforeDownload !== false,
          };
          prefsLoaded = true;
          resolve(userPrefs);
        });
      }
    } catch {
      resolve(userPrefs);
    }
  });
}

loadUserPrefs();
try {
  ext.storage.onChanged.addListener((changes) => {
    if (changes.captureBrowserDownloads) {
      userPrefs.captureBrowserDownloads = changes.captureBrowserDownloads.newValue !== false;
    }
    if (changes.askBeforeDownload) {
      userPrefs.askBeforeDownload = changes.askBeforeDownload.newValue !== false;
    }
  });
} catch {
  // ignore
}

function getTabSafe(tabId) {
  return new Promise((resolve) => {
    try {
      if (IS_FIREFOX) {
        ext.tabs.get(tabId).then(resolve).catch(() => resolve(null));
      } else {
        ext.tabs.get(tabId, (tab) => {
          if (ext.runtime.lastError) resolve(null);
          else resolve(tab || null);
        });
      }
    } catch {
      resolve(null);
    }
  });
}

function sendNativeMessageSafe(hostName, payload) {
  return new Promise((resolve) => {
    if (!ext.runtime?.sendNativeMessage) {
      resolve(null);
      return;
    }
    try {
      if (IS_FIREFOX) {
        ext.runtime
          .sendNativeMessage(hostName, payload)
          .then((resp) => resolve(resp || null))
          .catch(() => resolve(null));
      } else {
        ext.runtime.sendNativeMessage(hostName, payload, (resp) => {
          if (ext.runtime.lastError) resolve(null);
          else resolve(resp || null);
        });
      }
    } catch {
      resolve(null);
    }
  });
}

// Per-tab detected media store: Map<tabId, Array<MediaItem>>
const tabMedia = new Map();
const inspectedHls = new Map();      // Map<tabId, Set<string>>
const knownHlsVariants = new Map();  // Map<tabId, Set<string>>
const tabReqHeaders = new Map();     // Map<tabId, Map<string, Record<string,string>>> (keyed by url & host)
const tabHostQuery = new Map();      // Map<tabId, Map<string, string>> (recent auth query like ?t=... per host)

const MEDIA_EXT_RE = /\.(mp4|m4v|webm|mkv|mov|avi|flv|m3u8|mpd|mp3|m4a|aac|ogg|opus|flac|wav)(?:$|[?#])/i;
const HLS_EXT_RE = /\.m3u8(?:$|[?#])/i;
const IGNORE_SEGMENT_RE = /\.(ts|m4s|cmfv|cmfa)(?:$|[?#])/i;
const IGNORE_HOST_RE = /(^|\.)googlevideo\.com$/i; // YouTube page URL itself is extracted cleanly by NGUN-X
const UI_AUDIO_NOISE_RE = /(?:\/s\/search\/audio\/|gstatic\.com\/.*\/audio\/|(?:^|\/)(?:success|open|no_input|failure|beep|click|notify|chime|ding)\.(?:mp3|ogg|wav)(?:$|[?#]))/i;

const VIDEO_PAGE_PATTERNS = [
  /^https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?.*v=|shorts\/|live\/)/i,
  /^https?:\/\/youtu\.be\/[a-zA-Z0-9_-]{11}/i,
  /^https?:\/\/(?:www\.)?vimeo\.com\/\d+/i,
  /^https?:\/\/(?:www\.)?tiktok\.com\/@[^/]+\/video\/\d+/i,
  /^https?:\/\/(?:www\.)?dailymotion\.com\/video\//i,
  /^https?:\/\/(?:www\.)?soundcloud\.com\/[^/]+\/[^/]+/i,
  /^https?:\/\/(?:www\.)?instagram\.com\/(?:reel|p|tv)\//i,
  /^https?:\/\/(?:www\.|m\.)?(?:facebook\.com\/(?:watch|.*\/videos\/|reel\/)|fb\.watch\/)/i,
  /^https?:\/\/(?:www\.)?(?:twitter\.com|x\.com)\/[^/]+\/status\/\d+/i,
  /^https?:\/\/(?:www\.)?twitch\.tv\/(?:videos\/\d+|[^/]+\/clip\/)/i,
  /^https?:\/\/(?:www\.)?bilibili\.com\/video\//i,
];

function isVideoPageUrl(url) {
  if (!url) return false;
  return VIDEO_PAGE_PATTERNS.some((re) => re.test(url));
}

function isMediaContentType(ct) {
  if (!ct) return '';
  const lower = ct.toLowerCase().split(';')[0].trim();
  if (lower === 'video/mp2t') return '';
  if (lower === 'application/vnd.apple.mpegurl' || lower === 'application/x-mpegurl' || lower === 'audio/mpegurl' || lower === 'application/mpegurl') {
    return 'hls';
  }
  if (lower === 'application/dash+xml') return 'dash';
  if (lower.startsWith('video/')) return 'video';
  if (lower.startsWith('audio/')) return 'audio';
  return '';
}

function inferExtFromType(ct, url) {
  const m = (url || '').match(MEDIA_EXT_RE);
  if (m) return m[1].toLowerCase();
  const lower = (ct || '').toLowerCase();
  if (lower.includes('mpegurl')) return 'm3u8';
  if (lower.includes('dash+xml')) return 'mpd';
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('aac')) return 'aac';
  if (lower.includes('flac')) return 'flac';
  if (lower.includes('wav')) return 'wav';
  return lower.startsWith('audio/') ? 'm4a' : 'mp4';
}

function filenameFromDispositionOrUrl(disposition, url, fallbackTitle, ext) {
  if (disposition) {
    const match = disposition.match(/filename\*?=(?:UTF-8''|["']?)([^"';\r\n]+)/i);
    if (match && match[1]) {
      try {
        return decodeURIComponent(match[1].replace(/["']/g, '').trim());
      } catch {
        return match[1].replace(/["']/g, '').trim();
      }
    }
  }
  try {
    const u = new URL(url);
    const seg = decodeURIComponent(u.pathname.split('/').pop() || '');
    if (seg && seg.includes('.') && seg.length < 180) {
      return seg;
    }
  } catch {
    // ignore
  }
  const cleanTitle = (fallbackTitle || 'ngunx_media')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim()
    .slice(0, 120);
  return `${cleanTitle || 'ngunx_media'}.${ext}`;
}

function updateBadge(tabId) {
  if (tabId < 0) return;
  const list = tabMedia.get(tabId) || [];
  const count = list.length;
  try {
    ext.action.setBadgeText({ tabId, text: count > 0 ? String(count) : '' });
    if (count > 0) {
      ext.action.setBadgeBackgroundColor({ tabId, color: '#2BA1B9' });
    }
  } catch {
    // ignore if tab already closed
  }
}

function sanitizeTitle(title) {
  return (title || 'ngunx_media')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim()
    .slice(0, 120) || 'ngunx_media';
}

function formatDurationShort(sec) {
  if (!sec || sec <= 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function parseHlsAttrs(raw) {
  const attrs = {};
  const re = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/gi;
  let m;
  while ((m = re.exec(raw)) !== null) {
    attrs[m[1].toUpperCase()] = m[3] !== undefined ? m[3] : m[2].trim();
  }
  return attrs;
}

function resolvePlaylistUri(ref, playlistUrl, fallbackQuery = '') {
  try {
    const base = new URL(playlistUrl);
    const resolved = new URL(ref, base);
    // Inherit auth query string (?t=...) from parent playlist (or host fallback) onto same-host child URIs
    if (!resolved.search && resolved.hostname === base.hostname) {
      if (base.search) {
        resolved.search = base.search;
      } else if (fallbackQuery) {
        resolved.search = fallbackQuery;
      }
    }
    return resolved.toString();
  } catch {
    return ref;
  }
}

function parseM3U8Manifest(playlistUrl, text, pageTitle, pageUrl, fallbackQuery = '') {
  if (!text || !text.trimStart().startsWith('#EXTM3U')) return null;
  const safeTitle = sanitizeTitle(pageTitle);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const variants = [];
  const audioGroups = {};
  const audioUrls = [];
  let defaultAudioUrl = '';
  let pendingAttrs = null;
  let totalDuration = 0;
  let segmentCount = 0;

  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA:')) {
      const attrs = parseHlsAttrs(line.slice('#EXT-X-MEDIA:'.length));
      if ((attrs.TYPE || '').toUpperCase() === 'AUDIO' && attrs.URI) {
        const resolvedAudio = resolvePlaylistUri(attrs.URI, playlistUrl, fallbackQuery);
        const gid = attrs['GROUP-ID'] || 'default';
        if (!audioGroups[gid] || (attrs.DEFAULT || '').toUpperCase() === 'YES') {
          audioGroups[gid] = resolvedAudio;
        }
        if (!defaultAudioUrl || (attrs.DEFAULT || '').toUpperCase() === 'YES') {
          defaultAudioUrl = resolvedAudio;
        }
        audioUrls.push(resolvedAudio);
      }
      continue;
    }
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      pendingAttrs = parseHlsAttrs(line.slice('#EXT-X-STREAM-INF:'.length));
      continue;
    }
    if (line.startsWith('#EXTINF:')) {
      const val = parseFloat(line.slice('#EXTINF:'.length).split(',')[0]);
      if (!Number.isNaN(val) && val > 0) totalDuration += val;
      continue;
    }
    if (line.startsWith('#')) continue;

    const resolvedUrl = resolvePlaylistUri(line, playlistUrl, fallbackQuery);

    if (pendingAttrs) {
      const bw = parseInt(pendingAttrs.BANDWIDTH || '0', 10) || 0;
      let height = 0;
      if (pendingAttrs.RESOLUTION) {
        const parts = pendingAttrs.RESOLUTION.toLowerCase().split('x');
        if (parts.length === 2) height = parseInt(parts[1], 10) || 0;
      }
      const quality =
        height > 0
          ? `${height}p`
          : pendingAttrs.NAME || (bw > 0 ? `${Math.round(bw / 1000)}k` : 'HLS');
      const audioGroup = pendingAttrs.AUDIO || '';
      const audioUrl = (audioGroup && audioGroups[audioGroup]) || defaultAudioUrl || '';
      variants.push({ url: resolvedUrl, audioUrl, bandwidth: bw, height, quality });
      pendingAttrs = null;
    } else {
      segmentCount++;
    }
  }

  if (variants.length > 0) {
    variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    const seen = new Set();
    const out = [];
    for (const v of variants) {
      if (seen.has(v.url)) continue;
      seen.add(v.url);
      out.push({
        id: `hls-${v.quality}-${Math.abs(v.bandwidth)}`,
        url: v.url,
        audioUrl: v.audioUrl || '',
        isHls: true,
        kind: 'video',
        ext: 'mp4',
        quality: v.quality,
        size: 0,
        fileName: `${safeTitle} [${v.quality}].mp4`,
        label: `${v.quality} MP4 (HLS Stream)`,
        referer: pageUrl || playlistUrl,
        source: 'hls-master',
        detectedAt: Date.now(),
      });
    }
    return { isMaster: true, items: out, audioUrls };
  }

  if (segmentCount > 0) {
    const qMatch = playlistUrl.match(/(2160p|1440p|1080p|720p|480p|360p|240p)/i);
    const quality = qMatch ? qMatch[1].toLowerCase() : 'HLS';
    const durStr = formatDurationShort(totalDuration);
    return {
      isMaster: false,
      items: [
        {
          id: `hls-media-${segmentCount}`,
          url: playlistUrl,
          isHls: true,
          manifestText: text.length <= 512 * 1024 ? text : '',
          kind: 'video',
          ext: 'mp4',
          quality,
          size: 0,
          durationText: durStr,
          fileName: `${safeTitle} [${quality}].mp4`,
          label: durStr ? `${quality} MP4 (${durStr})` : `${quality} MP4 (HLS Stream)`,
          referer: pageUrl || playlistUrl,
          source: 'hls-media',
          detectedAt: Date.now(),
        },
      ],
    };
  }
  return null;
}

function stripQuery(u) {
  try {
    const parsed = new URL(u);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return u;
  }
}

function ingestM3U8(tabId, playlistUrl, text, pageTitle, pageUrl) {
  if (tabId < 0 || !playlistUrl || !text) return;

  let fallbackQuery = '';
  try {
    const parsedUrl = new URL(playlistUrl);
    if (parsedUrl.search) {
      let qMap = tabHostQuery.get(tabId);
      if (!qMap) {
        qMap = new Map();
        tabHostQuery.set(tabId, qMap);
      }
      qMap.set(parsedUrl.hostname, parsedUrl.search);
    } else {
      fallbackQuery = tabHostQuery.get(tabId)?.get(parsedUrl.hostname) || '';
    }
  } catch {
    // ignore
  }

  const parsed = parseM3U8Manifest(playlistUrl, text, pageTitle, pageUrl, fallbackQuery);
  if (!parsed || !parsed.items.length) return;

  let varSet = knownHlsVariants.get(tabId);
  if (!varSet) {
    varSet = new Set();
    knownHlsVariants.set(tabId, varSet);
  }

  if (parsed.isMaster) {
    // Replace any raw unparsed placeholder for this master playlist with its resolution variants
    const existing = (tabMedia.get(tabId) || []).filter((x) => x.url !== playlistUrl);
    tabMedia.set(tabId, existing);

    if (Array.isArray(parsed.audioUrls)) {
      for (const aUrl of parsed.audioUrls) {
        varSet.add(aUrl);
        varSet.add(stripQuery(aUrl));
      }
    }

    for (let i = parsed.items.length - 1; i >= 0; i--) {
      varSet.add(parsed.items[i].url);
      varSet.add(stripQuery(parsed.items[i].url));
      addMediaForTab(tabId, parsed.items[i]);
    }
  } else {
    const mediaItem = parsed.items[0];
    const bareUrl = stripQuery(playlistUrl);
    // If this media playlist matches an already-known master variant (same path), enrich it with the real authenticated URL + manifestText + duration!
    const existingList = tabMedia.get(tabId) || [];
    const matchIdx = existingList.findIndex((x) => x.url === playlistUrl || stripQuery(x.url) === bareUrl);
    if (matchIdx >= 0 && existingList[matchIdx].source === 'hls-master') {
      existingList[matchIdx] = {
        ...existingList[matchIdx],
        url: playlistUrl, // exact authenticated URL with ?t=...
        manifestText: mediaItem.manifestText || existingList[matchIdx].manifestText || '',
        durationText: mediaItem.durationText || existingList[matchIdx].durationText || '',
        label: mediaItem.durationText
          ? `${existingList[matchIdx].quality} MP4 (${mediaItem.durationText})`
          : existingList[matchIdx].label,
      };
      tabMedia.set(tabId, existingList);
      try {
        ext.tabs.sendMessage(tabId, { type: 'NGUNX_TAB_MEDIA_UPDATED', items: existingList }).catch(() => {});
      } catch {
        // ignore
      }
      return;
    }
    if (varSet.has(playlistUrl) || varSet.has(bareUrl)) return;
    addMediaForTab(tabId, mediaItem);
  }
}

function addMediaForTab(tabId, item) {
  if (tabId < 0 || !item?.url) return;
  const list = tabMedia.get(tabId) || [];
  const idx = list.findIndex((x) => x.url === item.url);
  if (idx >= 0) {
    const prev = list[idx];
    const unchanged =
      prev.fileName === item.fileName &&
      (prev.size || 0) === (item.size || 0) &&
      prev.kind === item.kind;
    if (unchanged) return;
    list[idx] = { ...prev, ...item };
  } else {
    list.unshift(item);
    if (list.length > 25) list.length = 25;
  }
  tabMedia.set(tabId, list);
  updateBadge(tabId);

  // Notify content script in this tab so floating mini-popup updates immediately
  try {
    ext.tabs.sendMessage(tabId, { type: 'NGUNX_TAB_MEDIA_UPDATED', items: list }).catch(() => {});
  } catch {
    // ignore
  }
}

// Record browser-sent auth/referer/origin headers & query tokens per tab so NGUN-X reproduces authorized CDN requests
try {
  const beforeSendOpts = ['requestHeaders'];
  if (typeof chrome !== 'undefined' && chrome.webRequest?.OnBeforeSendHeadersOptions?.EXTRA_HEADERS) {
    beforeSendOpts.push('extraHeaders');
  }
  ext.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      if (details.tabId < 0) return;
      let parsed;
      try {
        parsed = new URL(details.url);
      } catch {
        return;
      }
      if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') return;

      if (parsed.search && /[?&](?:t|token|sig|sign|key|auth|e|expires)=/i.test(parsed.search)) {
        let qMap = tabHostQuery.get(details.tabId);
        if (!qMap) {
          qMap = new Map();
          tabHostQuery.set(details.tabId, qMap);
        }
        qMap.set(parsed.hostname, parsed.search);
      }

      const captured = {};
      for (const h of details.requestHeaders || []) {
        const lower = (h.name || '').toLowerCase();
        if (
          lower === 'authorization' ||
          lower === 'referer' ||
          lower === 'origin' ||
          (lower.startsWith('x-') && lower !== 'x-client-data' && !lower.startsWith('x-chrome-'))
        ) {
          if (h.value) captured[h.name] = h.value;
        }
      }
      if (Object.keys(captured).length > 0) {
        let hMap = tabReqHeaders.get(details.tabId);
        if (!hMap) {
          hMap = new Map();
          tabReqHeaders.set(details.tabId, hMap);
        }
        hMap.set(details.url, captured);
        hMap.set(parsed.hostname, captured);
        if (hMap.size > 200) {
          const firstKey = hMap.keys().next().value;
          hMap.delete(firstKey);
        }
      }
    },
    { urls: ['<all_urls>'] },
    beforeSendOpts
  );
} catch {
  // ignore if extraHeaders unsupported
}

// Sniff HTTP video/audio network responses across all tabs
ext.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return;
    if (details.statusCode < 200 || details.statusCode >= 300) return;

    let parsedHost = '';
    try {
      parsedHost = new URL(details.url).hostname;
    } catch {
      return;
    }
    if (IGNORE_HOST_RE.test(parsedHost)) return;
    if (parsedHost === '127.0.0.1' || parsedHost === 'localhost') return;

    const headers = details.responseHeaders || [];
    let contentType = '';
    let contentLength = 0;
    let contentRangeTotal = 0;
    let contentDisp = '';

    for (const h of headers) {
      const name = (h.name || '').toLowerCase();
      if (name === 'content-type') contentType = h.value || '';
      else if (name === 'content-length') contentLength = parseInt(h.value || '0', 10) || 0;
      else if (name === 'content-range') {
        const m = (h.value || '').match(/\/\s*(\d+)/);
        if (m) contentRangeTotal = parseInt(m[1], 10) || 0;
      } else if (name === 'content-disposition') contentDisp = h.value || '';
    }

    // For 206 Partial Content video playback, Content-Length is only the slice size;
    // use the total size from Content-Range so NGUN-X never truncates the downloaded file.
    const effectiveSize =
      contentRangeTotal > 0
        ? contentRangeTotal
        : details.statusCode === 206
        ? 0
        : contentLength;

    const kindFromCT = isMediaContentType(contentType);
    const matchesExt = MEDIA_EXT_RE.test(details.url);
    if (!kindFromCT && !matchesExt) return;
    if (IGNORE_SEGMENT_RE.test(details.url)) return;
    if (UI_AUDIO_NOISE_RE.test(details.url)) return;

    const isHls = kindFromCT === 'hls' || HLS_EXT_RE.test(details.url);

    // Skip tiny < 40 KB UI sound effects / tracking fragments for non-HLS media files
    if (!isHls && effectiveSize > 0 && effectiveSize < 40 * 1024) return;

    const mediaKind = isHls
      ? 'video'
      : kindFromCT || (/\.(mp3|m4a|aac|ogg|opus|flac|wav)/i.test(details.url) ? 'audio' : 'video');
    const extName = isHls ? 'mp4' : inferExtFromType(contentType, details.url);

    getTabSafe(details.tabId).then((tab) => {
      if (!tab) return;
      const pageTitle = tab?.title || '';
      const pageUrl = tab?.url || '';

      // On known video platforms (YouTube, etc.), ignore small UI audio clips so real video extraction is shown
      if (isVideoPageUrl(pageUrl) && !isHls && mediaKind === 'audio' && (effectiveSize === 0 || effectiveSize < 150 * 1024)) {
        return;
      }

      if (isHls) {
        let seenHls = inspectedHls.get(details.tabId);
        if (!seenHls) {
          seenHls = new Set();
          inspectedHls.set(details.tabId, seenHls);
        }
        if (seenHls.has(details.url)) return;
        seenHls.add(details.url);

        fetch(details.url, { credentials: 'include' })
          .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
          .then((txt) => {
            if (txt && txt.trimStart().startsWith('#EXTM3U')) {
              ingestM3U8(details.tabId, details.url, txt, pageTitle, pageUrl);
              return;
            }
            throw new Error('not m3u8');
          })
          .catch(() => {
            const varSet = knownHlsVariants.get(details.tabId);
            if (varSet && varSet.has(details.url)) return;
            addMediaForTab(details.tabId, {
              id: `hls-raw-${Date.now()}`,
              url: details.url,
              isHls: true,
              kind: 'video',
              ext: 'mp4',
              quality: 'HLS',
              size: 0,
              fileName: `${sanitizeTitle(pageTitle)} [HLS].mp4`,
              label: 'HLS Stream -> MP4',
              referer: pageUrl,
              source: 'network-hls',
              detectedAt: Date.now(),
            });
          });
        return;
      }

      addMediaForTab(details.tabId, {
        id: `${details.requestId}-${Date.now()}`,
        url: details.url,
        kind: mediaKind,
        ext: extName,
        size: effectiveSize,
        fileName: filenameFromDispositionOrUrl(contentDisp, details.url, pageTitle, extName),
        referer: pageUrl,
        source: 'network',
        detectedAt: Date.now(),
      });
    });
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

// Clear tab media when navigating to a new page
ext.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    tabMedia.delete(tabId);
    inspectedHls.delete(tabId);
    knownHlsVariants.delete(tabId);
    tabReqHeaders.delete(tabId);
    tabHostQuery.delete(tabId);
    updateBadge(tabId);
  }
  if ((changeInfo.url || changeInfo.status === 'complete') && tab?.url) {
    if (changeInfo.url || isVideoPageUrl(tab.url)) {
      try {
        ext.tabs.sendMessage(tabId, { type: 'NGUNX_URL_CHANGED', url: tab.url }).catch(() => {});
      } catch {
        // ignore
      }
    }
  }
});

ext.tabs.onRemoved.addListener((tabId) => {
  tabMedia.delete(tabId);
  inspectedHls.delete(tabId);
  knownHlsVariants.delete(tabId);
  tabReqHeaders.delete(tabId);
  tabHostQuery.delete(tabId);
});

async function getCookiesString(targetUrl) {
  try {
    if (!ext.cookies || !targetUrl) return '';
    let list;
    if (IS_FIREFOX) {
      list = await ext.cookies.getAll({ url: targetUrl }).catch(() => []);
    } else {
      list = await new Promise((resolve) => {
        ext.cookies.getAll({ url: targetUrl }, (cookies) => {
          if (ext.runtime.lastError || !Array.isArray(cookies)) {
            resolve([]);
            return;
          }
          resolve(cookies);
        });
      });
    }
    if (!Array.isArray(list)) return '';
    return list.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return '';
  }
}

async function checkBridgeHealth() {
  try {
    const resp = await fetch(`${BRIDGE_BASE}/api/v1/health`, { method: 'GET' });
    if (!resp.ok) return { online: false };
    const data = await resp.json();
    return { online: true, ...data };
  } catch {
    return { online: false };
  }
}

async function ensureDesktopRunning() {
  const health = await checkBridgeHealth();
  if (health.online) return true;

  if (wakeDesktopPromise) return wakeDesktopPromise;

  wakeDesktopPromise = (async () => {
    const resp = await sendNativeMessageSafe(NATIVE_HOST_NAME, { action: 'ensure_running' });
    if (resp?.ok) {
      // Wait up to ~7.5s for cold-starting NGUN-X Desktop to bind 127.0.0.1:45890
      for (let i = 0; i < 25; i++) {
        const h = await checkBridgeHealth();
        if (h.online) return true;
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    const recheck = await checkBridgeHealth();
    return Boolean(recheck.online);
  })().finally(() => {
    wakeDesktopPromise = null;
  });

  return wakeDesktopPromise;
}

async function hasLocalhostHostPermission() {
  if (!IS_FIREFOX || !ext.permissions?.contains) return true;
  try {
    return await ext.permissions.contains({ origins: ['http://127.0.0.1/*'] });
  } catch {
    return true;
  }
}

async function fetchBridge(path, init) {
  try {
    return await fetch(`${BRIDGE_BASE}${path}`, init);
  } catch (firstErr) {
    // On Firefox MV3, signed add-ons require host permissions to be enabled in about:addons -> Permissions
    const hasPerm = await hasLocalhostHostPermission();
    if (!hasPerm) {
      throw new Error(
        'Izin akses ekstensi Firefox belum diaktifkan. Buka about:addons → NGUN-X → Permissions lalu aktifkan "Access your data for all websites".'
      );
    }

    // NGUN-X Desktop is not open — auto-launch hidden background engine via Native Messaging
    const woke = await ensureDesktopRunning();
    if (!woke) {
      throw new Error('NGUN-X Desktop belum aktif. Buka aplikasi NGUN-X terlebih dahulu (127.0.0.1:45890).');
    }
    let lastErr = firstErr;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await fetch(`${BRIDGE_BASE}${path}`, init);
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      }
    }
    throw new Error(
      `Gagal terhubung ke NGUN-X Desktop (127.0.0.1:45890). Pastikan NGUN-X aktif & Localhost Bridge menyala di Options (${lastErr?.message || 'network error'}).`
    );
  }
}

async function probeMediaWithDesktop(targetUrl, pageUrl) {
  const cookies = await getCookiesString(targetUrl);
  const resp = await fetchBridge('/api/v1/probe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: targetUrl,
      cookies,
      userAgent: navigator.userAgent,
      referer: pageUrl || targetUrl,
    }),
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok) {
    throw new Error(data?.error || `HTTP ${resp.status}`);
  }
  return data;
}

async function mergeCookiesForUrls(urls) {
  const seen = new Map();
  for (const u of urls) {
    if (!u || !/^https?:\/\//i.test(u)) continue;
    const str = await getCookiesString(u);
    if (!str) continue;
    for (const part of str.split(';')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const name = trimmed.slice(0, eq).trim();
      if (!seen.has(name)) {
        seen.set(name, trimmed);
      }
    }
  }
  return Array.from(seen.values()).join('; ');
}

function extractBasename(pathStr) {
  if (!pathStr) return '';
  const norm = pathStr.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function downloadsCallSafe(method, arg) {
  return new Promise((resolve) => {
    if (!ext.downloads || typeof ext.downloads[method] !== 'function') {
      resolve(null);
      return;
    }
    try {
      if (IS_FIREFOX) {
        ext.downloads[method](arg).then(resolve).catch(() => resolve(null));
      } else {
        ext.downloads[method](arg, (res) => {
          if (ext.runtime.lastError) resolve(null);
          else resolve(res ?? true);
        });
      }
    } catch {
      resolve(null);
    }
  });
}

async function sendDownloadToDesktop(payload, tabId = -1) {
  if (!prefsLoaded) {
    await loadUserPrefs();
  }

  // Always try cookies for the actual media/download CDN host first, falling back to page host
  const cookieUrls = [payload.url];
  if (payload.cookieUrl && payload.cookieUrl !== payload.url) cookieUrls.push(payload.cookieUrl);
  if (payload.referer && !cookieUrls.includes(payload.referer)) cookieUrls.push(payload.referer);
  try {
    const h = new URL(payload.url).hostname.toLowerCase();
    if (h.endsWith('googleusercontent.com') || h.endsWith('drive.google.com') || h.includes('drive.usercontent.google.com')) {
      cookieUrls.push('https://drive.google.com/', 'https://drive.usercontent.google.com/');
    }
  } catch {
    // ignore
  }
  const cookies = (await mergeCookiesForUrls(cookieUrls)) || payload.cookies || '';

  // Attach real browser request headers (Authorization / Origin / Referer) captured for this URL/host.
  // Skip merging captured player headers for ignored hosts like googlevideo.com so YouTube downloads
  // keep their canonical watch Referer and never inherit Chrome Origin/X-Browser-* headers (which cause HTTP 403).
  const headers = { ...(payload.headers || {}) };
  let effectiveReferer = payload.referer || '';
  if (tabId >= 0) {
    const hMap = tabReqHeaders.get(tabId);
    if (hMap) {
      let host = '';
      try {
        host = new URL(payload.url).hostname;
      } catch {
        // ignore
      }
      if (!host || !IGNORE_HOST_RE.test(host)) {
        const captured = hMap.get(payload.url) || (host ? hMap.get(host) : null);
        if (captured) {
          for (const [k, v] of Object.entries(captured)) {
            if (k.toLowerCase() === 'referer') {
              if (!effectiveReferer || (v && v.length >= effectiveReferer.length)) {
                effectiveReferer = v;
              }
            } else if (!headers[k]) {
              headers[k] = v;
            }
          }
        }
      }
    }
  }

  // If URL still lacks query string and we recorded a token query for that host, inherit it
  let targetUrl = payload.url;
  if (tabId >= 0 && payload.isHls) {
    try {
      const u = new URL(targetUrl);
      if (!u.search) {
        const hostQ = tabHostQuery.get(tabId)?.get(u.hostname);
        if (hostQ) {
          u.search = hostQ;
          targetUrl = u.toString();
        }
      }
    } catch {
      // ignore
    }
  }

  const body = {
    url: targetUrl,
    sourceUrl: payload.sourceUrl || '',
    preferredFormatId: payload.preferredFormatId || '',
    preferredQuality: payload.preferredQuality || '',
    audioUrl: payload.audioUrl || '',
    audioSize: payload.audioSize || 0,
    fileSize: payload.fileSize || 0,
    fileName: payload.fileName || '',
    category: payload.category || '',
    description: payload.description || '',
    headers,
    cookies,
    userAgent: payload.userAgent || navigator.userAgent,
    referer: effectiveReferer,
    startImmediately: payload.startImmediately !== false,
    openWindow: payload.openWindow !== false,
    isHls: Boolean(payload.isHls),
    hlsManifest: payload.hlsManifest || '',
  };

  // By default (IDM style), open the compact "Download File Info" confirmation dialog
  // so the user can review/choose destination folder & category before starting.
  const shouldAsk = payload.askBeforeDownload !== undefined ? Boolean(payload.askBeforeDownload) : userPrefs.askBeforeDownload;
  const endpoint = shouldAsk ? '/api/v1/pending-downloads' : '/api/v1/downloads';

  const resp = await fetchBridge(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok) {
    throw new Error(data?.error || `HTTP ${resp.status}`);
  }
  return data;
}

// Automatically intercept native browser downloads (e.g. Google Drive, GitHub releases, ZIP/MKV/EXE)
const handledBrowserDownloads = new Set();

function isInterceptableDownloadUrl(rawUrl) {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return false;
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    if (h === '127.0.0.1' || h === 'localhost') return false;
    return true;
  } catch {
    return false;
  }
}

const IMAGE_EXT_RE = /\.(?:jpe?g|png|gif|webp|bmp|svg|ico|avif|heic|heif|tiff?|jfif|jxl)$/i;

function isImageDownloadItem(item, suggestedFilename, dlUrl) {
  const mime = String(item?.mime || '').trim().toLowerCase();
  if (mime.startsWith('image/')) return true;

  const candidateNames = [suggestedFilename, item?.filename].filter(Boolean);
  for (const name of candidateNames) {
    if (IMAGE_EXT_RE.test(extractBasename(name))) return true;
  }

  if (dlUrl) {
    try {
      const pathname = decodeURIComponent(new URL(dlUrl).pathname || '');
      if (IMAGE_EXT_RE.test(pathname)) return true;
    } catch {
      if (IMAGE_EXT_RE.test(dlUrl.split(/[?#]/)[0])) return true;
    }
  }
  return false;
}

async function interceptBrowserDownloadItem(item, suggestedFilename = '') {
  if (!item || typeof item.id === 'undefined') return;
  if (handledBrowserDownloads.has(item.id)) return;

  if (!prefsLoaded) {
    await loadUserPrefs();
  }
  if (!userPrefs.captureBrowserDownloads) return;

  const dlUrl = item.finalUrl || item.url || '';
  if (!isInterceptableDownloadUrl(dlUrl)) return;
  if (item.state && item.state !== 'in_progress') return;

  // Let the browser handle image downloads natively (jpg, png, webp, gif, svg, etc.)
  if (isImageDownloadItem(item, suggestedFilename, dlUrl)) {
    handledBrowserDownloads.add(item.id);
    setTimeout(() => handledBrowserDownloads.delete(item.id), 60000);
    return;
  }

  handledBrowserDownloads.add(item.id);
  setTimeout(() => handledBrowserDownloads.delete(item.id), 60000);

  // Pause browser download immediately while handing off to NGUN-X
  await downloadsCallSafe('pause', item.id);

  const fileName = extractBasename(suggestedFilename || item.filename || '');
  const totalBytes = item.totalBytes > 0 ? item.totalBytes : item.fileSize > 0 ? item.fileSize : 0;
  let hostDesc = '';
  try {
    hostDesc = `Captured from ${new URL(item.referrer || dlUrl).hostname}`;
  } catch {
    // ignore
  }

  try {
    await sendDownloadToDesktop({
      url: dlUrl,
      fileName,
      fileSize: totalBytes,
      referer: item.referrer || '',
      cookieUrl: item.referrer || dlUrl,
      userAgent: navigator.userAgent,
      description: hostDesc,
      startImmediately: true,
      openWindow: true,
    });
    // Handoff succeeded -> cancel and clear browser download entry cleanly
    await downloadsCallSafe('cancel', item.id);
    await downloadsCallSafe('erase', { id: item.id });
  } catch {
    // If NGUN-X Desktop is unreachable/uninstalled, resume native browser download so user never loses it
    await downloadsCallSafe('resume', item.id);
  }
}

if (ext.downloads) {
  // Chrome provides onDeterminingFilename with the final resolved filename before saving to disk
  if (!IS_FIREFOX && ext.downloads.onDeterminingFilename) {
    ext.downloads.onDeterminingFilename.addListener((item) => {
      interceptBrowserDownloadItem(item, item.filename || '');
    });
  }

  ext.downloads.onCreated.addListener((item) => {
    if (!item || !isInterceptableDownloadUrl(item.finalUrl || item.url || '')) return;
    if (!IS_FIREFOX && ext.downloads.onDeterminingFilename) {
      // Give Chrome onDeterminingFilename 250ms to capture the resolved Content-Disposition filename;
      // fall back to onCreated if onDeterminingFilename does not fire.
      setTimeout(() => {
        if (!handledBrowserDownloads.has(item.id)) {
          interceptBrowserDownloadItem(item, item.filename || '');
        }
      }, 250);
    } else {
      interceptBrowserDownloadItem(item, item.filename || '');
    }
  });
}

async function openDesktopWindow(mode, param = '') {
  const resp = await fetchBridge('/api/v1/windows/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, param }),
  });
  if (!resp.ok) {
    const data = await resp.json().catch(() => null);
    throw new Error(data?.error || `HTTP ${resp.status}`);
  }
  return { ok: true };
}

ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = msg?.tabId ?? sender?.tab?.id ?? -1;

  if (msg?.type === 'NGUNX_GET_TAB_MEDIA') {
    const items = tabMedia.get(tabId) || [];
    checkBridgeHealth().then((health) => {
      sendResponse({ items, bridgeOnline: Boolean(health.online) });
    });
    return true;
  }

  if (msg?.type === 'NGUNX_REGISTER_DOM_MEDIA') {
    const incoming = Array.isArray(msg.items) ? msg.items : [];
    for (const it of incoming) {
      addMediaForTab(tabId, { ...it, source: 'dom', detectedAt: Date.now() });
    }
    sendResponse({ ok: true, items: tabMedia.get(tabId) || [] });
    return false;
  }

  if (msg?.type === 'NGUNX_REGISTER_M3U8') {
    const pageTitle = sender?.tab?.title || msg.title || '';
    const pageUrl = msg.pageUrl || sender?.tab?.url || '';
    ingestM3U8(tabId, msg.url, msg.text, pageTitle, pageUrl);
    sendResponse({ ok: true, items: tabMedia.get(tabId) || [] });
    return false;
  }

  if (msg?.type === 'NGUNX_CHECK_HEALTH') {
    checkBridgeHealth().then(sendResponse);
    return true;
  }

  if (msg?.type === 'NGUNX_PROBE_PAGE') {
    probeMediaWithDesktop(msg.url, msg.referer || sender?.tab?.url || '')
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg?.type === 'NGUNX_SEND_DOWNLOAD') {
    sendDownloadToDesktop(msg.payload, tabId)
      .then((dl) => sendResponse({ ok: true, download: dl }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg?.type === 'NGUNX_OPEN_WINDOW') {
    openDesktopWindow(msg.mode, msg.param || '')
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  return false;
});
