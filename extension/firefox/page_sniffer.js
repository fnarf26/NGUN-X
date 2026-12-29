// NGUN-X Main-World Network Sniffer (passive, read-only)
// Captures #EXTM3U playlists even when served from obfuscated URLs, iframes, or text/plain CDN responses.
(() => {
  if (window.__ngunxPageSnifferInstalled) return;
  window.__ngunxPageSnifferInstalled = true;

  const captured = [];
  const seenUrls = new Set();
  const SKIP_EXT_RE = /\.(?:ts|m4s|mp4|m4v|webm|mkv|mp3|m4a|png|jpe?g|gif|webp|svg|woff2?|css|js|vtt|srt)(?:$|[?#])/i;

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
    }
  });

  // 1. Tap window.fetch passively
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      return origFetch.apply(this, args).then((res) => {
        try {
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
