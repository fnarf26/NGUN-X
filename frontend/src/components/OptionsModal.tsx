import React, { useEffect, useState } from 'react';
import {
  SlidersHorizontal,
  FolderCog,
  Gauge,
  Radio,
  FolderOpen,
  Save,
  Copy,
  Check,
  Film,
  RefreshCw,
} from 'lucide-react';
import type { AppSettings, BridgeStatus, Category, MediaToolStatus } from '../types';
import api from '../services/bridge';
import { FloatingWindow } from './FloatingWindow';

interface OptionsModalProps {
  settings: AppSettings;
  categories: Category[];
  bridgeStatus: BridgeStatus;
  zIndex?: number;
  cascadeIndex?: number;
  attention?: boolean;
  onFocus?: () => void;
  onClose: () => void;
  onSaveSettings: (s: AppSettings) => Promise<void>;
  onUpdateCategory: (cat: Category) => Promise<void>;
}

type OptionsTab = 'general' | 'categories' | 'speed' | 'bridge';

export const OptionsModal: React.FC<OptionsModalProps> = ({
  settings,
  categories,
  bridgeStatus,
  zIndex,
  cascadeIndex,
  attention,
  onFocus,
  onClose,
  onSaveSettings,
  onUpdateCategory,
}) => {
  const [tab, setTab] = useState<OptionsTab>('general');
  const [form, setForm] = useState<AppSettings>({ ...settings });
  const [catList, setCatList] = useState<Category[]>(categories.map((c) => ({ ...c })));
  const [saving, setSaving] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [mediaTools, setMediaTools] = useState<MediaToolStatus | null>(null);
  const [updatingEngine, setUpdatingEngine] = useState(false);

  useEffect(() => {
    api.settings.mediaToolStatus().then(setMediaTools).catch(() => {});
    const unsub = api.events.on<MediaToolStatus>('mediatool:status', setMediaTools);
    return () => unsub();
  }, []);

  const handleEnsureEngine = async () => {
    setUpdatingEngine(true);
    try {
      const st = await api.settings.ensureVideoEngine(Boolean(mediaTools?.ytDlpReady));
      setMediaTools(st);
    } finally {
      setUpdatingEngine(false);
    }
  };

  const [limitKB, setLimitKB] = useState<string>(
    form.globalSpeedLimitBps > 0 ? String(Math.round(form.globalSpeedLimitBps / 1024)) : '2048'
  );

  const handleBrowse = async () => {
    const dir = await api.downloads.selectSaveDirectory(form.defaultSaveDir);
    if (dir) setForm((prev) => ({ ...prev, defaultSaveDir: dir }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const bps = form.globalSpeedLimitOn ? Math.max(0, Math.round(Number(limitKB) * 1024)) : 0;
      await onSaveSettings({ ...form, globalSpeedLimitBps: bps });
      for (const c of catList) {
        const orig = categories.find((x) => x.name === c.name);
        if (orig && (orig.extensions !== c.extensions || orig.saveDir !== c.saveDir)) {
          await onUpdateCategory(c);
        }
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const samplePayload = `curl -X POST http://${bridgeStatus.address}/api/v1/downloads \\
  -H "Content-Type: application/json" \\
  -d '{"url":"https://example.com/file.zip","cookies":"","userAgent":"Chrome/130","startImmediately":true}'`;

  const copySample = () => {
    navigator.clipboard?.writeText(samplePayload);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 1500);
  };

  return (
    <FloatingWindow
      title="NGUN-X Options"
      icon={<SlidersHorizontal size={16} className="text-[#2BA1B9]" />}
      width={650}
      zIndex={zIndex}
      cascadeIndex={cascadeIndex}
      attention={attention}
      onFocus={onFocus}
      onClose={onClose}
    >
      {/* Tabs */}
      <div className="flex shrink-0 items-center gap-1 border-b border-[#C1CCDF]/80 bg-[#F8FAFC] px-4 pt-2">
          {[
            { id: 'general' as OptionsTab, label: 'General & Connection', icon: <SlidersHorizontal size={13} /> },
            { id: 'categories' as OptionsTab, label: 'File Types', icon: <FolderCog size={13} /> },
            { id: 'speed' as OptionsTab, label: 'Speed Limiter', icon: <Gauge size={13} /> },
            { id: 'bridge' as OptionsTab, label: 'Localhost Bridge', icon: <Radio size={13} /> },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 rounded-t-lg border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                tab === t.id
                  ? 'border-[#2BA1B9] bg-white text-[#094154]'
                  : 'border-transparent text-[#094154]/60 hover:bg-[#C1CCDF]/25 hover:text-[#094154]'
              }`}
            >
              <span className={tab === t.id ? 'text-[#2BA1B9]' : 'text-[#4D909D]'}>{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5 text-xs">
          {tab === 'general' && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block font-semibold text-[#094154]">Default Download Directory</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={form.defaultSaveDir}
                    onChange={(e) => setForm({ ...form, defaultSaveDir: e.target.value })}
                    className="flex-1 rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleBrowse}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-[#F8FAFC] px-3 py-2 font-semibold text-[#094154] hover:border-[#2BA1B9]"
                  >
                    <FolderOpen size={14} className="text-[#4D909D]" /> Browse
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-semibold text-[#094154]">Default Connections</label>
                  <select
                    value={form.defaultConnections}
                    onChange={(e) => setForm({ ...form, defaultConnections: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#C1CCDF] bg-white px-3 py-2 text-xs font-semibold text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  >
                    {[1, 2, 4, 8, 12, 16, 24, 32].map((n) => (
                      <option key={n} value={n}>
                        {n} connections
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block font-semibold text-[#094154]">Max Concurrent</label>
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={form.maxConcurrentDownloads}
                    onChange={(e) => setForm({ ...form, maxConcurrentDownloads: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs font-semibold text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block font-semibold text-[#094154]">Chunk Retries</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={form.maxRetries}
                    onChange={(e) => setForm({ ...form, maxRetries: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs font-semibold text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-[#094154]">Default User-Agent</label>
                <input
                  type="text"
                  value={form.userAgent}
                  onChange={(e) => setForm({ ...form, userAgent: e.target.value })}
                  className="w-full rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                />
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={form.autoOpenProgressModal}
                    onChange={(e) => setForm({ ...form, autoOpenProgressModal: e.target.checked })}
                    className="h-4 w-4 accent-[#2BA1B9]"
                  />
                  <span className="font-medium text-[#094154]">
                    Automatically open Download Progress window when starting a new download
                  </span>
                </label>

                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={form.categorizeSubfolders}
                    onChange={(e) => setForm({ ...form, categorizeSubfolders: e.target.checked })}
                    className="h-4 w-4 accent-[#2BA1B9]"
                  />
                  <span className="font-medium text-[#094154]">
                    Organize downloaded files into category subfolders (Compressed, Video, Music, etc.)
                  </span>
                </label>
              </div>

              {/* Built-in Video Engine Status Card */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#C1CCDF]/85 bg-[#F8FAFC] p-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-bold text-[#094154]">
                    <Film size={14} className="text-violet-600" />
                    <span>Video Extractor Engine (YouTube &amp; 1000+ Sites)</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        mediaTools?.ytDlpReady
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-[#C5B095]/40 text-[#094154]'
                      }`}
                    >
                      {mediaTools?.ytDlpDownloading || updatingEngine
                        ? 'Updating...'
                        : mediaTools?.ytDlpReady
                        ? 'Ready'
                        : 'Auto-setup on first video'}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-[11px] text-[#094154]/65" title={mediaTools?.ytDlpPath}>
                    {mediaTools?.ytDlpReady
                      ? `Engine: ${mediaTools.ytDlpPath} • Muxer: ${mediaTools.ffmpegReady ? 'FFmpeg' : 'Built-in Go fMP4'}`
                      : 'NGUN-X auto-provisions the video extractor into your user folder—no manual install needed.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={updatingEngine || mediaTools?.ytDlpDownloading}
                  onClick={handleEnsureEngine}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#094154] transition-colors hover:border-[#2BA1B9] hover:text-[#2BA1B9] disabled:opacity-50"
                >
                  <RefreshCw size={12} className={updatingEngine || mediaTools?.ytDlpDownloading ? 'animate-spin' : ''} />
                  {mediaTools?.ytDlpReady ? 'Update' : 'Install Now'}
                </button>
              </div>
            </div>
          )}

          {tab === 'categories' && (
            <div className="space-y-3">
              <p className="text-[#094154]/70">
                Files are automatically sorted into categories based on comma-separated extensions:
              </p>
              {catList
                .filter((c) => c.name !== 'General')
                .map((cat) => (
                  <div
                    key={cat.name}
                    className="rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#094154]">{cat.name}</span>
                      <span className="text-[10px] text-[#4D909D]">Automatic extension matching</span>
                    </div>
                    <input
                      type="text"
                      value={cat.extensions}
                      onChange={(e) =>
                        setCatList((prev) =>
                          prev.map((x) => (x.name === cat.name ? { ...x, extensions: e.target.value } : x))
                        )
                      }
                      className="w-full rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                    />
                  </div>
                ))}
            </div>
          )}

          {tab === 'speed' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-4">
                <div>
                  <div className="font-bold text-[#094154]">Enable Global Speed Limiter</div>
                  <div className="mt-0.5 text-[11px] text-[#094154]/60">
                    Shared token bucket cap across all active downloads simultaneously.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, globalSpeedLimitOn: !form.globalSpeedLimitOn })}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    form.globalSpeedLimitOn ? 'bg-[#2BA1B9]' : 'bg-[#C1CCDF]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      form.globalSpeedLimitOn ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className={`space-y-1.5 ${form.globalSpeedLimitOn ? '' : 'opacity-50 pointer-events-none'}`}>
                <label className="block font-semibold text-[#094154]">Global Maximum Speed (KB/sec)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={16}
                    value={limitKB}
                    onChange={(e) => setLimitKB(e.target.value)}
                    className="w-44 rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs font-semibold text-[#094154] tabular-nums focus:border-[#2BA1B9] focus:outline-none"
                  />
                  <span className="font-medium text-[#094154]/70">KB/sec</span>
                </div>
              </div>
            </div>
          )}

          {tab === 'bridge' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-4">
                <div>
                  <div className="flex items-center gap-2 font-bold text-[#094154]">
                    Localhost Browser Extension Bridge
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        bridgeStatus.running
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-[#C5B095]/40 text-[#094154]'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          bridgeStatus.running ? 'bg-emerald-500' : 'bg-[#C5B095]'
                        }`}
                      />
                      {bridgeStatus.running ? 'Listening' : 'Offline'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#094154]/65">
                    Accepts URLs, session cookies, and User-Agent headers from Chrome/Firefox extensions over HTTP & WebSocket.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={form.bridgeEnabled}
                  onChange={(e) => setForm({ ...form, bridgeEnabled: e.target.checked })}
                  className="h-4 w-4 accent-[#2BA1B9]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-semibold text-[#094154]">Bind Address</label>
                  <input
                    type="text"
                    readOnly
                    value="127.0.0.1"
                    className="w-full rounded-xl border border-[#C1CCDF] bg-[#F8FAFC] px-3 py-2 text-xs text-[#094154]/75"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-semibold text-[#094154]">Port (restart to change)</label>
                  <input
                    type="number"
                    min={1025}
                    max={65535}
                    value={form.bridgePort}
                    onChange={(e) => setForm({ ...form, bridgePort: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs font-semibold text-[#094154] tabular-nums focus:border-[#2BA1B9] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#094154]">Extension Integration Example</span>
                  <button
                    type="button"
                    onClick={copySample}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#2BA1B9] hover:bg-[#2BA1B9]/10"
                  >
                    {copiedCurl ? <Check size={12} /> : <Copy size={12} />}
                    {copiedCurl ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-xl bg-[#094154] p-3 text-[11px] leading-relaxed text-[#C1CCDF]">
                  {samplePayload}
                </pre>
                <p className="text-[11px] text-[#094154]/60">
                  WebSocket stream available at{' '}
                  <code className="rounded bg-[#C1CCDF]/45 px-1.5 py-0.5 text-[#094154]">
                    ws://{bridgeStatus.address}/ws
                  </code>
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[#C1CCDF]/75 bg-[#F8FAFC] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-semibold text-[#094154]/70 hover:bg-[#C1CCDF]/30"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#4D909D] disabled:opacity-50"
          >
            <Save size={14} />
            Save Options
          </button>
        </div>
    </FloatingWindow>
  );
};
