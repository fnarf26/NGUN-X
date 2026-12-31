// NGUN-X Main-World Network Sniffer (passive, read-only)
// Captures #EXTM3U playlists even when served from obfuscated URLs, iframes, or text/plain CDN responses.
(() => {
  if (window.__ngunxPageSnifferInstalled) return;
  window.__ngunxPageSnifferInstalled = true;

  const captured = [];
  const seenUrls = new Set();
  const SKIP_EXT_RE = /\.(?:ts|m4s|mp4|m4v|webm|mkv|mp3|m4a|png|jpe?g|gif|webp|svg|woff2?|css|js|vtt|srt)(?:$|[?#])/i;
  const IS_YT_HOST = /(^|\.)youtube\.com$/i.test(location.hostname);
  let latestYtPayload = null;

  function emitYouTubePlayerData(raw) {
    if (!IS_YT_HOST || !raw || typeof raw !== 'object') return;
    const vd = raw.videoDetails;
    const sd = raw.streamingData;
    if (!vd?.videoId || !sd) return;
    const mapFmt = (f) => ({
      itag: Number(f.itag) || 0,
      mimeType: String(f.mimeType || ''),
      width: Number(f.width) || 0,
      height: Number(f.height) || 0,
      fps: Number(f.fps) || 0,
      bitrate: Number(f.bitrate) || 0,
      contentLength: String(f.contentLength || ''),
      qualityLabel: String(f.qualityLabel || ''),
      audioQuality: String(f.audioQuality || ''),
      url: typeof f.url === 'string' ? f.url : '',
    });
    const formats = Array.isArray(sd.formats) ? sd.formats.map(mapFmt) : [];
    const adaptiveFormats = Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats.map(mapFmt) : [];
    if (formats.length === 0 && adaptiveFormats.length === 0) return;

    const payload = {
      type: 'NGUNX_YT_PLAYER_DATA',
      data: {
        videoId: String(vd.videoId),
        title: String(vd.title || ''),
        author: String(vd.author || ''),
        lengthSeconds: Number(vd.lengthSeconds) || 0,
        formats,
        adaptiveFormats,
      },
    };
    latestYtPayload = payload;
    window.postMessage(payload, '*');
  }

  function scanWindowYtPlayer() {
    if (!IS_YT_HOST) return;
    try {
      if (window.ytInitialPlayerResponse) {
        emitYouTubePlayerData(window.ytInitialPlayerResponse);
      }
      const mp = document.getElementById('movie_player');
      if (mp && typeof mp.getPlayerResponse === 'function') {
        const pr = mp.getPlayerResponse();
        if (pr) emitYouTubePlayerData(pr);
      }
    } catch {
      // ignore
    }
  }

  if (IS_YT_HOST) {
    window.addEventListener('DOMContentLoaded', scanWindowYtPlayer, { once: true });
    window.addEventListener('yt-navigate-finish', () => setTimeout(scanWindowYtPlayer, 200));
    setTimeout(scanWindowYtPlayer, 600);
  }

  function emitM3U8(url, text) {
    if (!url || !text) return;
    const trimmed = text.trimStart();
    if (!trimmed.startsWith('#EXTM3U')) return;
    const key = `${url}|${trimmed.length}`;
    if (seenUrls.has(key)) return;
    seenUrls.add(key);

    const payload = {
      type: 'NGUNX_PAGE_M3U8',
      url: String(url),
      text: trimmed,
      pageUrl: location.href,
      title: document.title || '',
    };
    captured.push(payload);
    if (captured.length > 20) captured.shift();
    window.postMessage(payload, '*');
  }

  // Replay any early playlists once content.js is ready
  window.addEventListener('message', (ev) => {
    if (ev.source === window && ev.data?.type === 'NGUNX_CONTENT_READY') {
      for (const item of captured) {
        window.postMessage(item, '*');
      }
      if (latestYtPayload) {
        window.postMessage(latestYtPayload, '*');
      }
      scanWindowYtPlayer();
    }
  });

  // 1. Tap window.fetch passively
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      return origFetch.apply(this, args).then((res) => {
        try {
          if (res && res.ok && reqUrl && IS_YT_HOST && reqUrl.includes('/youtubei/v1/player')) {
            res
              .clone()
              .json()
              .then((j) => emitYouTubePlayerData(j))
              .catch(() => {});
          }
          if (res && res.ok && reqUrl && !SKIP_EXT_RE.test(reqUrl)) {
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            const cl = parseInt(res.headers.get('content-length') || '0', 10);
            const maybePlaylist =
              !ct ||
              ct.includes('mpegurl') ||
              ct.includes('m3u') ||
              ct.includes('text/') ||
              ct.includes('octet-stream') ||
              reqUrl.toLowerCase().includes('m3u8');
            if (maybePlaylist && (!cl || cl <= 1024 * 1024)) {
              const finalUrl = res.url || reqUrl;
              res
                .clone()
                .text()
                .then((txt) => {
                  if (txt && txt.length <= 1024 * 1024) {
                    emitM3U8(finalUrl, txt);
                  }
                })
                .catch(() => {});
            }
          }
        } catch {
          // never affect page fetch
        }
        return res;
      });
    };
  }

  // 2. Tap XMLHttpRequest passively
  if (typeof XMLHttpRequest !== 'undefined') {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__ngunxUrl = typeof url === 'string' ? url : String(url || '');
      return origOpen.call(this, method, url, ...rest);
    };

    XMLHttpRequest.prototype.send = function (...args) {
      this.addEventListener(
        'load',
        function () {
          try {
            if (this.status >= 200 && this.status < 300) {
              if (this.responseType === '' || this.responseType === 'text') {
                const txt = this.responseText;
                if (txt && txt.length <= 1024 * 1024 && txt.trimStart().startsWith('#EXTM3U')) {
                  emitM3U8(this.responseURL || this.__ngunxUrl, txt);
                }
              } else if (
                this.responseType === 'arraybuffer' &&
                this.response instanceof ArrayBuffer &&
                this.response.byteLength >= 7 &&
                this.response.byteLength <= 1024 * 1024
              ) {
                const head = new Uint8Array(this.response, 0, Math.min(32, this.response.byteLength));
                const headStr = new TextDecoder('utf-8', { fatal: false }).decode(head).trimStart();
                if (headStr.startsWith('#EXTM3U')) {
                  const fullTxt = new TextDecoder('utf-8', { fatal: false }).decode(this.response);
                  emitM3U8(this.responseURL || this.__ngunxUrl, fullTxt);
                }
              }
            }
          } catch {
            // ignore
          }
        },
        { once: true }
      );
      return origSend.apply(this, args);
    };
  }
})();
