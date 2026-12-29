const ext = typeof browser !== 'undefined' ? browser : chrome;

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
  container.innerHTML = '';
  if (!items || items.length === 0) {
    container.innerHTML = `<div class="empty">No direct streams sniffed yet.<br/>Click <strong>Inspect Page</strong> to detect YouTube/embedded videos.</div>`;
    return;
  }

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'media-item';

    const info = document.createElement('div');
    info.className = 'media-info';
    info.innerHTML = `
      <div class="media-name" title="${item.fileName || item.label}">${item.quality ? `[${item.quality}] ` : ''}${item.label || item.fileName}</div>
      <div class="media-sub">${(item.ext || item.container || 'media').toUpperCase()} • ${item.durationText || formatBytes(item.size || (item.fileSize || 0) + (item.audioSize || 0))}</div>
    `;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dl-btn';
    btn.textContent = 'Download';
    btn.addEventListener('click', () => {
      ext.runtime.sendMessage(
        {
          type: 'NGUNX_SEND_DOWNLOAD',
          payload: {
            url: item.url,
            audioUrl: item.audioUrl || '',
            audioSize: item.audioSize || 0,
            isHls: Boolean(item.isHls),
            hlsManifest: item.manifestText || '',
            fileSize: item.fileSize || item.size || 0,
            fileName: item.fileName || item.suggestedName || '',
            category: item.kind === 'audio' || item.hasVideo === false ? 'Music' : 'Video',
            userAgent: item.userAgent || navigator.userAgent,
            referer: item.referer || tabUrl || '',
            cookieUrl: tabUrl || item.url,
            startImmediately: true,
            openWindow: true,
          },
        },
        (resp) => {
          if (resp?.ok) {
            showStatus(`Sent to NGUN-X: ${item.fileName || item.suggestedName || 'Download started'}`);
          } else {
            showStatus(resp?.error || 'Could not connect to NGUN-X Desktop', true);
          }
        }
      );
    });

    row.appendChild(info);
    row.appendChild(btn);
    container.appendChild(row);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const chk = document.getElementById('chkFloatingBar');
  ext.storage.local.get({ showFloatingBar: true }, (res) => {
    chk.checked = res?.showFloatingBar !== false;
  });
  chk.addEventListener('change', () => {
    ext.storage.local.set({ showFloatingBar: chk.checked });
  });

  ext.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const activeTab = tabs?.[0];
    const tabId = activeTab?.id ?? -1;
    const tabUrl = activeTab?.url || '';

    const inspectTab = (silent = false) => {
      if (!tabUrl || !/^https?:\/\//i.test(tabUrl)) return;
      if (!silent) showStatus('Detecting video & audio resolutions...');
      ext.runtime.sendMessage({ type: 'NGUNX_PROBE_PAGE', url: tabUrl, referer: tabUrl }, (resp) => {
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
              fileName: f.label,
            })),
            tabUrl
          );
        } else if (!silent) {
          showStatus(resp?.error || 'No downloadable video detected on this page.', true);
        }
      });
    };

    ext.runtime.sendMessage({ type: 'NGUNX_GET_TAB_MEDIA', tabId }, (resp) => {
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
      ext.runtime.sendMessage(
        {
          type: 'NGUNX_SEND_DOWNLOAD',
          payload: { url: raw, referer: tabUrl, cookieUrl: raw, startImmediately: true },
        },
        (resp) => {
          if (resp?.ok) {
            document.getElementById('quickUrl').value = '';
            showStatus('Download sent to NGUN-X!');
          } else {
            showStatus(resp?.error || 'Failed to send to NGUN-X Desktop', true);
          }
        }
      );
    });
  });
});
