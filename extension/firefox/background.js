// NGUN-X Browser Extension Background Script (Chrome MV3 + Firefox MV3 compatible)
const ext = typeof browser !== 'undefined' ? browser : chrome;
const BRIDGE_BASE = 'http://127.0.0.1:45890';

// Per-tab detected media store: Map<tabId, Array<MediaItem>>
const tabMedia = new Map();

const MEDIA_EXT_RE = /\.(mp4|m4v|webm|mkv|mov|avi|flv|mp3|m4a|aac|ogg|opus|flac|wav)(?:$|[?#])/i;
const IGNORE_HOST_RE = /(^|\.)googlevideo\.com$/i; // YouTube page URL itself is extracted cleanly by NGUN-X

const VIDEO_PAGE_PATTERNS = [
  /^https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?.*v=|shorts\/|live\/)/i,
  /^https?:\/\/youtu\.be\/[a-zA-Z0-9_-]{11}/i,
  /^https?:\/\/(?:www\.)?vimeo\.com\/\d+/i,
  /^https?:\/\/(?:www\.)?tiktok\.com\/@[^/]+\/video\/\d+/i,
  /^https?:\/\/(?:www\.)?dailymotion\.com\/video\//i,
  /^https?:\/\/(?:www\.)?soundcloud\.com\/[^/]+\/[^/]+/i,
];

function isVideoPageUrl(url) {
  if (!url) return false;
  return VIDEO_PAGE_PATTERNS.some((re) => re.test(url));
}

function isMediaContentType(ct) {
  if (!ct) return '';
  const lower = ct.toLowerCase().split(';')[0].trim();
  if (lower.startsWith('video/')) return 'video';
  if (lower.startsWith('audio/')) return 'audio';
  return '';
}

function inferExtFromType(ct, url) {
  const m = (url || '').match(MEDIA_EXT_RE);
  if (m) return m[1].toLowerCase();
  const lower = (ct || '').toLowerCase();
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

function addMediaForTab(tabId, item) {
  if (tabId < 0 || !item?.url) return;
  const list = tabMedia.get(tabId) || [];
  const idx = list.findIndex((x) => x.url === item.url);
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...item };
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
    let contentDisp = '';

    for (const h of headers) {
      const name = (h.name || '').toLowerCase();
      if (name === 'content-type') contentType = h.value || '';
      else if (name === 'content-length') contentLength = parseInt(h.value || '0', 10) || 0;
      else if (name === 'content-disposition') contentDisp = h.value || '';
    }

    const kindFromCT = isMediaContentType(contentType);
    const matchesExt = MEDIA_EXT_RE.test(details.url);
    if (!kindFromCT && !matchesExt) return;

    // Skip tiny < 25 KB tracking/beep fragments unless explicitly requested
    if (contentLength > 0 && contentLength < 25 * 1024 && kindFromCT === 'video') return;

    const mediaKind = kindFromCT || (/\.(mp3|m4a|aac|ogg|opus|flac|wav)/i.test(details.url) ? 'audio' : 'video');
    const extName = inferExtFromType(contentType, details.url);

    ext.tabs.get(details.tabId, (tab) => {
      if (ext.runtime.lastError) return;
      const pageTitle = tab?.title || '';
      const pageUrl = tab?.url || '';
      addMediaForTab(details.tabId, {
        id: `${details.requestId}-${Date.now()}`,
        url: details.url,
        kind: mediaKind,
        ext: extName,
        size: contentLength,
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
    updateBadge(tabId);
  }
  if ((changeInfo.url || changeInfo.status === 'complete') && tab?.url && isVideoPageUrl(tab.url)) {
    try {
      ext.tabs.sendMessage(tabId, { type: 'NGUNX_URL_CHANGED', url: tab.url }).catch(() => {});
    } catch {
      // ignore
    }
  }
});

ext.tabs.onRemoved.addListener((tabId) => {
  tabMedia.delete(tabId);
});

async function getCookiesString(targetUrl) {
  try {
    if (!ext.cookies || !targetUrl) return '';
    const list = await new Promise((resolve) => {
      ext.cookies.getAll({ url: targetUrl }, (cookies) => {
        if (ext.runtime.lastError || !Array.isArray(cookies)) {
          resolve([]);
          return;
        }
        resolve(cookies);
      });
    });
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

async function probeMediaWithDesktop(targetUrl, pageUrl) {
  const cookies = await getCookiesString(targetUrl);
  const resp = await fetch(`${BRIDGE_BASE}/api/v1/probe`, {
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

async function sendDownloadToDesktop(payload) {
  const cookieTarget = payload.cookieUrl || payload.referer || payload.url;
  const cookies = (await getCookiesString(cookieTarget)) || payload.cookies || '';
  const body = {
    url: payload.url,
    audioUrl: payload.audioUrl || '',
    audioSize: payload.audioSize || 0,
    fileName: payload.fileName || '',
    category: payload.category || '',
    description: payload.description || '',
    cookies,
    userAgent: payload.userAgent || navigator.userAgent,
    referer: payload.referer || '',
    startImmediately: payload.startImmediately !== false,
  };

  const resp = await fetch(`${BRIDGE_BASE}/api/v1/downloads`, {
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

async function openDesktopWindow(mode, param = '') {
  const resp = await fetch(`${BRIDGE_BASE}/api/v1/windows/open`, {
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
    sendDownloadToDesktop(msg.payload)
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
