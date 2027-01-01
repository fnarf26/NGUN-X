import React, { useEffect, useRef, useState } from 'react';
import {
  Link2,
  FolderOpen,
  Search,
  ChevronDown,
  ChevronUp,
  Download as DownloadIcon,
  Clock,
  Loader2,
  ShieldCheck,
  ShieldAlert,
  Film,
  Music,
  Sparkles,
} from 'lucide-react';
import type {
  AddDownloadRequest,
  AppSettings,
  Category,
  MediaFormat,
  ProbeResult,
  Queue,
} from '../types';
import { formatBytes } from '../utils/format';
import { useI18n } from '../i18n';
import api from '../services/bridge';

interface AddUrlModalProps {
  settings: AppSettings;
  categories: Category[];
  queues: Queue[];
  initialUrl?: string;
  onClose: () => void;
  onSubmit: (req: AddDownloadRequest) => Promise<void>;
}

const isVideoPageUrl = (raw: string): boolean => {
  const s = raw.trim().toLowerCase();
  return (
    s.includes('youtube.com/watch') ||
    s.includes('youtu.be/') ||
    s.includes('youtube.com/shorts/') ||
    s.includes('music.youtube.com/watch') ||
    s.includes('vimeo.com/') ||
    s.includes('tiktok.com/') ||
    s.includes('dailymotion.com/')
  );
};

const formatDuration = (sec: number): string => {
  if (!sec || sec <= 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
};

const pickDefaultFormat = (formats: MediaFormat[]): MediaFormat | null => {
  if (!formats.length) return null;
  for (const pref of ['720p', '1080p', '480p', '360p']) {
    const found = formats.find((f) => f.hasVideo && f.hasAudio && f.quality.startsWith(pref));
    if (found) return found;
  }
  const nearHD = formats.find((f) => {
    if (!f.hasVideo || !f.hasAudio || !f.quality.endsWith('p')) return false;
    const h = parseInt(f.quality.slice(0, -1), 10);
    return h >= 600 && h <= 1150;
  });
  return nearHD ?? formats.find((f) => f.hasVideo && f.hasAudio) ?? formats[0];
};

export const AddUrlModal: React.FC<AddUrlModalProps> = ({
  settings,
  categories,
  queues,
  initialUrl = '',
  onClose,
  onSubmit,
}) => {
  const { t, tCat } = useI18n();
  const [url, setUrl] = useState(initialUrl);
  const [fileName, setFileName] = useState('');
  const [saveDir, setSaveDir] = useState(settings.defaultSaveDir);
  const [customDirTouched, setCustomDirTouched] = useState(false);
  const [category, setCategory] = useState('');
  const [queueName, setQueueName] = useState(queues[0]?.name || 'Main Download Queue');
  const [connections, setConnections] = useState(settings.defaultConnections || 8);
  const [description, setDescription] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [cookies, setCookies] = useState('');
  const [userAgent, setUserAgent] = useState('');
  const [referer, setReferer] = useState('');

  const [probing, setProbing] = useState(false);
  const [probeInfo, setProbeInfo] = useState<ProbeResult | null>(null);
  const [selectedFormatId, setSelectedFormatId] = useState<string>('');
  const [probeError, setProbeError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const lastAutoProbedRef = useRef<string>('');

  const resolveCategorySaveDir = (catName: string): string => {
    const found = categories.find((c) => c.name === catName);
    if (found?.saveDir?.trim()) return found.saveDir.trim();
    if (settings.categorizeSubfolders && catName) {
      const sep = settings.defaultSaveDir.includes('\\') ? '\\' : '/';
      const base = settings.defaultSaveDir.replace(/[\\/]+$/, '');
      return `${base}${sep}${catName}`;
    }
    return settings.defaultSaveDir;
  };

  useEffect(() => {
    if (customDirTouched || !category) return;
    setSaveDir(resolveCategorySaveDir(category));
  }, [category, customDirTouched]);

  const applySelectedFormat = (fmt: MediaFormat) => {
    setSelectedFormatId(fmt.id);
    setFileName(fmt.suggestedName);
    setCategory(fmt.category || (fmt.hasVideo ? 'Video' : 'Music'));
  };

  const runProbe = async (targetUrl: string) => {
    const trimmed = targetUrl.trim();
    if (!trimmed) return;
    setProbing(true);
    setProbeError('');
    try {
      const res = await api.downloads.probe(trimmed, cookies, userAgent, referer);
      setProbeInfo(res);
      if (res.isMediaPage && res.media && res.media.formats?.length > 0) {
        const best = pickDefaultFormat(res.media.formats);
        if (best) {
          applySelectedFormat(best);
        }
        if (!description && res.media.author) {
          setDescription(`${res.media.platform} • ${res.media.author}`);
        }
      } else {
        setSelectedFormatId('');
        if (res.fileName) setFileName(res.fileName);
        if (res.category) setCategory(res.category);
      }
    } catch (err: any) {
      setProbeInfo(null);
      setSelectedFormatId('');
      setProbeError(err?.message || String(err));
    } finally {
      setProbing(false);
    }
  };

  // Auto-detect video streams automatically when a YouTube/video link is pasted
  useEffect(() => {
    const trimmed = url.trim();
    if (!trimmed || trimmed === lastAutoProbedRef.current) return;
    if (!isVideoPageUrl(trimmed)) return;
    const timer = setTimeout(() => {
      lastAutoProbedRef.current = trimmed;
      runProbe(trimmed);
    }, 350);
    return () => clearTimeout(timer);
  }, [url]);

  const handleBrowse = async () => {
    try {
      const dir = await api.downloads.selectSaveDirectory(saveDir);
      if (dir) {
        setSaveDir(dir);
        setCustomDirTouched(true);
      }
    } catch {
      // ignore cancel
    }
  };

  const selectedMediaFormat: MediaFormat | null =
    probeInfo?.isMediaPage && probeInfo.media?.formats
      ? probeInfo.media.formats.find((f) => f.id === selectedFormatId) ??
        pickDefaultFormat(probeInfo.media.formats)
      : null;

  const submitDownload = async (startImmediately: boolean) => {
    const trimmed = url.trim();
    if (!trimmed) {
      setProbeError(t('addUrl.invalidUrl'));
      return;
    }
    setSubmitting(true);
    setProbeError('');
    try {
      const isYouTubeMedia =
        !!probeInfo?.isMediaPage &&
        !!probeInfo.media &&
        probeInfo.media.platform?.toLowerCase() === 'youtube';
      // For YouTube, submit the watch page URL + selected format hint; the backend resolves the
      // final stream URL through yt-dlp so multi-thread Range chunks and resume never 403.
      const targetUrl = selectedMediaFormat && !isYouTubeMedia ? selectedMediaFormat.url : trimmed;
      const effectiveUA = userAgent.trim() || (isYouTubeMedia ? undefined : selectedMediaFormat?.userAgent) || undefined;
      const effectiveReferer = referer.trim() || (isYouTubeMedia ? trimmed : selectedMediaFormat?.referer) || undefined;

      await onSubmit({
        url: targetUrl,
        sourceUrl: isYouTubeMedia ? (probeInfo?.media?.sourceUrl || trimmed) : undefined,
        preferredFormatId: isYouTubeMedia ? selectedMediaFormat?.id : undefined,
        preferredQuality: isYouTubeMedia ? selectedMediaFormat?.quality : undefined,
        audioUrl: isYouTubeMedia ? undefined : selectedMediaFormat?.audioUrl || undefined,
        audioSize: isYouTubeMedia ? undefined : selectedMediaFormat?.audioSize || undefined,
        fileSize: isYouTubeMedia ? undefined : selectedMediaFormat?.fileSize || undefined,
        fileName: fileName.trim() || selectedMediaFormat?.suggestedName || undefined,
        saveDir: saveDir.trim() || undefined,
        category: category || selectedMediaFormat?.category || undefined,
        queueName,
        connections,
        description: description.trim() || undefined,
        cookies: cookies.trim() || undefined,
        userAgent: effectiveUA,
        referer: effectiveReferer,
        startImmediately,
        isHls: probeInfo?.media?.extractor === 'hls-m3u8',
      });
      onClose();
    } catch (err: any) {
      setProbeError(err?.message || String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-white text-[#094154]">
      {/* Form Body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* URL Input + Inspect */}
          <div className="space-y-1.5">
            <label className="block font-semibold text-[#094154]">
              {t('addUrl.addressLabel')}
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                autoFocus
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  if (probeInfo && e.target.value.trim() !== probeInfo.url) {
                    setProbeInfo(null);
                    setSelectedFormatId('');
                  }
                }}
                onKeyDown={(e) => e.key === 'Enter' && runProbe(url)}
                placeholder={t('addUrl.addressPlaceholder')}
                className="flex-1 rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs text-[#094154] placeholder-[#094154]/40 focus:border-[#2BA1B9] focus:outline-none focus:ring-2 focus:ring-[#2BA1B9]/20"
              />
              <button
                type="button"
                disabled={probing || !url.trim()}
                onClick={() => runProbe(url)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-[#F8FAFC] px-3.5 py-2 font-semibold text-[#094154] transition-colors hover:border-[#2BA1B9] hover:bg-[#2BA1B9]/10 disabled:opacity-45"
              >
                {probing ? (
                  <Loader2 size={14} className="animate-spin text-[#2BA1B9]" />
                ) : (
                  <Search size={14} className="text-[#2BA1B9]" />
                )}
                {probing ? t('addUrl.detecting') : t('addUrl.inspect')}
              </button>
            </div>
          </div>

          {/* Detected Video / Media Selector Card */}
          {probeInfo?.isMediaPage && probeInfo.media && (
            <div className="space-y-3 rounded-xl border border-[#2BA1B9]/45 bg-gradient-to-br from-[#F8FAFC] to-[#2BA1B9]/8 p-3.5">
              <div className="flex gap-3">
                {probeInfo.media.thumbnailUrl ? (
                  <div className="relative h-16 w-28 shrink-0 overflow-hidden rounded-lg bg-[#094154] ring-1 ring-[#C1CCDF]">
                    <img
                      src={probeInfo.media.thumbnailUrl}
                      alt={probeInfo.media.title}
                      className="h-full w-full object-cover"
                    />
                    {probeInfo.media.durationSeconds > 0 && (
                      <span className="absolute right-1 bottom-1 rounded bg-[#094154]/85 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                        {formatDuration(probeInfo.media.durationSeconds)}
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="flex h-16 w-20 shrink-0 items-center justify-center rounded-lg bg-[#094154] text-[#2BA1B9]">
                    <Film size={24} />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#2BA1B9] px-2 py-0.5 text-[10px] font-bold text-white">
                      <Sparkles size={10} />
                      {t('addUrl.videoDetected', { platform: probeInfo.media.platform })}
                    </span>
                    <span className="text-[10px] font-medium text-[#4D909D]">
                      {t('addUrl.formatsFound', { count: probeInfo.media.formats.length })}
                    </span>
                  </div>
                  <h4
                    className="mt-1 line-clamp-2 text-xs font-bold leading-snug text-[#094154]"
                    title={probeInfo.media.title}
                  >
                    {probeInfo.media.title}
                  </h4>
                  {probeInfo.media.author && (
                    <p className="mt-0.5 truncate text-[11px] text-[#094154]/65">
                      {probeInfo.media.author}
                    </p>
                  )}
                </div>
              </div>

              {/* Quality / Stream Format Selector */}
              <div className="space-y-1.5">
                <label className="flex items-center justify-between text-[11px] font-semibold text-[#094154]">
                  <span>{t('addUrl.selectQuality')}</span>
                  {selectedMediaFormat && (
                    <span className="font-bold text-[#2BA1B9] tabular-nums">
                      {t('addUrl.estSize', {
                        size: formatBytes(
                          (selectedMediaFormat.fileSize || 0) + (selectedMediaFormat.audioSize || 0)
                        ),
                      })}
                    </span>
                  )}
                </label>

                <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto pr-1">
                  {probeInfo.media.formats.map((fmt) => {
                    const isSelected = selectedMediaFormat?.id === fmt.id;
                    const totalEst = (fmt.fileSize || 0) + (fmt.audioSize || 0);
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => applySelectedFormat(fmt)}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition-all ${
                          isSelected
                            ? 'border-[#2BA1B9] bg-[#094154] text-white shadow-xs'
                            : 'border-[#C1CCDF]/80 bg-white text-[#094154] hover:border-[#2BA1B9]/70 hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate">
                          {fmt.hasVideo ? (
                            <Film
                              size={13}
                              className={isSelected ? 'text-[#2BA1B9]' : 'text-violet-600'}
                            />
                          ) : (
                            <Music
                              size={13}
                              className={isSelected ? 'text-[#C5B095]' : 'text-[#2BA1B9]'}
                            />
                          )}
                          <span className="truncate font-semibold">{fmt.label}</span>
                        </span>
                        <span
                          className={`ml-2 shrink-0 text-[11px] font-semibold tabular-nums ${
                            isSelected ? 'text-[#C1CCDF]' : 'text-[#094154]/70'
                          }`}
                        >
                          {totalEst > 0 ? formatBytes(totalEst) : t('addUrl.stream')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Direct File Probe Metadata Banner */}
          {probeInfo && !probeInfo.isMediaPage && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2BA1B9]/40 bg-[#2BA1B9]/8 px-3.5 py-2.5 text-[11px] text-[#094154]">
                <div className="flex items-center gap-3">
                  <span>
                    {t('addUrl.sizeLabel')}{' '}
                    <strong className="tabular-nums">
                      {probeInfo.fileSize > 0 ? formatBytes(probeInfo.fileSize) : t('common.unknown')}
                    </strong>
                  </span>
                  <span>
                    {t('addUrl.categoryLabel')} <strong>{tCat(probeInfo.category)}</strong>
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 font-semibold">
                  {probeInfo.resumeCapable ? (
                    <>
                      <ShieldCheck size={13} className="text-[#2BA1B9]" /> {t('addUrl.multiThreadReady')}
                    </>
                  ) : (
                    <>
                      <ShieldAlert size={13} className="text-[#C5B095]" /> {t('addUrl.singleStream')}
                    </>
                  )}
                </span>
              </div>
              {probeInfo.contentType?.toLowerCase().includes('text/html') && (
                <div className="rounded-xl border border-[#C5B095]/60 bg-[#C5B095]/15 px-3.5 py-2 text-[11px] leading-relaxed text-[#094154]">
                  {t('addUrl.dynamicPageHint')}
                </div>
              )}
            </div>
          )}

          {probeError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-[11px] text-rose-700">
              {probeError}
            </div>
          )}

          {/* File Name & Category */}
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1.5">
              <label className="block font-semibold text-[#094154]">{t('addUrl.saveAsLabel')}</label>
              <input
                type="text"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder={t('addUrl.saveAsPlaceholder')}
                className="w-full rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs text-[#094154] placeholder-[#094154]/40 focus:border-[#2BA1B9] focus:outline-none focus:ring-2 focus:ring-[#2BA1B9]/20"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block font-semibold text-[#094154]">{t('addUrl.category')}</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-[#C1CCDF] bg-white px-3 py-2 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
              >
                <option value="">{t('addUrl.autoDetect')}</option>
                {categories.map((c) => (
                  <option key={c.name} value={c.name}>
                    {tCat(c.name)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Destination Directory */}
          <div className="space-y-1.5">
            <label className="block font-semibold text-[#094154]">{t('addUrl.saveToDir')}</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={saveDir}
                onChange={(e) => {
                  setSaveDir(e.target.value);
                  setCustomDirTouched(true);
                }}
                className="flex-1 rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleBrowse}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-[#F8FAFC] px-3 py-2 font-semibold text-[#094154] transition-colors hover:border-[#4D909D] hover:bg-[#C1CCDF]/25"
              >
                <FolderOpen size={14} className="text-[#4D909D]" />
                {t('common.browse')}
              </button>
            </div>
          </div>

          {/* Queue & Connections */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block font-semibold text-[#094154]">{t('addUrl.queue')}</label>
              <select
                value={queueName}
                onChange={(e) => setQueueName(e.target.value)}
                className="w-full rounded-xl border border-[#C1CCDF] bg-white px-3 py-2 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
              >
                {queues.map((q) => (
                  <option key={q.name} value={q.name}>
                    {q.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-[#094154]">{t('addUrl.connections')}</label>
                <span className="rounded-md bg-[#2BA1B9]/15 px-1.5 py-0.5 text-[11px] font-bold text-[#094154] tabular-nums">
                  {t('addUrl.threads', { count: connections })}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={32}
                value={connections}
                onChange={(e) => setConnections(Number(e.target.value))}
                className="mt-1.5 w-full accent-[#2BA1B9]"
              />
            </div>
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label className="block font-semibold text-[#094154]">{t('addUrl.description')}</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('addUrl.descPlaceholder')}
              className="w-full rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs text-[#094154] placeholder-[#094154]/40 focus:border-[#2BA1B9] focus:outline-none"
            />
          </div>

          {/* Advanced Auth / Cookies / Headers */}
          <div className="rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC]">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[#094154]"
            >
              <span>{t('addUrl.advancedHeaders')}</span>
              {showAdvanced ? (
                <ChevronUp size={15} className="text-[#4D909D]" />
              ) : (
                <ChevronDown size={15} className="text-[#4D909D]" />
              )}
            </button>
            {showAdvanced && (
              <div className="space-y-2.5 border-t border-[#C1CCDF]/70 p-3.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#094154]/75">
                    {t('addUrl.cookies')}
                  </label>
                  <input
                    type="text"
                    value={cookies}
                    onChange={(e) => setCookies(e.target.value)}
                    placeholder="session_id=abc123; token=xyz"
                    className="w-full rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#094154]/75">
                    {t('addUrl.referer')}
                  </label>
                  <input
                    type="text"
                    value={referer}
                    onChange={(e) => setReferer(e.target.value)}
                    placeholder="https://source-page.example/"
                    className="w-full rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#094154]/75">
                    {t('addUrl.customUa')}
                  </label>
                  <input
                    type="text"
                    value={userAgent}
                    onChange={(e) => setUserAgent(e.target.value)}
                    placeholder={t('addUrl.customUaPlaceholder')}
                    className="w-full rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between border-t border-[#C1CCDF]/75 bg-[#F8FAFC] px-5 py-3.5">
          <button
            type="button"
            disabled={submitting || probing || !url.trim()}
            onClick={() => submitDownload(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-white px-4 py-2 text-xs font-semibold text-[#094154] transition-colors hover:border-[#4D909D] hover:bg-[#C1CCDF]/20 disabled:opacity-45"
          >
            <Clock size={14} className="text-[#4D909D]" />
            {t('addUrl.downloadLater')}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-semibold text-[#094154]/70 hover:bg-[#C1CCDF]/30"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={submitting || probing || !url.trim()}
              onClick={() => submitDownload(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-5 py-2 text-xs font-semibold text-white shadow-sm shadow-[#2BA1B9]/25 transition-colors hover:bg-[#4D909D] disabled:opacity-45"
            >
              {submitting ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <DownloadIcon size={14} />
              )}
              {t('addUrl.startDownload')}
            </button>
          </div>
        </div>
    </div>
  );
};
