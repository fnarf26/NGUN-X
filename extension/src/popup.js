const IS_FIREFOX = typeof browser !== 'undefined';
const ext = IS_FIREFOX ? browser : chrome;

function sendMsgSafe(message) {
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
        ext.storage.local.get(defaults, (res) => resolve(res || defaults));
      }
    } catch {
      resolve(defaults);
    }
  });
}

function queryActiveTabSafe() {
  return new Promise((resolve) => {
    try {
      if (IS_FIREFOX) {
        ext.tabs
          .query({ active: true, currentWindow: true })
          .then((tabs) => resolve(tabs?.[0] || null))
          .catch(() => resolve(null));
      } else {
        ext.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          resolve(tabs?.[0] || null);
        });
      }
    } catch {
      resolve(null);
    }
  });
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return 'Stream';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return exp === 0 ? `${bytes} B` : `${val.toFixed(1)} ${units[exp]}`;
}

function showStatus(text, isErr = false) {
  const el = document.getElementById('statusMsg');
  el.textContent = text;
  el.className = `status-msg ${isErr ? 'err' : ''}`;
}

function renderMedia(items, tabUrl) {
  const container = document.getElementById('mediaList');
  container.replaceChildren();
  if (!items || items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.appendChild(document.createTextNode('No direct streams sniffed yet.'));
    empty.appendChild(document.createElement('br'));
    empty.appendChild(document.createTextNode('Click '));
    const strong = document.createElement('strong');
    strong.textContent = 'Inspect Page';
    empty.appendChild(strong);
    empty.appendChild(document.createTextNode(' to detect YouTube/embedded videos.'));
    container.appendChild(empty);
    return;
  }

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'media-item';

    const info = document.createElement('div');
    info.className = 'media-info';

    const nameEl = document.createElement('div');
    nameEl.className = 'media-name';
    nameEl.title = item.fileName || item.label || '';
    nameEl.textContent = `${item.quality ? `[${item.quality}] ` : ''}${item.label || item.fileName || ''}`;

    const subEl = document.createElement('div');
    subEl.className = 'media-sub';
    subEl.textContent = `${(item.ext || item.container || 'media').toUpperCase()} • ${
      item.durationText || formatBytes(item.size || (item.fileSize || 0) + (item.audioSize || 0))
    }`;

    info.appendChild(nameEl);
    info.appendChild(subEl);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dl-btn';
    btn.textContent = 'Download';
    btn.addEventListener('click', () => {
      sendMsgSafe({
        type: 'NGUNX_SEND_DOWNLOAD',
        payload: {
          url: item.url,
          sourceUrl: item.sourceUrl || (item.id && tabUrl ? tabUrl : ''),
          preferredFormatId: item.id || '',
          preferredQuality: item.quality || '',
          audioUrl: item.audioUrl || '',
          audioSize: item.audioSize || 0,
          isHls: Boolean(item.isHls),
          hlsManifest: item.manifestText || '',
          fileSize: item.fileSize || item.size || 0,
          fileName: item.suggestedName || item.fileName || '',
          category: item.kind === 'audio' || item.hasVideo === false ? 'Music' : 'Video',
          userAgent: item.userAgent || navigator.userAgent,
          referer: item.referer || tabUrl || '',
          cookieUrl: tabUrl || item.url,
          startImmediately: true,
          openWindow: true,
        },
      }).then((resp) => {
        if (resp?.ok) {
          showStatus(`Sent to NGUN-X: ${item.suggestedName || item.fileName || 'Download started'}`);
        } else {
          showStatus(resp?.error || 'Could not connect to NGUN-X Desktop', true);
        }
      });
    });

    row.appendChild(info);
    row.appendChild(btn);
    container.appendChild(row);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const chkCapture = document.getElementById('chkCaptureDownloads');
  const chkAsk = document.getElementById('chkAskBeforeDownload');
  const chk = document.getElementById('chkFloatingBar');
  storageGetSafe({
    captureBrowserDownloads: true,
    askBeforeDownload: true,
    showFloatingBar: true,
  }).then((res) => {
    if (chkCapture) chkCapture.checked = res?.captureBrowserDownloads !== false;
    if (chkAsk) chkAsk.checked = res?.askBeforeDownload !== false;
    if (chk) chk.checked = res?.showFloatingBar !== false;
  });
  if (chkCapture) {
    chkCapture.addEventListener('change', () => {
      ext.storage.local.set({ captureBrowserDownloads: chkCapture.checked });
    });
  }
  if (chkAsk) {
    chkAsk.addEventListener('change', () => {
      ext.storage.local.set({ askBeforeDownload: chkAsk.checked });
    });
  }
  if (chk) {
    chk.addEventListener('change', () => {
      ext.storage.local.set({ showFloatingBar: chk.checked });
    });
  }

  queryActiveTabSafe().then((activeTab) => {
    const tabId = activeTab?.id ?? -1;
    const tabUrl = activeTab?.url || '';

    const inspectTab = (silent = false) => {
      if (!tabUrl || !/^https?:\/\//i.test(tabUrl)) return;
      if (!silent) showStatus('Detecting video & audio resolutions...');
      sendMsgSafe({ type: 'NGUNX_PROBE_PAGE', url: tabUrl, referer: tabUrl }).then((resp) => {
        if (resp?.ok && resp.result?.isMediaPage && resp.result?.media?.formats?.length) {
          const badge = document.getElementById('bridgeBadge');
          const text = document.getElementById('bridgeText');
          if (badge && text) {
            badge.className = 'bridge-badge online';
            text.textContent = 'Bridge :45890';
          }
          showStatus(`${resp.result.media.formats.length} resolution(s) ready: ${resp.result.media.title}`);
          renderMedia(
            resp.result.media.formats.map((f) => ({
              ...f,
              sourceUrl: resp.result.media.sourceUrl || resp.result.url || tabUrl,
              fileName: f.suggestedName || f.label,
            })),
            tabUrl
          );
        } else if (!silent) {
          showStatus(resp?.error || 'No downloadable video detected on this page.', true);
        }
      });
    };

    sendMsgSafe({ type: 'NGUNX_GET_TAB_MEDIA', tabId }).then((resp) => {
      const badge = document.getElementById('bridgeBadge');
      const text = document.getElementById('bridgeText');
      if (resp?.bridgeOnline) {
        badge.className = 'bridge-badge online';
        text.textContent = 'Bridge :45890';
      } else {
        badge.className = 'bridge-badge offline';
        text.textContent = 'Auto-Launch';
      }
      const items = resp?.items || [];
      renderMedia(items, tabUrl);

      // Auto-detect resolutions immediately on popup open for video pages (wakes NGUN-X hidden if needed)
      const isVidPage = /youtube\.com\/|youtu\.be\/|vimeo\.com\/|tiktok\.com\/|dailymotion\.com\/|soundcloud\.com\/|instagram\.com\/|facebook\.com\/|fb\.watch\/|x\.com\/|twitter\.com\/|twitch\.tv\/|bilibili\.com\//i.test(tabUrl);
      if (tabUrl && (isVidPage || (resp?.bridgeOnline && items.length === 0))) {
        inspectTab(!isVidPage && items.length > 0);
      }
    });

    document.getElementById('btnInspectPage').addEventListener('click', () => inspectTab(false));

    document.getElementById('btnSendUrl').addEventListener('click', () => {
      const raw = document.getElementById('quickUrl').value.trim();
      if (!raw) return;
      sendMsgSafe({
        type: 'NGUNX_SEND_DOWNLOAD',
        payload: { url: raw, referer: tabUrl, cookieUrl: raw, startImmediately: true },
      }).then((resp) => {
        if (resp?.ok) {
          document.getElementById('quickUrl').value = '';
          showStatus('Download sent to NGUN-X!');
        } else {
          showStatus(resp?.error || 'Failed to send to NGUN-X Desktop', true);
        }
      });
    });
  });
});
