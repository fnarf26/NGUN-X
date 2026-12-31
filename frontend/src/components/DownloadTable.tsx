import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileArchive,
  FileText,
  Music,
  Cpu,
  Film,
  File,
  ArrowUpDown,
  Search,
  Plus,
  CheckCircle2,
  PauseCircle,
  AlertCircle,
  Clock,
  ExternalLink,
  Trash2,
} from 'lucide-react';
import { AppLogo } from './AppLogo';
import { useI18n } from '../i18n';
import type { Download } from '../types';
import { formatBytes, formatDate, formatETA, formatSpeed, queueBadgeLabel } from '../utils/format';

interface DownloadTableProps {
  downloads: Download[];
  selectedIds: string[];
  filterTitle: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectIds: (ids: string[]) => void;
  onDeleteSelected: () => void;
  onOpenProgress: (dl: Download) => void;
  onOpenFile: (dl: Download) => void;
  onContextMenu: (e: React.MouseEvent, dl: Download) => void;
  onAddUrl: () => void;
}

type SortKey = 'fileName' | 'queueName' | 'totalSize' | 'progress' | 'timeLeftSec' | 'transferRate' | 'lastTryAt' | 'description';

const fileBadgeForCategory = (category: string) => {
  switch (category) {
    case 'Compressed':
      return {
        bg: 'bg-[#C5B095]/25 ring-[#C5B095]/50',
        icon: <FileArchive size={16} className="text-[#8C6839]" />,
      };
    case 'Documents':
      return {
        bg: 'bg-sky-50 ring-sky-200/80',
        icon: <FileText size={16} className="text-sky-600" />,
      };
    case 'Music':
      return {
        bg: 'bg-[#2BA1B9]/12 ring-[#2BA1B9]/30',
        icon: <Music size={16} className="text-[#2BA1B9]" />,
      };
    case 'Programs':
      return {
        bg: 'bg-[#C1CCDF]/40 ring-[#C1CCDF]',
        icon: <Cpu size={16} className="text-[#094154]" />,
      };
    case 'Video':
      return {
        bg: 'bg-violet-50 ring-violet-200/80',
        icon: <Film size={16} className="text-violet-600" />,
      };
    default:
      return {
        bg: 'bg-[#4D909D]/12 ring-[#4D909D]/30',
        icon: <File size={16} className="text-[#4D909D]" />,
      };
  }
};

export const DownloadTable: React.FC<DownloadTableProps> = ({
  downloads,
  selectedIds,
  filterTitle,
  searchQuery,
  onSearchChange,
  onSelectIds,
  onDeleteSelected,
  onOpenProgress,
  onOpenFile,
  onContextMenu,
  onAddUrl,
}) => {
  const { t, tCat, tStatus } = useI18n();
  const [sortKey, setSortKey] = useState<SortKey>('lastTryAt');
  const [sortAsc, setSortAsc] = useState(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const lastClickedIdRef = useRef<string | null>(null);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const sortedDownloads = useMemo(() => {
    const copy = [...downloads];
    copy.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'fileName':
          cmp = a.fileName.localeCompare(b.fileName);
          break;
        case 'queueName':
          cmp = (a.queueName || '').localeCompare(b.queueName || '');
          break;
        case 'totalSize':
          cmp = a.totalSize - b.totalSize;
          break;
        case 'progress':
          cmp = a.progress - b.progress;
          break;
        case 'timeLeftSec':
          cmp = a.timeLeftSec - b.timeLeftSec;
          break;
        case 'transferRate':
          cmp = a.transferRate - b.transferRate;
          break;
        case 'description':
          cmp = (a.description || '').localeCompare(b.description || '');
          break;
        case 'lastTryAt':
        default: {
          const ta = new Date(a.lastTryAt || a.createdAt).getTime();
          const tb = new Date(b.lastTryAt || b.createdAt).getTime();
          cmp = ta - tb;
          break;
        }
      }
      return sortAsc ? cmp : -cmp;
    });
    return copy;
  }, [downloads, sortKey, sortAsc]);

  const visibleIds = useMemo(() => sortedDownloads.map((d) => d.id), [sortedDownloads]);
  const selectedVisibleCount = useMemo(
    () => visibleIds.filter((id) => selectedIds.includes(id)).length,
    [visibleIds, selectedIds]
  );
  const allVisibleSelected = visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      onSelectIds([]);
    } else {
      onSelectIds(visibleIds);
    }
  };

  const toggleOne = (id: string) => {
    if (selectedIds.includes(id)) {
      onSelectIds(selectedIds.filter((x) => x !== id));
    } else {
      onSelectIds([...selectedIds, id]);
    }
    lastClickedIdRef.current = id;
  };

  const handleRowClick = (e: React.MouseEvent, id: string) => {
    if (e.shiftKey && lastClickedIdRef.current) {
      const start = visibleIds.indexOf(lastClickedIdRef.current);
      const end = visibleIds.indexOf(id);
      if (start !== -1 && end !== -1) {
        const [lo, hi] = start <= end ? [start, end] : [end, start];
        const range = visibleIds.slice(lo, hi + 1);
        const merged = Array.from(new Set([...selectedIds, ...range]));
        onSelectIds(merged);
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      toggleOne(id);
    } else {
      onSelectIds([id]);
      lastClickedIdRef.current = id;
    }
  };

  const renderStatusCell = (dl: Download) => {
    if (dl.status === 'completed') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#2BA1B9]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#094154]">
          <CheckCircle2 size={12} className="text-[#2BA1B9]" />
          {t('table.statusComplete')}
        </span>
      );
    }
    if (dl.status === 'error') {
      return (
        <span
          title={dl.errorMessage || t('table.statusError')}
          className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700"
        >
          <AlertCircle size={12} />
          {t('table.statusError')}
        </span>
      );
    }
    if (dl.status === 'queued') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C1CCDF]/45 px-2.5 py-0.5 text-[11px] font-medium text-[#094154]/80">
          <Clock size={12} className="text-[#4D909D]" />
          {t('table.statusQueued')}
        </span>
      );
    }

    if (dl.status === 'assembling') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#2BA1B9]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#094154]">
          <span className="h-1.5 w-1.5 animate-ping rounded-full bg-[#2BA1B9]" />
          <span className="truncate max-w-[130px]">{tStatus(dl.statusText) || t('table.statusFinalizing')}</span>
        </span>
      );
    }

    const isPaused = dl.status === 'paused';
    const pct = Math.min(100, Math.max(0, dl.progress || 0));

    return (
      <div className="flex items-center gap-2 min-w-[130px]">
        <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-[#C1CCDF]/55">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isPaused ? 'bg-[#C5B095]' : 'bg-[#2BA1B9]'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="flex items-center gap-1 text-[11px] font-semibold text-[#094154] tabular-nums">
          {isPaused && <PauseCircle size={12} className="text-[#C5B095]" />}
          {pct.toFixed(1)}%
        </span>
      </div>
    );
  };

  const columns: { key: SortKey; label: string; width: string; align?: string }[] = [
    { key: 'fileName', label: t('table.colFileName'), width: 'w-[28%] min-w-[210px]' },
    { key: 'queueName', label: t('table.colQueue'), width: 'w-[54px] text-center', align: 'justify-center' },
    { key: 'totalSize', label: t('table.colSize'), width: 'w-[104px]' },
    { key: 'progress', label: t('table.colStatus'), width: 'w-[160px]' },
    { key: 'timeLeftSec', label: t('table.colTimeLeft'), width: 'w-[108px]' },
    { key: 'transferRate', label: t('table.colTransferRate'), width: 'w-[120px]' },
    { key: 'lastTryAt', label: t('table.colLastTry'), width: 'w-[152px]' },
    { key: 'description', label: t('table.colDescription'), width: 'min-w-[130px]' },
  ];

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-white">
      {/* Sub-header strip with view title + bulk select + search */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C1CCDF]/60 bg-[#F8FAFC]/70 px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xs font-bold tracking-tight text-[#094154]">{filterTitle}</h2>
          <span className="rounded-md bg-[#C1CCDF]/45 px-2 py-0.5 text-[11px] font-medium text-[#094154]/80 tabular-nums">
            {downloads.length} {downloads.length === 1 ? t('table.itemSingular') : t('table.itemPlural')}
          </span>
          {sortedDownloads.length > 0 && (
            <>
              <button
                type="button"
                onClick={toggleSelectAll}
                className="rounded-md border border-[#C1CCDF] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#094154] transition-colors hover:border-[#2BA1B9] hover:text-[#2BA1B9]"
              >
                {allVisibleSelected ? t('table.deselectAll') : t('table.selectAll')}
              </button>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={onDeleteSelected}
                  className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200 transition-colors hover:bg-rose-100"
                >
                  <Trash2 size={11} />
                  {t('table.deleteCount', { count: selectedIds.length })}
                </button>
              )}
            </>
          )}
        </div>

        <div className="relative w-36 sm:w-52 md:w-64">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#4D909D]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('table.searchPlaceholder')}
            className="w-full rounded-lg border border-[#C1CCDF] bg-white py-1.5 pr-3 pl-8 text-xs text-[#094154] placeholder-[#094154]/40 transition-colors focus:border-[#2BA1B9] focus:outline-none focus:ring-2 focus:ring-[#2BA1B9]/20"
          />
        </div>
      </div>

      {/* Main Download Table */}
      <div className="flex-1 overflow-auto">
        {sortedDownloads.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="mb-4 flex h-20 w-20 items-center justify-center">
              <AppLogo size={72} />
            </div>
            <h3 className="text-sm font-bold text-[#094154]">{t('table.emptyTitle')}</h3>
            <p className="mt-1 max-w-sm text-xs text-[#094154]/60">
              {t('table.emptyDescPrefix')}{' '}
              <span className="font-semibold text-[#094154]">{t('toolbar.addUrl')}</span>{' '}
              {t('table.emptyDescSuffix')}
            </p>
            <button
              type="button"
              onClick={onAddUrl}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-[#2BA1B9]/25 transition-colors hover:bg-[#4D909D]"
            >
              <Plus size={15} />
              {t('table.addDownloadUrl')}
            </button>
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-[#C1CCDF]/35 backdrop-blur-sm">
              <tr className="border-b border-[#C1CCDF]/85 text-[11px] font-semibold uppercase tracking-wide text-[#094154]/85">
                <th className="w-[38px] px-3 py-2.5 text-center select-none">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    title={t('table.selectAllTooltip')}
                    aria-label="Select all downloads"
                    className="h-3.5 w-3.5 cursor-pointer rounded border-[#C1CCDF] accent-[#2BA1B9]"
                  />
                </th>
                {columns.map((col) => (
                  <th key={col.key} className={`px-3 py-2.5 select-none ${col.width}`}>
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className={`flex w-full items-center gap-1 transition-colors hover:text-[#2BA1B9] ${col.align || ''}`}
                    >
                      <span>{col.label}</span>
                      <ArrowUpDown
                        size={11}
                        className={sortKey === col.key ? 'text-[#2BA1B9]' : 'opacity-35'}
                      />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#C1CCDF]/40 text-xs">
              {sortedDownloads.map((dl) => {
                const selected = selectedIds.includes(dl.id);
                const isActive = dl.status === 'downloading' || dl.status === 'connecting';

                return (
                  <tr
                    key={dl.id}
                    onClick={(e) => handleRowClick(e, dl.id)}
                    onDoubleClick={() =>
                      dl.status === 'completed' ? onOpenFile(dl) : onOpenProgress(dl)
                    }
                    onContextMenu={(e) => {
                      if (!selectedIds.includes(dl.id)) {
                        onSelectIds([dl.id]);
                      }
                      onContextMenu(e, dl);
                    }}
                    className={`group cursor-pointer transition-colors ${
                      selected
                        ? 'bg-[#2BA1B9]/12 text-[#094154]'
                        : 'hover:bg-[#C1CCDF]/20 text-[#094154]'
                    }`}
                  >
                    {/* Selection Checkbox */}
                    <td
                      onClick={(e) => e.stopPropagation()}
                      className={`px-3 py-2.5 text-center ${selected ? 'border-l-2 border-[#2BA1B9]' : 'border-l-2 border-transparent'}`}
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleOne(dl.id)}
                        aria-label={`Select ${dl.fileName}`}
                        className="h-3.5 w-3.5 cursor-pointer rounded border-[#C1CCDF] accent-[#2BA1B9]"
                      />
                    </td>

                    {/* File Name */}
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {(() => {
                          const badge = fileBadgeForCategory(dl.category);
                          return (
                            <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${badge.bg}`}>
                              {badge.icon}
                            </div>
                          );
                        })()}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-semibold text-[#094154]" title={dl.fileName}>
                              {dl.fileName}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenProgress(dl);
                              }}
                              title={t('table.openProgressTooltip')}
                              className="opacity-0 transition-opacity group-hover:opacity-100 rounded p-0.5 text-[#4D909D] hover:bg-[#2BA1B9]/15 hover:text-[#2BA1B9]"
                            >
                              <ExternalLink size={12} />
                            </button>
                          </div>
                          <div className="truncate text-[10px] text-[#094154]/50" title={dl.url}>
                            {tCat(dl.category)} • {t('table.connShort', { count: dl.connections })}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Q (Queue) */}
                    <td className="px-3 py-2.5 text-center">
                      <span
                        title={dl.queueName}
                        className="inline-flex h-5 min-w-[22px] items-center justify-center rounded-md bg-[#C1CCDF]/45 px-1.5 text-[10px] font-bold text-[#094154]"
                      >
                        {queueBadgeLabel(dl.queueName)}
                      </span>
                    </td>

                    {/* Size */}
                    <td className="px-3 py-2.5 font-medium text-[#094154]/85 tabular-nums whitespace-nowrap">
                      {dl.totalSize > 0 ? formatBytes(dl.totalSize) : dl.downloaded > 0 ? formatBytes(dl.downloaded) : t('common.unknown')}
                    </td>

                    {/* Status */}
                    <td className="px-3 py-2.5">{renderStatusCell(dl)}</td>

                    {/* Time left */}
                    <td className="px-3 py-2.5 text-[#094154]/75 tabular-nums whitespace-nowrap">
                      {isActive ? formatETA(dl.timeLeftSec) : '—'}
                    </td>

                    {/* Transfer rate */}
                    <td className="px-3 py-2.5 font-semibold tabular-nums whitespace-nowrap">
                      {isActive && dl.transferRate > 0 ? (
                        <span className="text-[#2BA1B9]">{formatSpeed(dl.transferRate)}</span>
                      ) : (
                        <span className="text-[#094154]/40">—</span>
                      )}
                    </td>

                    {/* Last Try Date */}
                    <td className="px-3 py-2.5 text-[#094154]/65 tabular-nums whitespace-nowrap">
                      {formatDate(dl.lastTryAt || dl.createdAt)}
                    </td>

                    {/* Description */}
                    <td className="px-3 py-2.5 text-[#094154]/65 truncate max-w-[200px]" title={dl.description}>
                      {dl.description || '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
};
