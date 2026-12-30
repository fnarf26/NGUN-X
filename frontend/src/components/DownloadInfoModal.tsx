import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download as DownloadIcon,
  File,
  FileArchive,
  FileText,
  Film,
  FolderOpen,
  Loader2,
  Music,
  Package,
  ShieldCheck,
} from 'lucide-react';
import api from '../services/bridge';
import type { AddDownloadRequest, AppSettings, Category } from '../types';
import { formatBytes } from '../utils/format';

interface DownloadInfoModalProps {
  initialRequest: AddDownloadRequest;
  settings: AppSettings;
  categories: Category[];
  onClose: () => void;
  onStartDownload: (req: AddDownloadRequest, rememberPath: boolean) => Promise<void>;
  onDownloadLater: (req: AddDownloadRequest, rememberPath: boolean) => Promise<void>;
}

function joinPath(dir: string, child: string): string {
  const trimmedDir = dir.replace(/[\\/]+$/, '');
  const sep = trimmedDir.includes('\\') ? '\\' : '/';
  if (!trimmedDir) return child;
  if (!child) return trimmedDir;
  return `${trimmedDir}${sep}${child}`;
}

function resolveCategoryDir(
  categoryName: string,
  categories: Category[],
  settings: AppSettings
): string {
  const cat = categories.find((c) => c.name === categoryName);
  if (cat && cat.saveDir && cat.saveDir.trim() !== '') {
    return cat.saveDir.trim();
  }
  if (settings.categorizeSubfolders && categoryName) {
    return joinPath(settings.defaultSaveDir, categoryName);
  }
  return settings.defaultSaveDir;
}

function detectCategoryFromFilename(fileName: string, categories: Category[]): string {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return 'General';
  const ext = fileName.slice(dot + 1).toLowerCase();
  for (const c of categories) {
    const list = (c.extensions || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (list.includes(ext)) return c.name;
  }
  return 'General';
}

function getFileExtension(fileName: string, fallback = 'FILE'): string {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0 || dot === fileName.length - 1) return fallback;
  return fileName.slice(dot + 1).toUpperCase().slice(0, 6);
}

const CATEGORY_THEME: Record<
  string,
  { bg: string; iconColor: string; ring: string; badge: string; dot: string }
> = {
  Compressed: {
    bg: 'bg-amber-50',
    iconColor: 'text-amber-600',
    ring: 'ring-amber-200/90',
    badge: 'bg-amber-100 text-amber-800 border-amber-200',
    dot: 'bg-amber-500',
  },
  Video: {
    bg: 'bg-violet-50',
    iconColor: 'text-violet-600',
    ring: 'ring-violet-200/90',
    badge: 'bg-violet-100 text-violet-800 border-violet-200',
    dot: 'bg-violet-500',
  },
  Music: {
    bg: 'bg-emerald-50',
    iconColor: 'text-emerald-600',
    ring: 'ring-emerald-200/90',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    dot: 'bg-emerald-500',
  },
  Documents: {
    bg: 'bg-[#2BA1B9]/10',
    iconColor: 'text-[#0E7490]',
    ring: 'ring-[#2BA1B9]/30',
    badge: 'bg-[#2BA1B9]/15 text-[#094154] border-[#2BA1B9]/35',
    dot: 'bg-[#2BA1B9]',
  },
  Programs: {
    bg: 'bg-[#094154]/10',
    iconColor: 'text-[#094154]',
    ring: 'ring-[#094154]/25',
    badge: 'bg-[#C1CCDF]/60 text-[#094154] border-[#C1CCDF]',
    dot: 'bg-[#094154]',
  },
  General: {
    bg: 'bg-[#4D909D]/10',
    iconColor: 'text-[#4D909D]',
    ring: 'ring-[#4D909D]/25',
    badge: 'bg-[#4D909D]/15 text-[#094154] border-[#4D909D]/30',
    dot: 'bg-[#4D909D]',
  },
};

const CategoryIcon: React.FC<{ category: string; className?: string }> = ({ category, className }) => {
  switch (category) {
    case 'Compressed':
      return <FileArchive size={26} className={className} strokeWidth={1.8} />;
    case 'Video':
      return <Film size={26} className={className} strokeWidth={1.8} />;
    case 'Music':
      return <Music size={26} className={className} strokeWidth={1.8} />;
    case 'Documents':
      return <FileText size={26} className={className} strokeWidth={1.8} />;
    case 'Programs':
      return <Package size={26} className={className} strokeWidth={1.8} />;
    default:
      return <File size={26} className={className} strokeWidth={1.8} />;
  }
};

export const DownloadInfoModal: React.FC<DownloadInfoModalProps> = ({
  initialRequest,
  settings,
  categories,
  onClose,
  onStartDownload,
  onDownloadLater,
}) => {
  const initialFile = initialRequest.fileName || '';
  const initialCategory =
    initialRequest.category && initialRequest.category !== 'General'
      ? initialRequest.category
      : detectCategoryFromFilename(initialFile, categories);

  const [url] = useState(initialRequest.url || initialRequest.sourceUrl || '');
  const [fileName, setFileName] = useState(initialFile);
  const [category, setCategory] = useState(initialCategory);
  const [saveDir, setSaveDir] = useState(() =>
    initialRequest.saveDir?.trim()
      ? initialRequest.saveDir.trim()
      : resolveCategoryDir(initialCategory, categories, settings)
  );
  const [customDirTouched, setCustomDirTouched] = useState(Boolean(initialRequest.saveDir?.trim()));
  const [rememberPath, setRememberPath] = useState(false);
  const [description, setDescription] = useState(initialRequest.description || '');
  const [fileSize, setFileSize] = useState(
    (initialRequest.fileSize || 0) + (initialRequest.audioSize || 0)
  );
  const [probing, setProbing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState<'start' | 'later' | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Background lightweight probe when size or filename is not yet known (non-blocking)
  useEffect(() => {
    const needsProbe =
      !initialRequest.isHls &&
      !initialRequest.sourceUrl &&
      Boolean(url) &&
      (fileSize <= 0 || !fileName || fileName === 'download');
    if (!needsProbe) return;

    let cancelled = false;
    setProbing(true);
    api.downloads
      .probe(url, initialRequest.cookies || '', initialRequest.userAgent || '', initialRequest.referer || '')
      .then((res) => {
        if (cancelled || !res) return;
        if (res.fileSize > 0) {
          setFileSize(res.fileSize);
        }
        if (res.fileName && (!fileName || fileName === 'download')) {
          setFileName(res.fileName);
          api.child.setTitle(`Download File Info — ${res.fileName}`);
          const detCat = res.category || detectCategoryFromFilename(res.fileName, categories);
          if (!initialRequest.category || initialRequest.category === 'General') {
            setCategory(detCat);
            if (!customDirTouched) {
              setSaveDir(resolveCategoryDir(detCat, categories, settings));
            }
          }
        }
      })
      .catch(() => {
        // Non-fatal: user can still start download with original metadata
      })
      .finally(() => {
        if (!cancelled) setProbing(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCategoryChange = (nextCategory: string) => {
    setCategory(nextCategory);
    if (!customDirTouched) {
      setSaveDir(resolveCategoryDir(nextCategory, categories, settings));
    }
  };

  const handleBrowse = async () => {
    try {
      const picked = await api.downloads.selectSaveDirectory(saveDir);
      if (picked) {
        setSaveDir(picked);
        setCustomDirTouched(true);
      }
    } catch {
      // ignore cancelled folder dialog
    }
  };

  const handleCopyUrl = () => {
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const buildPayload = (startImmediately: boolean): AddDownloadRequest => ({
    ...initialRequest,
    url: initialRequest.url || url,
    fileName: fileName.trim() || initialRequest.fileName || '',
    category,
    saveDir: saveDir.trim() || settings.defaultSaveDir,
    description: description.trim(),
    startImmediately,
    openWindow: startImmediately,
  });

  const handleAction = async (mode: 'start' | 'later') => {
    if (submitting) return;
    setErrorMsg('');
    setSubmitting(mode);
    try {
      const payload = buildPayload(mode === 'start');
      if (mode === 'start') {
        await onStartDownload(payload, rememberPath);
      } else {
        await onDownloadLater(payload, rememberPath);
      }
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to add download');
      setSubmitting(null);
    }
  };

  const theme = CATEGORY_THEME[category] || CATEGORY_THEME.General;
  const extBadge = useMemo(
    () => getFileExtension(fileName || url, initialRequest.isHls ? 'MP4' : 'FILE'),
    [fileName, url, initialRequest.isHls]
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#F8FAFC] text-[#094154] select-none">
      {/* Subtle 3-color NGUN-X accent strip */}
      <div className="h-[3px] w-full shrink-0 bg-gradient-to-r from-[#094154] via-[#2BA1B9] to-[#C5B095]" />

      {/* Compact Rectangular Body (IDM File Info proportions, zero clipping) */}
      <div className="flex-1 overflow-hidden px-3.5 py-2.5">
        <div className="grid h-full grid-cols-[minmax(0,1fr)_116px] gap-3">
          {/* Left Column: Compact Inline Form Rows */}
          <div className="flex min-w-0 flex-col justify-between gap-1.5">
            {/* URL */}
            <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
              <span className="text-[11.5px] font-semibold text-[#4D909D]">URL</span>
              <div className="flex min-w-0 items-center gap-1 rounded-lg border border-[#C1CCDF] bg-white px-2 py-1 shadow-2xs">
                <input
                  type="text"
                  readOnly
                  value={url}
                  className="min-w-0 w-full truncate bg-transparent text-[11.5px] text-[#094154]/85 focus:outline-none select-text"
                  title={url}
                />
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  title="Copy URL"
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#4D909D] transition-colors hover:bg-[#2BA1B9]/12 hover:text-[#2BA1B9]"
                >
                  {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                </button>
              </div>
            </div>

            {/* Category + File Name */}
            <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
              <span className="text-[11.5px] font-semibold text-[#4D909D]">Category</span>
              <div className="grid min-w-0 grid-cols-[118px_minmax(0,1fr)] gap-1.5">
                <div className="relative flex items-center">
                  <span
                    className={`pointer-events-none absolute left-2 h-2 w-2 rounded-full ${theme.dot}`}
                  />
                  <select
                    value={category}
                    onChange={(e) => handleCategoryChange(e.target.value)}
                    className="w-full cursor-pointer rounded-lg border border-[#C1CCDF] bg-white py-1 pl-5.5 pr-1.5 text-[11.5px] font-semibold text-[#094154] shadow-2xs focus:border-[#2BA1B9] focus:outline-none"
                  >
                    {categories.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <input
                  type="text"
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  placeholder="file.mp4"
                  title={fileName}
                  className="min-w-0 w-full rounded-lg border border-[#C1CCDF] bg-white px-2 py-1 text-[11.5px] font-medium text-[#094154] shadow-2xs focus:border-[#2BA1B9] focus:outline-none select-text"
                />
              </div>
            </div>

            {/* Save As */}
            <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
              <span className="text-[11.5px] font-semibold text-[#4D909D]">Save As</span>
              <div className="flex min-w-0 items-center gap-1.5">
                <input
                  type="text"
                  value={saveDir}
                  onChange={(e) => {
                    setSaveDir(e.target.value);
                    setCustomDirTouched(true);
                  }}
                  title={saveDir}
                  className="min-w-0 w-full rounded-lg border border-[#C1CCDF] bg-white px-2 py-1 font-mono text-[11px] text-[#094154] shadow-2xs focus:border-[#2BA1B9] focus:outline-none select-text"
                />
                <button
                  type="button"
                  onClick={handleBrowse}
                  title="Browse Folder"
                  className="flex h-[26px] shrink-0 items-center gap-1 rounded-lg border border-[#C5B095] bg-[#C5B095]/15 px-2 text-[11px] font-semibold text-[#7A592F] transition-colors hover:bg-[#C5B095]/30"
                >
                  <FolderOpen size={12} />
                </button>
              </div>
            </div>

            {/* Remember Path Warm Sand Box */}
            <div className="min-w-0 rounded-lg border border-[#C5B095]/55 bg-[#C5B095]/10 px-2.5 py-1.5">
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[#094154]">
                <input
                  type="checkbox"
                  checked={rememberPath}
                  onChange={(e) => setRememberPath(e.target.checked)}
                  className="h-3.5 w-3.5 shrink-0 rounded border-[#C5B095] accent-[#2BA1B9]"
                />
                <span className="truncate">
                  Remember this path for <strong className="text-[#7A592F]">"{category}"</strong> category
                </span>
              </label>
              <div
                className="mt-0.5 truncate pl-5 font-mono text-[10px] text-[#7A592F]/90"
                title={joinPath(saveDir, fileName)}
              >
                {joinPath(saveDir, fileName || '...')}
              </div>
            </div>

            {/* Description */}
            <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
              <span className="text-[11.5px] font-semibold text-[#4D909D]">Description</span>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional note..."
                className="min-w-0 w-full rounded-lg border border-[#C1CCDF] bg-white px-2 py-1 text-[11.5px] text-[#094154] shadow-2xs focus:border-[#2BA1B9] focus:outline-none select-text"
              />
            </div>
          </div>

          {/* Right Column: Compact File Preview Card */}
          <div className="flex min-w-0 flex-col items-center justify-between rounded-xl border border-[#C1CCDF]/85 bg-white px-2 py-2.5 text-center shadow-2xs">
            <div className="flex flex-col items-center">
              <div
                className={`flex h-12 w-12 items-center justify-center rounded-xl ring-1 ${theme.bg} ${theme.ring}`}
              >
                <CategoryIcon category={category} className={theme.iconColor} />
              </div>

              <span
                className={`mt-2 inline-flex items-center rounded-full border px-2 py-0.5 text-[9.5px] font-bold tracking-wider ${theme.badge}`}
              >
                {extBadge}
              </span>

              <div className="mt-2 text-[9.5px] font-semibold uppercase tracking-wider text-[#4D909D]">
                Size
              </div>
              <div className="text-[13px] font-bold tabular-nums text-[#094154]">
                {fileSize > 0 ? (
                  formatBytes(fileSize)
                ) : probing ? (
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#2BA1B9]">
                    <Loader2 size={11} className="animate-spin" /> Checking
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-[#8C6839]">Auto</span>
                )}
              </div>
            </div>

            <div className="w-full space-y-1 border-t border-[#C1CCDF]/45 pt-1.5">
              <div className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                <ShieldCheck size={11} />
                {settings.defaultConnections} Conn
              </div>
              {initialRequest.audioUrl && (
                <div className="rounded-md bg-violet-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-violet-700">
                  Video+Audio
                </div>
              )}
              {initialRequest.isHls && (
                <div className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-800">
                  HLS Stream
                </div>
              )}
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Compact Footer Actions */}
      <div className="flex shrink-0 items-center justify-between border-t border-[#C1CCDF]/75 bg-white px-3.5 py-2">
        <button
          type="button"
          disabled={Boolean(submitting)}
          onClick={() => handleAction('later')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#C5B095] bg-[#C5B095]/12 px-3 py-1.5 text-[11.5px] font-semibold text-[#7A592F] transition-colors hover:bg-[#C5B095]/28 disabled:opacity-50"
        >
          {submitting === 'later' ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <Clock size={13} />
          )}
          Download Later
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={Boolean(submitting)}
            onClick={onClose}
            className="rounded-lg border border-[#C1CCDF] bg-white px-3.5 py-1.5 text-[11.5px] font-semibold text-[#094154]/80 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={Boolean(submitting)}
            onClick={() => handleAction('start')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#2BA1B9] via-[#1B7A94] to-[#094154] px-4 py-1.5 text-[11.5px] font-semibold text-white shadow-sm shadow-[#094154]/20 transition-all hover:from-[#32B2CC] hover:via-[#228DA8] hover:to-[#0C5269] active:scale-[0.98] disabled:opacity-60"
          >
            {submitting === 'start' ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <DownloadIcon size={13} />
            )}
            Start Download
          </button>
        </div>
      </div>
    </div>
  );
};
