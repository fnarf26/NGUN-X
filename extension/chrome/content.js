// NGUN-X Content Script — Minimalist IDM-style Floating Media Bar (Zero-Flicker Shadow DOM)
(() => {
  const isTopFrame = window.top === window;
  const IS_FIREFOX = typeof browser !== 'undefined';
  const ext = IS_FIREFOX ? browser : chrome;
  const HOST_ID = 'ngunx-media-overlay-host';

  function isExtContextValid() {
    try {
      return Boolean(ext && ext.runtime && ext.runtime.id);
    } catch {
      return false;
    }
  }

  function getExtUrlSafe(path) {
    try {
      if (!isExtContextValid() || typeof ext.runtime.getURL !== 'function') return '';
      return ext.runtime.getURL(path);
    } catch {
      return '';
    }
  }

  function sendMsgSafe(message) {
    if (!isExtContextValid()) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        if (IS_FIREFOX) {
          ext.runtime
            .sendMessage(message)
            .then((resp) => resolve(resp || null))
            .catch(() => resolve(null));
        } else {
          ext.runtime.sendMessage(message, (resp) => {
            if (ext.runtime.lastError) resolve(null);
            else resolve(resp || null);
          });
        }
      } catch {
        resolve(null);
      }
    });
  }

  function storageGetSafe(defaults) {
    return new Promise((resolve) => {
      try {
        if (IS_FIREFOX) {
          ext.storage.local
            .get(defaults)
            .then((res) => resolve(res || defaults))
            .catch(() => resolve(defaults));
        } else {
          ext.storage.local.get(defaults, (res) => {
            resolve(res || defaults);
          });
        }
      } catch {
        resolve(defaults);
      }
    });
  }

  // Relay #EXTM3U playlists captured by page_sniffer.js (works in both top page and iframes)
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data) return;
    if (ev.data.type === 'NGUNX_PAGE_M3U8' && ev.data.url && ev.data.text) {
      try {
        ext.runtime.sendMessage({
          type: 'NGUNX_REGISTER_M3U8',
          url: ev.data.url,
          text: ev.data.text,
          pageUrl: ev.data.pageUrl || location.href,
          title: ev.data.title || document.title || '',
        }).catch(() => {});
      } catch {
        // ignore
      }
    }
  });
  try {
    window.postMessage({ type: 'NGUNX_CONTENT_READY' }, '*');
  } catch {
    // ignore
  }

  // Inside <iframe>s: only sniff <video>/<audio> DOM sources & forward to background, no duplicate UI
  if (!isTopFrame) {
    let lastIframeKey = '';
    const scanIframeMedia = () => {
      const found = [];
      const seen = new Set();
      document.querySelectorAll('video, audio').forEach((el) => {
        const isAudio = el.tagName === 'AUDIO';
        const urls = [];
        if (el.currentSrc) urls.push(el.currentSrc);
        if (el.src) urls.push(el.src);
        el.querySelectorAll('source').forEach((s) => s.src && urls.push(s.src));
        for (const u of urls) {
          if (!u || u.startsWith('blob:') || u.startsWith('data:') || seen.has(u)) continue;
          seen.add(u);
          const extName = /\.m3u8/i.test(u) ? 'mp4' : isAudio ? 'mp3' : 'mp4';
          found.push({
            id: `iframe-${found.length + 1}`,
            url: u,
            kind: isAudio ? 'audio' : 'video',
            ext: extName,
            size: 0,
            fileName: `${(document.title || 'video').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100)}.${extName}`,
            referer: location.href,
            source: 'iframe-dom',
          });
        }
      });
      const key = found.map((x) => x.url).join('|');
      if (found.length > 0 && key !== lastIframeKey) {
        lastIframeKey = key;
        ext.runtime.sendMessage({ type: 'NGUNX_REGISTER_DOM_MEDIA', items: found }).catch(() => {});
      }
    };
    scanIframeMedia();
    document.addEventListener('play', scanIframeMedia, true);
    setTimeout(scanIframeMedia, 1200);
    return;
  }

  let overlayEnabled = true;
  let dismissedForPage = false;
  let lastPageUrl = location.href;
  let networkMedia = [];
  let domMedia = [];
  let lastSentDomKey = '';
  let probedResult = null;
  let probeLoading = false;
  let probeError = '';
  let probePromise = null;
  let autoProbeScheduledForUrl = '';
  const ytPlayerCache = new Map();

  function getCurrentYouTubeVideoId(rawUrl = location.href) {
    try {
      const u = new URL(rawUrl);
      const h = u.hostname.toLowerCase();
      if (!/(^|\.)youtube\.com$/i.test(h)) return '';
      if (u.pathname === '/watch') return u.searchParams.get('v') || '';
      const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{6,})/);
      return m ? m[1] : '';
    } catch {
      return '';
    }
  }

  function buildProbeResultFromYtPlayer(data, pageUrl) {
    if (!data?.videoId) return null;
    const videoId = data.videoId;
    const title = (data.title || `youtube_${videoId}`).trim();
    const safeTitle = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 140);
    const canonicalWatch = `https://www.youtube.com/watch?v=${videoId}`;

    const adaptive = Array.isArray(data.adaptiveFormats) ? data.adaptiveFormats : [];
    const progressive = Array.isArray(data.formats) ? data.formats : [];

    let bestMP4Audio = null;
    const audioTracks = [];
    for (const f of adaptive) {
      const ml = String(f.mimeType || '').toLowerCase();
      if (ml.startsWith('audio/mp4')) {
        audioTracks.push(f);
        if (!bestMP4Audio || f.itag === 140 || (bestMP4Audio.itag !== 140 && f.bitrate > bestMP4Audio.bitrate)) {
          bestMP4Audio = f;
        }
      } else if (ml.startsWith('audio/webm')) {
        audioTracks.push(f);
      }
    }

    const formats = [];
    const previewUrlFor = (f) => f.url || `${canonicalWatch}&itag=${f.itag}`;

    const isBetterCandidate = (f, prev) => {
      if (!prev) return true;
      const curFps = Number(f.fps) || 0;
      const oldFps = Number(prev.fps) || 0;
      if (curFps !== oldFps) return curFps > oldFps;
      const curBr = Number(f.bitrate) || 0;
      const oldBr = Number(prev.bitrate) || 0;
      if (curBr !== oldBr) return curBr > oldBr;
      return (parseInt(f.contentLength || '0', 10) || 0) > (parseInt(prev.contentLength || '0', 10) || 0);
    };

    const progressiveByHeight = new Map();
    for (const f of progressive) {
      const h = Number(f.height) || 0;
      const q = f.qualityLabel || (h ? `${h}p` : '360p');
      if (!progressiveByHeight.has(h)) progressiveByHeight.set(h, []);
      progressiveByHeight.get(h).push({
        id: `prog-${f.itag}`,
        label: `${q} MP4 (Direct Video + Audio)`,
        quality: q,
        container: 'mp4',
        videoCodec: 'H.264',
        url: previewUrlFor(f),
        fileSize: parseInt(f.contentLength || '0', 10) || 0,
        audioSize: 0,
        hasVideo: true,
        hasAudio: true,
        needsMux: false,
        suggestedName: `${safeTitle} [${q}].mp4`,
        category: 'Video',
        referer: canonicalWatch,
      });
    }

    const vp9ByHeight = new Map();
    const h264ByHeight = new Map();
    const av1ByHeight = new Map();
    const allHeightSet = new Set(progressiveByHeight.keys());

    for (const f of adaptive) {
      const ml = String(f.mimeType || '').toLowerCase();
      if (!f.height) continue;
      if (ml.startsWith('video/webm') || ml.includes('vp9') || ml.includes('vp09')) {
        if (isBetterCandidate(f, vp9ByHeight.get(f.height))) {
          vp9ByHeight.set(f.height, f);
          allHeightSet.add(f.height);
        }
      } else if (ml.startsWith('video/mp4') && ml.includes('avc1')) {
        if (isBetterCandidate(f, h264ByHeight.get(f.height))) {
          h264ByHeight.set(f.height, f);
          allHeightSet.add(f.height);
        }
      } else if (ml.startsWith('video/mp4') && ml.includes('av01')) {
        if (isBetterCandidate(f, av1ByHeight.get(f.height))) {
          av1ByHeight.set(f.height, f);
          allHeightSet.add(f.height);
        }
      }
    }

    const audioUrl = bestMP4Audio ? previewUrlFor(bestMP4Audio) : '';
    const audioSize = bestMP4Audio ? parseInt(bestMP4Audio.contentLength || '0', 10) || 0 : 0;

    const pushAdaptive = (idPrefix, codecOverride, f) => {
      const ml = String(f.mimeType || '').toLowerCase();
      const codec = codecOverride || (ml.includes('avc1') ? 'H.264' : ml.includes('av01') ? 'AV1' : ml.includes('vp9') || ml.includes('vp09') ? 'VP9' : 'MP4');
      const q = f.qualityLabel || (Number(f.fps) >= 50 ? `${f.height}p${f.fps}` : `${f.height}p`);
      formats.push({
        id: `${idPrefix}-${f.itag}`,
        label: `${q} MP4 • ${codec}${audioUrl ? ' (Video + Audio)' : ' (Video Only)'}`,
        quality: q,
        container: 'mp4',
        videoCodec: codec,
        audioCodec: 'AAC',
        url: previewUrlFor(f),
        audioUrl,
        fileSize: parseInt(f.contentLength || '0', 10) || 0,
        audioSize,
        hasVideo: true,
        hasAudio: Boolean(audioUrl),
        needsMux: Boolean(audioUrl),
        suggestedName: `${safeTitle} [${q}].mp4`,
        category: 'Video',
        referer: canonicalWatch,
      });
    };

    Array.from(allHeightSet)
      .sort((a, b) => b - a)
      .forEach((h) => {
        const vp9F = vp9ByHeight.get(h);
        const h264F = h264ByHeight.get(h);
        if (vp9F) pushAdaptive('vp9', 'VP9', vp9F);
        if (h264F) pushAdaptive('mp4', 'H.264', h264F);
        if (!vp9F && !h264F && av1ByHeight.has(h)) {
          pushAdaptive('mp4', 'AV1', av1ByHeight.get(h));
        }
        const progs = progressiveByHeight.get(h);
        if (progs?.length) formats.push(...progs);
      });

    audioTracks.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    const seenAudio = new Set();
    for (const a of audioTracks) {
      const ml = String(a.mimeType || '').toLowerCase();
      const extName = ml.startsWith('audio/webm') ? 'webm' : 'm4a';
      const kbps = Math.round((a.bitrate || 0) / 1000);
      const key = `${extName}-${Math.floor(kbps / 16)}`;
      if (seenAudio.has(key)) continue;
      seenAudio.add(key);
      formats.push({
        id: `audio-${a.itag}`,
        label: `Audio Only • ${extName.toUpperCase()} (${kbps} kbps)`,
        quality: `${kbps} kbps`,
        container: extName,
        audioCodec: extName === 'webm' ? 'Opus' : 'AAC',
        url: previewUrlFor(a),
        fileSize: parseInt(a.contentLength || '0', 10) || 0,
        audioSize: 0,
        hasVideo: false,
        hasAudio: true,
        needsMux: false,
        suggestedName: `${safeTitle}.${extName}`,
        category: 'Music',
        referer: canonicalWatch,
      });
    }

    if (formats.length === 0) return null;
    return {
      url: pageUrl,
      finalUrl: formats[0].url,
      fileName: formats[0].suggestedName,
      fileSize: formats[0].fileSize + (formats[0].audioSize || 0),
      resumeCapable: true,
      category: formats[0].category,
      isMediaPage: true,
      media: {
        platform: 'YouTube',
        title,
        author: data.author || '',
        durationSeconds: data.lengthSeconds || 0,
        sourceUrl: canonicalWatch,
        extractor: 'browser-yt-player',
        formats,
      },
    };
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.data?.type !== 'NGUNX_YT_PLAYER_DATA' || !ev.data.data?.videoId) return;
    const built = buildProbeResultFromYtPlayer(ev.data.data, location.href);
    if (!built) return;
    ytPlayerCache.set(ev.data.data.videoId, built);
    const curId = getCurrentYouTubeVideoId(location.href);
    if (curId && curId === ev.data.data.videoId && (!probedResult || !probedResult.media?.formats?.length)) {
      probedResult = built;
      probeError = '';
      render();
    }
  });
  let dropdownOpen = false;
  let toastText = '';
  let toastIsError = false;
  let toastTimer = null;
  let anchoredVideoEl = null;
  let sendingFormatId = '';

  // Stable Shadow DOM references (never torn down while visible -> zero flicker)
  let hostEl = null;
  let shadow = null;
  let rootEl = null;
  let pillEl = null;
  let mainBtnEl = null;
  let pillLabelEl = null;
  let pillBadgeEl = null;
  let toggleBtnEl = null;
  let panelEl = null;
  let panelHdrEl = null;
  let panelSubEl = null;
  let panelBodyEl = null;
  let toastEl = null;

  let lastPos = { top: -1, right: -1 };
  let customPos = null;
  let dragState = null;
  let suppressClickUntil = 0;
  let posRaf = 0;
  let lastPanelKey = '';
  let lastDropdownOpen = false;
  let lastPillKey = '';
  let lastToastKey = '';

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

  const isVideoPage = () => VIDEO_PAGE_PATTERNS.some((re) => re.test(location.href));

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '';
    const units = ['B', 'KB', 'MB', 'GB'];
    const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, exp);
    return exp === 0 ? `${bytes} B` : `${val.toFixed(1)} ${units[exp]}`;
  }

  function safeFilename(title, extName) {
    const clean = (title || 'ngunx_media').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 120);
    return `${clean || 'ngunx_media'}.${extName}`;
  }

  function scanDomMedia() {
    const found = [];
    const seen = new Set();
    let bestVideo = null;
    let bestArea = 0;

    document.querySelectorAll('video, audio').forEach((el) => {
      const isAudio = el.tagName === 'AUDIO';
      const rect = el.getBoundingClientRect();
      if (!isAudio && rect.width >= 160 && rect.height >= 90) {
        const area = rect.width * rect.height;
        if (area > bestArea) {
          bestArea = area;
          bestVideo = el;
        }
      }

      const urls = [];
      if (el.currentSrc) urls.push(el.currentSrc);
      if (el.src) urls.push(el.src);
      el.querySelectorAll('source').forEach((srcEl) => {
        if (srcEl.src) urls.push(srcEl.src);
      });

      for (const u of urls) {
        if (!u || u.startsWith('blob:') || u.startsWith('data:') || seen.has(u)) continue;
        seen.add(u);
        const extName = isAudio ? 'mp3' : 'mp4';
        found.push({
          id: `dom-${found.length + 1}`,
          url: u,
          kind: isAudio ? 'audio' : 'video',
          ext: extName,
          size: 0,
          fileName: safeFilename(document.title, extName),
          referer: location.href,
          source: 'dom',
        });
      }
    });

    anchoredVideoEl = bestVideo;
    domMedia = found;

    const nextKey = found.map((x) => x.url).join('|');
    if (found.length > 0 && nextKey !== lastSentDomKey) {
      lastSentDomKey = nextKey;
      try {
        ext.runtime.sendMessage({ type: 'NGUNX_REGISTER_DOM_MEDIA', items: found }).catch(() => {});
      } catch {
        // ignore
      }
    } else if (found.length === 0) {
      lastSentDomKey = '';
    }
  }

  function getCombinedMedia() {
    const merged = [];
    const seen = new Set();
    for (const m of [...networkMedia, ...domMedia]) {
      if (!m?.url || seen.has(m.url)) continue;
      seen.add(m.url);
      merged.push(m);
    }
    return merged;
  }

  function shouldShowBar() {
    if (!overlayEnabled || dismissedForPage) return false;
    if (isVideoPage()) return true;
    if (getCombinedMedia().length > 0) return true;
    return Boolean(anchoredVideoEl || document.querySelector('audio'));
  }

  function clampPosition(top, right) {
    const pillRect = pillEl ? pillEl.getBoundingClientRect() : null;
    const pillW = pillRect && pillRect.width > 0 ? pillRect.width : 220;
    const pillH = pillRect && pillRect.height > 0 ? pillRect.height : 36;
    const maxTop = Math.max(8, window.innerHeight - pillH - 8);
    const maxRight = Math.max(8, window.innerWidth - pillW - 8);
    return {
      top: Math.round(Math.max(8, Math.min(maxTop, top))),
      right: Math.round(Math.max(8, Math.min(maxRight, right))),
    };
  }

  function computePosition() {
    if (customPos) {
      return clampPosition(customPos.top, customPos.right);
    }
    if (anchoredVideoEl && document.contains(anchoredVideoEl)) {
      const r = anchoredVideoEl.getBoundingClientRect();
      if (r.width >= 200 && r.height >= 120 && r.bottom > 40 && r.top < window.innerHeight - 40) {
        const top = Math.round(Math.max(12, Math.min(window.innerHeight - 54, r.top + 10)));
        const right = Math.round(Math.max(12, window.innerWidth - r.right + 10));
        return { top, right };
      }
    }
    return { top: 18, right: 18 };
  }

  function updatePosition() {
    posRaf = 0;
    if (!hostEl) return;
    const pos = computePosition();
    if (pos.top !== lastPos.top) {
      lastPos.top = pos.top;
      hostEl.style.top = `${pos.top}px`;
    }
    if (pos.right !== lastPos.right) {
      lastPos.right = pos.right;
      hostEl.style.right = `${pos.right}px`;
    }
    if (rootEl) {
      // Flip dropdown alignment if dragged near left viewport edge so panel stays visible
      rootEl.classList.toggle('align-left', pos.right > window.innerWidth - 348);
    }
  }

  function schedulePositionUpdate() {
    if (!hostEl || posRaf) return;
    posRaf = requestAnimationFrame(updatePosition);
  }

  function ensureShadowHost() {
    if (hostEl && document.documentElement.contains(hostEl)) return;

    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    hostEl.style.all = 'initial';
    hostEl.style.position = 'fixed';
    hostEl.style.zIndex = '2147483647';
    hostEl.style.pointerEvents = 'none';
    lastPos = { top: -1, right: -1 };
    shadow = hostEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
      * { box-sizing: border-box; }
      .wrap {
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 6px;
        color: #094154;
      }
      .wrap.align-left {
        align-items: flex-start;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 8px 5px 6px;
        border-radius: 12px;
        background: rgba(9, 65, 84, 0.94);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        border: 1px solid rgba(193, 204, 223, 0.35);
        box-shadow: 0 10px 26px rgba(9, 65, 84, 0.34);
        color: #ffffff;
        cursor: grab;
        user-select: none;
        -webkit-user-select: none;
        touch-action: none;
        transition: background 0.15s ease, box-shadow 0.15s ease;
      }
      .pill:hover {
        background: #094154;
        box-shadow: 0 12px 30px rgba(9, 65, 84, 0.44);
      }
      .pill.dragging,
      .pill.dragging * {
        cursor: grabbing !important;
      }
      .drag-grip {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 14px;
        height: 20px;
        color: rgba(193, 204, 223, 0.72);
        font-size: 12px;
        letter-spacing: -2px;
        line-height: 1;
        flex-shrink: 0;
        cursor: grab;
      }
      .pill:hover .drag-grip {
        color: #ffffff;
      }
      .main-btn {
        all: unset;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        cursor: pointer;
        font-size: 12px;
        font-weight: 600;
        letter-spacing: -0.01em;
        color: #ffffff;
        padding: 2px 4px;
        border-radius: 8px;
      }
      .main-btn:hover { color: #C1CCDF; }
      .logo {
        width: 20px;
        height: 20px;
        border-radius: 5px;
        object-fit: contain;
        flex-shrink: 0;
      }
      .badge {
        display: inline-flex;
        align-items: center;
        padding: 1px 7px;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 700;
        background: #2BA1B9;
        color: #ffffff;
        white-space: nowrap;
      }
      .badge.audio {
        background: #C5B095;
        color: #094154;
      }
      .icon-btn {
        all: unset;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        border-radius: 7px;
        cursor: pointer;
        color: #C1CCDF;
        font-size: 12px;
        transition: background 0.15s ease, color 0.15s ease;
      }
      .icon-btn:hover {
        background: rgba(43, 161, 185, 0.25);
        color: #ffffff;
      }
      .icon-btn.close:hover {
        background: rgba(244, 63, 94, 0.85);
        color: #ffffff;
      }
      .panel {
        width: 332px;
        max-width: calc(100vw - 24px);
        background: #ffffff;
        border: 1px solid #C1CCDF;
        border-radius: 14px;
        box-shadow: 0 18px 42px rgba(9, 65, 84, 0.28);
        overflow: hidden;
      }
      .panel.panel-open {
        animation: ngunxPop 0.14s ease-out;
      }
      @keyframes ngunxPop {
        from { opacity: 0; transform: translateY(-4px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .panel-hdr {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 9px 12px;
        background: #F8FAFC;
        border-bottom: 1px solid rgba(193, 204, 223, 0.75);
        font-size: 11px;
        font-weight: 700;
        color: #094154;
        cursor: grab;
        user-select: none;
        -webkit-user-select: none;
        touch-action: none;
      }
      .panel-hdr.dragging {
        cursor: grabbing;
      }
      .panel-hdr .sub {
        font-weight: 600;
        color: #4D909D;
        font-size: 10px;
      }
      .panel-body {
        max-height: 270px;
        overflow-y: auto;
        padding: 6px;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .fmt-btn {
        all: unset;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 10px;
        border-radius: 10px;
        border: 1px solid rgba(193, 204, 223, 0.65);
        background: #F8FAFC;
        cursor: pointer;
        font-size: 11.5px;
        color: #094154;
        transition: border-color 0.15s ease, background 0.15s ease;
      }
      .fmt-btn:hover:not(:disabled) {
        border-color: #2BA1B9;
        background: rgba(43, 161, 185, 0.1);
      }
      .fmt-btn:disabled {
        opacity: 0.65;
        cursor: wait;
      }
      .fmt-left {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        flex: 1;
      }
      .fmt-q {
        flex-shrink: 0;
        padding: 2px 6px;
        border-radius: 6px;
        font-size: 10px;
        font-weight: 800;
        background: #094154;
        color: #ffffff;
      }
      .fmt-q.hd {
        background: #2BA1B9;
      }
      .fmt-q.audio {
        background: #C5B095;
        color: #094154;
      }
      .fmt-label {
        font-weight: 600;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 11px;
      }
      .fmt-meta {
        flex-shrink: 0;
        font-size: 10.5px;
        font-weight: 700;
        color: #2BA1B9;
        font-variant-numeric: tabular-nums;
      }
      .status-box {
        padding: 12px;
        text-align: center;
        font-size: 11px;
        color: #4D909D;
        line-height: 1.45;
      }
      .status-box.err { color: #be123c; }
      .panel-ftr {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 7px 10px;
        background: #F8FAFC;
        border-top: 1px solid rgba(193, 204, 223, 0.7);
      }
      .link-btn {
        all: unset;
        cursor: pointer;
        font-size: 11px;
        font-weight: 600;
        color: #2BA1B9;
      }
      .link-btn:hover { color: #094154; text-decoration: underline; }
      .toast {
        padding: 6px 11px;
        border-radius: 10px;
        background: #094154;
        color: #ffffff;
        font-size: 11px;
        font-weight: 600;
        border: 1px solid #2BA1B9;
        box-shadow: 0 8px 20px rgba(9, 65, 84, 0.25);
      }
      .toast.err {
        background: #9f1239;
        border-color: #fda4af;
      }
    `;
    shadow.appendChild(style);

    rootEl = document.createElement('div');
    rootEl.className = 'wrap';
    // Isolate NGUN-X UI from aggressive ad/popunder click-jacking listeners on embed player pages (e.g. doodst.pro)
    for (const evtName of ['click', 'mousedown', 'mouseup', 'pointerdown']) {
      rootEl.addEventListener(evtName, (e) => {
        e.stopPropagation();
      });
    }

    // 1. Persistent Pill
    pillEl = document.createElement('div');
    pillEl.className = 'pill';

    const gripEl = document.createElement('span');
    gripEl.className = 'drag-grip';
    gripEl.title = 'Drag to move';
    gripEl.textContent = '⋮⋮';

    mainBtnEl = document.createElement('button');
    mainBtnEl.type = 'button';
    mainBtnEl.className = 'main-btn';

    const logoImg = document.createElement('img');
    logoImg.className = 'logo';
    const logoUrl = getExtUrlSafe('icons/icon32.png');
    if (logoUrl) {
      logoImg.src = logoUrl;
    } else {
      logoImg.style.display = 'none';
    }
    logoImg.alt = 'NGUN-X';

    pillLabelEl = document.createElement('span');
    pillBadgeEl = document.createElement('span');
    pillBadgeEl.className = 'badge';

    mainBtnEl.appendChild(logoImg);
    mainBtnEl.appendChild(pillLabelEl);
    mainBtnEl.appendChild(pillBadgeEl);
    mainBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdownOpen = !dropdownOpen;
      render();
      if (dropdownOpen && !probedResult && !probeLoading && (isVideoPage() || getCombinedMedia().length === 0)) {
        triggerProbeIfNeeded();
      }
    });

    toggleBtnEl = document.createElement('button');
    toggleBtnEl.type = 'button';
    toggleBtnEl.className = 'icon-btn';
    toggleBtnEl.title = 'Choose quality / resolution';
    toggleBtnEl.textContent = '▾';
    toggleBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdownOpen = !dropdownOpen;
      render();
      if (dropdownOpen && !probedResult && !probeLoading && (isVideoPage() || getCombinedMedia().length === 0)) {
        triggerProbeIfNeeded();
      }
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn close';
    closeBtn.title = 'Hide on this page';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dismissedForPage = true;
      dropdownOpen = false;
      render();
    });

    pillEl.appendChild(gripEl);
    pillEl.appendChild(mainBtnEl);
    pillEl.appendChild(toggleBtnEl);
    pillEl.appendChild(closeBtn);
    rootEl.appendChild(pillEl);

    // Suppress accidental click when user just finished dragging
    pillEl.addEventListener(
      'click',
      (e) => {
        if (Date.now() < suppressClickUntil) {
          e.stopPropagation();
          e.preventDefault();
        }
      },
      true
    );

    const attachDragSource = (handleEl, ignoreSelector) => {
      handleEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (ignoreSelector && e.target?.closest && e.target.closest(ignoreSelector)) return;
        const startPos = computePosition();
        dragState = {
          startX: e.clientX,
          startY: e.clientY,
          startTop: startPos.top,
          startRight: startPos.right,
          moved: false,
        };
      });
    };

    attachDragSource(pillEl, '.icon-btn.close');

    if (!window.__ngunxDragListenersAttached) {
      window.__ngunxDragListenersAttached = true;
      window.addEventListener(
        'pointermove',
        (e) => {
          if (!dragState) return;
          const dx = e.clientX - dragState.startX;
          const dy = e.clientY - dragState.startY;
          if (!dragState.moved && Math.hypot(dx, dy) < 5) return;
          if (!dragState.moved) {
            dragState.moved = true;
            if (pillEl) pillEl.classList.add('dragging');
            if (panelHdrEl) panelHdrEl.classList.add('dragging');
          }
          customPos = clampPosition(dragState.startTop + dy, dragState.startRight - dx);
          updatePosition();
        },
        true
      );

      const finishDrag = () => {
        if (!dragState) return;
        if (dragState.moved) {
          suppressClickUntil = Date.now() + 200;
        }
        dragState = null;
        if (pillEl) pillEl.classList.remove('dragging');
        if (panelHdrEl) panelHdrEl.classList.remove('dragging');
      };

      window.addEventListener('pointerup', finishDrag, true);
      window.addEventListener('pointercancel', finishDrag, true);
    }

    // 2. Persistent Dropdown Quality Picker Panel
    panelEl = document.createElement('div');
    panelEl.className = 'panel';
    panelEl.style.display = 'none';

    const hdr = document.createElement('div');
    panelHdrEl = hdr;
    hdr.className = 'panel-hdr';
    const hdrTitle = document.createElement('span');
    hdrTitle.textContent = 'NGUN-X Media Catcher';
    panelSubEl = document.createElement('span');
    panelSubEl.className = 'sub';
    hdr.appendChild(hdrTitle);
    hdr.appendChild(panelSubEl);
    attachDragSource(hdr, '');
    panelEl.appendChild(hdr);

    panelBodyEl = document.createElement('div');
    panelBodyEl.className = 'panel-body';
    panelEl.appendChild(panelBodyEl);

    const ftr = document.createElement('div');
    ftr.className = 'panel-ftr';
    const addUrlBtn = document.createElement('button');
    addUrlBtn.type = 'button';
    addUrlBtn.className = 'link-btn';
    addUrlBtn.textContent = 'Open in NGUN-X Add URL →';
    addUrlBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const captured = getCombinedMedia();
      const targetParam = !isVideoPage() && captured.length > 0 ? captured[0].url : location.href;
      const resp = await sendMsgSafe({
        type: 'NGUNX_OPEN_WINDOW',
        mode: 'add-url',
        param: targetParam,
      });
      if (!resp?.ok) {
        showToast(resp?.error || 'Start NGUN-X Desktop first (127.0.0.1:45890)', true);
      } else {
        dropdownOpen = false;
        render();
      }
    });

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'link-btn';
    refreshBtn.textContent = 'Refresh';
    refreshBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      probedResult = null;
      probeError = '';
      lastPanelKey = '';
      scanDomMedia();
      triggerProbeIfNeeded(true);
    });

    ftr.appendChild(addUrlBtn);
    ftr.appendChild(refreshBtn);
    panelEl.appendChild(ftr);
    rootEl.appendChild(panelEl);

    // 3. Persistent Toast
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.style.display = 'none';
    rootEl.appendChild(toastEl);

    shadow.appendChild(rootEl);
    (document.body || document.documentElement).appendChild(hostEl);

    lastPillKey = '';
    lastPanelKey = '';
    lastToastKey = '';
    lastDropdownOpen = false;
  }

  function showToast(msg, isErr = false) {
    toastText = msg;
    toastIsError = isErr;
    if (toastTimer) clearTimeout(toastTimer);
    render();
    toastTimer = setTimeout(() => {
      if (toastText === msg) {
        toastText = '';
        render();
      }
    }, 3200);
  }

  async function triggerProbeIfNeeded(force = false) {
    const targetUrl = location.href;
    if (!/^https?:\/\//i.test(targetUrl)) return;
    if (!force && probedResult && probedResult.url === targetUrl && probedResult.media?.extractor !== 'browser-yt-player') return;
    if (probePromise) return probePromise;

    const ytId = getCurrentYouTubeVideoId(targetUrl);
    const browserFallback = ytId ? ytPlayerCache.get(ytId) : null;
    if (browserFallback && (!probedResult || force)) {
      probedResult = { ...browserFallback, url: targetUrl };
      probeError = '';
    }

    probeLoading = !probedResult;
    if (!probedResult) probeError = '';
    render();

    probePromise = (async () => {
      try {
        const resp = await ext.runtime.sendMessage({
          type: 'NGUNX_PROBE_PAGE',
          url: targetUrl,
          referer: targetUrl,
        });
        if (location.href !== targetUrl) return;
        if (resp?.ok && resp.result?.isMediaPage && resp.result?.media?.formats?.length) {
          probedResult = resp.result;
          probeError = '';
        } else if (resp?.ok && resp.result?.fileName && resp.result?.finalUrl && !isVideoPage()) {
          probedResult = resp.result;
          probeError = '';
        } else if (isVideoPage()) {
          const fallback = ytId ? ytPlayerCache.get(ytId) : null;
          if (fallback) {
            probedResult = { ...fallback, url: targetUrl };
            probeError = '';
          } else {
            probeError = resp?.error || 'Could not detect video streams. Make sure NGUN-X Desktop is running.';
          }
        }
      } catch (e) {
        if (location.href === targetUrl && isVideoPage()) {
          const fallback = ytId ? ytPlayerCache.get(ytId) : null;
          if (fallback) {
            probedResult = { ...fallback, url: targetUrl };
            probeError = '';
          } else {
            probeError = e?.message || 'NGUN-X Desktop is not running on 127.0.0.1:45890.';
          }
        }
      } finally {
        probeLoading = false;
        probePromise = null;
        render();
      }
    })();

    return probePromise;
  }

  function scheduleAutoProbe() {
    const targetUrl = location.href;
    if (autoProbeScheduledForUrl === targetUrl) return;
    if (!isVideoPage() && !anchoredVideoEl) return;
    autoProbeScheduledForUrl = targetUrl;
    setTimeout(() => {
      if (location.href !== targetUrl || dismissedForPage || !overlayEnabled) return;
      if (isVideoPage() || getCombinedMedia().length === 0) {
        triggerProbeIfNeeded();
      }
    }, 250);
  }

  async function sendToNgunX(payload, formatId = '') {
    sendingFormatId = formatId || 'sending';
    render();
    try {
      const resp = await ext.runtime.sendMessage({
        type: 'NGUNX_SEND_DOWNLOAD',
        payload: {
          ...payload,
          startImmediately: true,
          openWindow: true,
        },
      });
      if (resp?.ok) {
        dropdownOpen = false;
        sendingFormatId = '';
        showToast(`Downloading in NGUN-X: ${payload.fileName || 'Media'} ✓`);
      } else {
        sendingFormatId = '';
        showToast(resp?.error || 'Start NGUN-X Desktop app first (127.0.0.1:45890)', true);
      }
    } catch {
      sendingFormatId = '';
      showToast('Cannot reach NGUN-X Desktop (127.0.0.1:45890)', true);
    }
  }

  function getFormatBadgeText(fmt) {
    if (!fmt.hasVideo) return fmt.container ? fmt.container.toUpperCase() : 'AUDIO';
    return fmt.quality || (fmt.container ? fmt.container.toUpperCase() : 'VIDEO');
  }

  function getFormatDescText(fmt) {
    if (!fmt.hasVideo) return fmt.label;
    const parts = [fmt.container ? fmt.container.toUpperCase() : 'MP4'];
    if (fmt.videoCodec) parts.push(fmt.videoCodec);
    parts.push(fmt.hasAudio ? 'Video + Audio' : 'Video Only');
    return parts.join(' • ');
  }

  function renderPanelBody(formats, items) {
    panelBodyEl.innerHTML = '';

    if (formats.length > 0) {
      for (const fmt of formats) {
        const totalSize = (fmt.fileSize || 0) + (fmt.audioSize || 0);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'fmt-btn';
        btn.disabled = sendingFormatId === fmt.id;

        const qBadge = getFormatBadgeText(fmt);
        const qNum = parseInt(qBadge, 10);
        const badgeCls = !fmt.hasVideo ? 'audio' : qNum >= 720 ? 'hd' : '';
        const desc = getFormatDescText(fmt);

        const left = document.createElement('span');
        left.className = 'fmt-left';
        const qSpan = document.createElement('span');
        qSpan.className = `fmt-q ${badgeCls}`;
        qSpan.textContent = qBadge;
        const lblSpan = document.createElement('span');
        lblSpan.className = 'fmt-label';
        lblSpan.title = `${fmt.label} — ${fmt.suggestedName}`;
        lblSpan.textContent = desc;
        left.appendChild(qSpan);
        left.appendChild(lblSpan);

        const metaSpan = document.createElement('span');
        metaSpan.className = 'fmt-meta';
        metaSpan.textContent =
          sendingFormatId === fmt.id
            ? 'Starting...'
            : totalSize > 0
            ? `${formatBytes(totalSize)} ↓`
            : `${(fmt.container || 'MP4').toUpperCase()} ↓`;

        btn.appendChild(left);
        btn.appendChild(metaSpan);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          sendToNgunX(
            {
              url: fmt.url,
              sourceUrl: probedResult?.media?.sourceUrl || probedResult?.url || location.href,
              preferredFormatId: fmt.id || '',
              preferredQuality: fmt.quality || '',
              audioUrl: fmt.audioUrl || '',
              audioSize: fmt.audioSize || 0,
              fileSize: fmt.fileSize || 0,
              fileName: fmt.suggestedName,
              category: fmt.category || (fmt.hasVideo ? 'Video' : 'Music'),
              userAgent: fmt.userAgent || navigator.userAgent,
              referer: fmt.referer || location.href,
              cookieUrl: location.href,
              description: probedResult?.media?.author
                ? `${probedResult.media.platform} • ${probedResult.media.author}`
                : location.hostname,
            },
            fmt.id
          );
        });
        panelBodyEl.appendChild(btn);
      }
      return;
    }

    if (!isVideoPage() && items.length > 0) {
      for (const it of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'fmt-btn';
        btn.disabled = sendingFormatId === it.id;

        const qBadge = it.quality || (it.ext || 'MEDIA').toUpperCase();
        const qNum = parseInt(qBadge, 10);
        const badgeCls = it.kind === 'audio' ? 'audio' : qNum >= 720 || it.isHls ? 'hd' : '';
        const displayLabel = it.label || it.fileName;

        const left = document.createElement('span');
        left.className = 'fmt-left';
        const qSpan = document.createElement('span');
        qSpan.className = `fmt-q ${badgeCls}`;
        qSpan.textContent = qBadge;
        const lblSpan = document.createElement('span');
        lblSpan.className = 'fmt-label';
        lblSpan.title = it.fileName;
        lblSpan.textContent = displayLabel;
        left.appendChild(qSpan);
        left.appendChild(lblSpan);

        const metaSpan = document.createElement('span');
        metaSpan.className = 'fmt-meta';
        metaSpan.textContent =
          sendingFormatId === it.id
            ? 'Starting...'
            : it.size > 0
            ? `${formatBytes(it.size)} ↓`
            : it.durationText
            ? `${it.durationText} ↓`
            : `${(it.ext || 'MP4').toUpperCase()} ↓`;

        btn.appendChild(left);
        btn.appendChild(metaSpan);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          sendToNgunX(
            {
              url: it.url,
              audioUrl: it.audioUrl || '',
              isHls: Boolean(it.isHls),
              hlsManifest: it.manifestText || '',
              fileSize: it.size || 0,
              fileName: it.fileName,
              category: it.kind === 'audio' ? 'Music' : 'Video',
              referer: it.referer || location.href,
              cookieUrl: location.href,
              description: `Captured from ${location.hostname}`,
            },
            it.id
          );
        });
        panelBodyEl.appendChild(btn);
      }
      return;
    }

    const box = document.createElement('div');
    if (probeLoading) {
      box.className = 'status-box';
      box.textContent = 'Detecting video & audio qualities via NGUN-X...';
    } else if (probeError) {
      box.className = 'status-box err';
      box.textContent = probeError;
    } else {
      box.className = 'status-box';
      box.innerHTML = 'Stream uses encrypted/blob playback. Click <strong>Open in NGUN-X Add URL</strong> below or <strong>Refresh</strong>.';
    }
    panelBodyEl.appendChild(box);
  }

  function render() {
    if (!shouldShowBar()) {
      if (hostEl) {
        hostEl.remove();
        hostEl = null;
        pillEl = null;
        panelEl = null;
      }
      return;
    }

    ensureShadowHost();
    updatePosition();

    const items = getCombinedMedia();
    const visibleItems = isVideoPage() ? [] : items;
    const rawProbedFormats = probedResult?.url === location.href ? probedResult?.media?.formats || [] : [];
    const isWeakHtmlFallback =
      probedResult?.media?.extractor === 'html5-detector' &&
      rawProbedFormats.length === 1 &&
      (rawProbedFormats[0]?.fileSize || 0) <= 0 &&
      visibleItems.length > 0;
    const formats = isWeakHtmlFallback ? [] : rawProbedFormats;
    const hasAudioOnly =
      !isVideoPage() &&
      formats.length === 0 &&
      visibleItems.length > 0 &&
      visibleItems.every((i) => i.kind === 'audio');

    const pillLabel = hasAudioOnly ? 'Download this audio' : 'Download this video';
    const topVideoFmt = formats.find((f) => f.hasVideo);
    const topItem = visibleItems[0];
    const countLabel =
      formats.length > 0
        ? topVideoFmt?.quality
          ? `${topVideoFmt.quality} • ${formats.length}`
          : `${formats.length}`
        : visibleItems.length > 0
        ? topItem?.quality
          ? `${topItem.quality} • ${visibleItems.length}`
          : `${visibleItems.length}`
        : probeLoading
        ? '...'
        : isVideoPage()
        ? 'HD'
        : 'Media';

    const nextPillKey = `${pillLabel}|${countLabel}|${hasAudioOnly}|${dropdownOpen}`;
    if (nextPillKey !== lastPillKey) {
      lastPillKey = nextPillKey;
      pillLabelEl.textContent = pillLabel;
      pillBadgeEl.textContent = countLabel;
      pillBadgeEl.className = `badge ${hasAudioOnly ? 'audio' : ''}`;
      toggleBtnEl.textContent = dropdownOpen ? '▴' : '▾';
    }

    // Toggle panel visibility without re-triggering entrance animation on data updates
    if (dropdownOpen !== lastDropdownOpen) {
      lastDropdownOpen = dropdownOpen;
      if (dropdownOpen) {
        panelEl.style.display = '';
        panelEl.classList.remove('panel-open');
        void panelEl.offsetWidth;
        panelEl.classList.add('panel-open');
      } else {
        panelEl.style.display = 'none';
        panelEl.classList.remove('panel-open');
      }
    }

    if (dropdownOpen) {
      const subText = formats.length > 0
        ? `${probedResult?.media?.platform || 'Video'} • ${formats.length}`
        : isVideoPage()
        ? 'Video Page'
        : `${items.length} stream(s)`;

      const nextPanelKey = JSON.stringify({
        subText,
        probeLoading,
        probeError,
        sendingFormatId,
        f: formats.map((x) => `${x.id}:${x.fileSize}:${x.audioSize}`),
        i: items.map((x) => `${x.url}:${x.size}`),
      });

      if (nextPanelKey !== lastPanelKey) {
        lastPanelKey = nextPanelKey;
        panelSubEl.textContent = subText;
        renderPanelBody(formats, items);
      }
    }

    const nextToastKey = `${toastText}|${toastIsError}`;
    if (nextToastKey !== lastToastKey) {
      lastToastKey = nextToastKey;
      if (toastText) {
        toastEl.textContent = toastText;
        toastEl.className = `toast ${toastIsError ? 'err' : ''}`;
        toastEl.style.display = '';
      } else {
        toastEl.style.display = 'none';
      }
    }

    // Pre-probe in background so opening popup immediately shows detected resolutions
    scheduleAutoProbe();
  }

  function resetPageState() {
    lastPageUrl = location.href;
    dismissedForPage = false;
    dropdownOpen = false;
    probedResult = null;
    probeError = '';
    probeLoading = false;
    probePromise = null;
    autoProbeScheduledForUrl = '';
    networkMedia = [];
    lastSentDomKey = '';
    lastPanelKey = '';
    sendingFormatId = '';
  }

  // Load user preference for floating bar
  storageGetSafe({ showFloatingBar: true }).then((res) => {
    overlayEnabled = res?.showFloatingBar !== false;
    scanDomMedia();
    render();
  });
  try {
    ext.storage.onChanged.addListener((changes) => {
      if (changes.showFloatingBar) {
        overlayEnabled = changes.showFloatingBar.newValue !== false;
        render();
      }
    });
  } catch {
    // ignore
  }

  // Initial fetch of sniffed network media for this tab
  sendMsgSafe({ type: 'NGUNX_GET_TAB_MEDIA' }).then((resp) => {
    if (resp && Array.isArray(resp.items)) {
      networkMedia = resp.items;
      render();
    }
  });

  ext.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'NGUNX_TAB_MEDIA_UPDATED' && Array.isArray(msg.items)) {
      networkMedia = msg.items;
      render();
    } else if (msg?.type === 'NGUNX_URL_CHANGED') {
      if (location.href !== lastPageUrl) {
        resetPageState();
        render();
        setTimeout(() => {
          scanDomMedia();
          render();
        }, 400);
      }
    }
  });

  function nodeContainsMedia(node) {
    if (!node || node.nodeType !== 1) return false;
    const tag = node.tagName;
    if (tag === 'VIDEO' || tag === 'AUDIO' || tag === 'SOURCE' || tag === 'IFRAME') return true;
    return Boolean(node.querySelector && node.querySelector('video, audio, source'));
  }

  // Watch SPA navigation & newly added <video>/<audio> elements ONLY (never fire on player clock ticks!)
  let scanTimer = null;
  const observer = new MutationObserver((mutations) => {
    if (!isExtContextValid()) {
      observer.disconnect();
      return;
    }
    let urlChanged = false;
    if (location.href !== lastPageUrl) {
      resetPageState();
      urlChanged = true;
    }

    let mediaDomChanged = urlChanged;
    if (!mediaDomChanged) {
      for (const m of mutations) {
        if (hostEl && (m.target === hostEl || hostEl.contains(m.target))) continue;
        if (m.type === 'childList') {
          for (const n of m.addedNodes) {
            if (nodeContainsMedia(n)) {
              mediaDomChanged = true;
              break;
            }
          }
          if (!mediaDomChanged) {
            for (const n of m.removedNodes) {
              if (nodeContainsMedia(n)) {
                mediaDomChanged = true;
                break;
              }
            }
          }
        }
        if (mediaDomChanged) break;
      }
    }

    if (!mediaDomChanged) return;

    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanDomMedia();
      render();
    }, 350);
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('scroll', schedulePositionUpdate, { passive: true });
  window.addEventListener('resize', schedulePositionUpdate, { passive: true });
  document.addEventListener(
    'play',
    () => {
      scanDomMedia();
      render();
    },
    true
  );
})();
