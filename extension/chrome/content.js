// NGUN-X Content Script — Minimalist IDM-style Floating Media Bar (Shadow DOM)
(() => {
  if (window.top !== window) return;

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const HOST_ID = 'ngunx-media-overlay-host';

  let overlayEnabled = true;
  let dismissedForPage = false;
  let lastPageUrl = location.href;
  let networkMedia = [];
  let domMedia = [];
  let probedResult = null;
  let probeLoading = false;
  let probeError = '';
  let dropdownOpen = false;
  let toastText = '';
  let toastIsError = false;
  let anchoredVideoEl = null;

  const VIDEO_PAGE_PATTERNS = [
    /^https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?.*v=|shorts\/|live\/)/i,
    /^https?:\/\/youtu\.be\/[a-zA-Z0-9_-]{11}/i,
    /^https?:\/\/(?:www\.)?vimeo\.com\/\d+/i,
    /^https?:\/\/(?:www\.)?tiktok\.com\/@[^/]+\/video\/\d+/i,
    /^https?:\/\/(?:www\.)?dailymotion\.com\/video\//i,
    /^https?:\/\/(?:www\.)?soundcloud\.com\/[^/]+\/[^/]+/i,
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

    if (found.length > 0) {
      try {
        ext.runtime.sendMessage({ type: 'NGUNX_REGISTER_DOM_MEDIA', items: found }).catch(() => {});
      } catch {
        // ignore
      }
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

  function computePosition() {
    if (anchoredVideoEl && document.contains(anchoredVideoEl)) {
      const r = anchoredVideoEl.getBoundingClientRect();
      if (r.width >= 200 && r.height >= 120 && r.bottom > 40 && r.top < window.innerHeight - 40) {
        const top = Math.max(12, Math.min(window.innerHeight - 54, r.top + 10));
        const right = Math.max(12, window.innerWidth - r.right + 10);
        return { top, right };
      }
    }
    return { top: 18, right: 18 };
  }

  // Build isolated Shadow DOM UI matching official NGUN-X theme
  let hostEl = null;
  let shadow = null;
  let rootEl = null;

  function ensureShadowHost() {
    if (hostEl && document.documentElement.contains(hostEl)) return;
    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    hostEl.style.all = 'initial';
    hostEl.style.position = 'fixed';
    hostEl.style.zIndex = '2147483647';
    hostEl.style.pointerEvents = 'none';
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
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 5px 8px 5px 7px;
        border-radius: 12px;
        background: rgba(9, 65, 84, 0.94);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        border: 1px solid rgba(193, 204, 223, 0.35);
        box-shadow: 0 10px 26px rgba(9, 65, 84, 0.34);
        color: #ffffff;
        transition: transform 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
      }
      .pill:hover {
        background: #094154;
        box-shadow: 0 12px 30px rgba(9, 65, 84, 0.44);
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
        padding: 1px 6px;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 700;
        background: #2BA1B9;
        color: #ffffff;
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
        width: 315px;
        max-width: calc(100vw - 24px);
        background: #ffffff;
        border: 1px solid #C1CCDF;
        border-radius: 14px;
        box-shadow: 0 18px 42px rgba(9, 65, 84, 0.28);
        overflow: hidden;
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
      }
      .panel-hdr .sub {
        font-weight: 600;
        color: #4D909D;
        font-size: 10px;
      }
      .panel-body {
        max-height: 250px;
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
        padding: 8px 10px;
        border-radius: 10px;
        border: 1px solid rgba(193, 204, 223, 0.65);
        background: #F8FAFC;
        cursor: pointer;
        font-size: 11.5px;
        color: #094154;
        transition: border-color 0.15s ease, background 0.15s ease;
      }
      .fmt-btn:hover {
        border-color: #2BA1B9;
        background: rgba(43, 161, 185, 0.1);
      }
      .fmt-label {
        font-weight: 600;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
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
    shadow.appendChild(rootEl);
    (document.body || document.documentElement).appendChild(hostEl);
  }

  function showToast(msg, isErr = false) {
    toastText = msg;
    toastIsError = isErr;
    render();
    setTimeout(() => {
      if (toastText === msg) {
        toastText = '';
        render();
      }
    }, 3200);
  }

  async function triggerProbeIfNeeded() {
    if (!isVideoPage() || probeLoading) return;
    if (probedResult && probedResult.url === location.href) return;
    probeLoading = true;
    probeError = '';
    render();
    try {
      const resp = await ext.runtime.sendMessage({
        type: 'NGUNX_PROBE_PAGE',
        url: location.href,
        referer: location.href,
      });
      if (resp?.ok && resp.result?.isMediaPage && resp.result?.media?.formats?.length) {
        probedResult = resp.result;
      } else {
        probeError = resp?.error || 'Could not detect video streams. Make sure NGUN-X Desktop is running.';
      }
    } catch (e) {
      probeError = e?.message || 'NGUN-X Desktop is not running on 127.0.0.1:45890.';
    } finally {
      probeLoading = false;
      render();
    }
  }

  async function sendToNgunX(payload) {
    try {
      const resp = await ext.runtime.sendMessage({ type: 'NGUNX_SEND_DOWNLOAD', payload });
      if (resp?.ok) {
        dropdownOpen = false;
        showToast(`Sent to NGUN-X: ${payload.fileName || 'Media'} ✓`);
      } else {
        showToast(resp?.error || 'Start NGUN-X Desktop app first (127.0.0.1:45890)', true);
      }
    } catch {
      showToast('Cannot reach NGUN-X Desktop (127.0.0.1:45890)', true);
    }
  }

  function render() {
    if (!shouldShowBar()) {
      if (hostEl) {
        hostEl.remove();
        hostEl = null;
      }
      return;
    }

    ensureShadowHost();
    const pos = computePosition();
    hostEl.style.top = `${pos.top}px`;
    hostEl.style.right = `${pos.right}px`;

    const items = getCombinedMedia();
    const hasAudioOnly =
      !isVideoPage() &&
      items.length > 0 &&
      items.every((i) => i.kind === 'audio');

    const pillLabel = hasAudioOnly ? 'Download this audio' : 'Download this video';
    const countLabel =
      probedResult?.media?.formats?.length
        ? `${probedResult.media.formats.length}`
        : items.length > 0
        ? `${items.length}`
        : isVideoPage()
        ? 'HD'
        : 'Media';

    const logoUrl = ext.runtime.getURL('icons/icon32.png');

    rootEl.innerHTML = '';

    // 1. Minimalist Pill
    const pill = document.createElement('div');
    pill.className = 'pill';

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'main-btn';
    mainBtn.innerHTML = `
      <img class="logo" src="${logoUrl}" alt="NGUN-X" />
      <span>${pillLabel}</span>
      <span class="badge ${hasAudioOnly ? 'audio' : ''}">${countLabel}</span>
    `;
    mainBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdownOpen = !dropdownOpen;
      render();
      if (dropdownOpen && isVideoPage()) {
        triggerProbeIfNeeded();
      }
    });

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'icon-btn';
    toggleBtn.title = 'Choose quality / stream';
    toggleBtn.textContent = dropdownOpen ? '▴' : '▾';
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdownOpen = !dropdownOpen;
      render();
      if (dropdownOpen && isVideoPage()) {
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

    pill.appendChild(mainBtn);
    pill.appendChild(toggleBtn);
    pill.appendChild(closeBtn);
    rootEl.appendChild(pill);

    // 2. Dropdown Quality / Stream Picker
    if (dropdownOpen) {
      const panel = document.createElement('div');
      panel.className = 'panel';

      const hdr = document.createElement('div');
      hdr.className = 'panel-hdr';
      hdr.innerHTML = `
        <span>NGUN-X Media Catcher</span>
        <span class="sub">${isVideoPage() ? (probedResult?.media?.platform || 'Video Page') : `${items.length} stream(s)`}</span>
      `;
      panel.appendChild(hdr);

      const body = document.createElement('div');
      body.className = 'panel-body';

      if (isVideoPage()) {
        if (probeLoading) {
          body.innerHTML = `<div class="status-box">Detecting video &amp; audio qualities via NGUN-X...</div>`;
        } else if (probeError) {
          body.innerHTML = `<div class="status-box err">${probeError}</div>`;
        } else if (probedResult?.media?.formats?.length) {
          for (const fmt of probedResult.media.formats) {
            const totalSize = (fmt.fileSize || 0) + (fmt.audioSize || 0);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'fmt-btn';
            btn.innerHTML = `
              <span class="fmt-label" title="${fmt.label}">${fmt.label}</span>
              <span class="fmt-meta">${totalSize > 0 ? formatBytes(totalSize) : fmt.container.toUpperCase()}</span>
            `;
            btn.addEventListener('click', () => {
              sendToNgunX({
                url: fmt.url,
                audioUrl: fmt.audioUrl || '',
                audioSize: fmt.audioSize || 0,
                fileName: fmt.suggestedName,
                category: fmt.category || (fmt.hasVideo ? 'Video' : 'Music'),
                userAgent: fmt.userAgent || navigator.userAgent,
                referer: fmt.referer || location.href,
                cookieUrl: location.href,
                description: probedResult.media?.author
                  ? `${probedResult.media.platform} • ${probedResult.media.author}`
                  : location.hostname,
                startImmediately: true,
              });
            });
            body.appendChild(btn);
          }
        }
      } else if (items.length > 0) {
        for (const it of items) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'fmt-btn';
          btn.innerHTML = `
            <span class="fmt-label" title="${it.fileName}">${it.fileName}</span>
            <span class="fmt-meta">${it.size > 0 ? formatBytes(it.size) : (it.ext || 'MEDIA').toUpperCase()}</span>
          `;
          btn.addEventListener('click', () => {
            sendToNgunX({
              url: it.url,
              fileName: it.fileName,
              category: it.kind === 'audio' ? 'Music' : 'Video',
              referer: it.referer || location.href,
              cookieUrl: location.href,
              description: `Captured from ${location.hostname}`,
              startImmediately: true,
            });
          });
          body.appendChild(btn);
        }
      } else {
        body.innerHTML = `<div class="status-box">Stream uses encrypted/blob playback. Click <strong>Open in Add URL</strong> below to inspect page.</div>`;
      }

      panel.appendChild(body);

      const ftr = document.createElement('div');
      ftr.className = 'panel-ftr';
      const addUrlBtn = document.createElement('button');
      addUrlBtn.type = 'button';
      addUrlBtn.className = 'link-btn';
      addUrlBtn.textContent = 'Open in NGUN-X Add URL →';
      addUrlBtn.addEventListener('click', async () => {
        const resp = await ext.runtime.sendMessage({
          type: 'NGUNX_OPEN_WINDOW',
          mode: 'add-url',
          param: location.href,
        }).catch(() => null);
        if (!resp?.ok) {
          showToast('Start NGUN-X Desktop first (127.0.0.1:45890)', true);
        } else {
          dropdownOpen = false;
          render();
        }
      });

      const refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'link-btn';
      refreshBtn.textContent = 'Refresh';
      refreshBtn.addEventListener('click', () => {
        probedResult = null;
        scanDomMedia();
        if (isVideoPage()) triggerProbeIfNeeded();
        else render();
      });

      ftr.appendChild(addUrlBtn);
      ftr.appendChild(refreshBtn);
      panel.appendChild(ftr);
      rootEl.appendChild(panel);
    }

    // 3. Feedback Toast
    if (toastText) {
      const toast = document.createElement('div');
      toast.className = `toast ${toastIsError ? 'err' : ''}`;
      toast.textContent = toastText;
      rootEl.appendChild(toast);
    }
  }

  // Load user preference for floating bar
  try {
    ext.storage.local.get({ showFloatingBar: true }, (res) => {
      overlayEnabled = res?.showFloatingBar !== false;
      scanDomMedia();
      render();
    });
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
  try {
    ext.runtime.sendMessage({ type: 'NGUNX_GET_TAB_MEDIA' }, (resp) => {
      if (ext.runtime.lastError || !resp) return;
      if (Array.isArray(resp.items)) {
        networkMedia = resp.items;
        render();
      }
    });
  } catch {
    // ignore
  }

  ext.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'NGUNX_TAB_MEDIA_UPDATED' && Array.isArray(msg.items)) {
      networkMedia = msg.items;
      render();
    } else if (msg?.type === 'NGUNX_URL_CHANGED') {
      if (location.href !== lastPageUrl) {
        lastPageUrl = location.href;
        dismissedForPage = false;
        dropdownOpen = false;
        probedResult = null;
        probeError = '';
        networkMedia = [];
        setTimeout(() => {
          scanDomMedia();
          render();
        }, 500);
      }
    }
  });

  // Watch SPA navigation & dynamically added <video>/<audio> players
  let scanTimer = null;
  const observer = new MutationObserver(() => {
    if (location.href !== lastPageUrl) {
      lastPageUrl = location.href;
      dismissedForPage = false;
      dropdownOpen = false;
      probedResult = null;
      probeError = '';
      networkMedia = [];
    }
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanDomMedia();
      render();
    }, 450);
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('scroll', () => hostEl && render(), { passive: true });
  window.addEventListener('resize', () => hostEl && render(), { passive: true });
  document.addEventListener('play', () => {
    scanDomMedia();
    render();
  }, true);
})();
