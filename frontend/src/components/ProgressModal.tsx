import React, { useEffect, useState } from 'react';
import {
  Pause,
  Play,
  ChevronsUp,
  ChevronsDown,
  Copy,
  Check,
  Gauge,
  CheckSquare,
  Activity,
  FolderOpen,
  FileCheck2,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import type { CompletionAction, Download, ProgressSnapshot } from '../types';
import { formatBytes, formatETA, formatSpeed } from '../utils/format';
import { SegmentVisualizer } from './SegmentVisualizer';
import { useI18n } from '../i18n';

interface ProgressModalProps {
  download: Download;
  snapshot: ProgressSnapshot | null;
  onClose: () => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onOpenFile: (id: string) => void;
  onOpenFolder: (id: string) => void;
  onUpdateSpeedLimit: (id: string, limitBPS: number) => void;
  onUpdateCompletionAction: (id: string, action: CompletionAction) => void;
}

type ModalTab = 'status' | 'limiter' | 'completion';

const SPEED_PRESETS = [
  { label: '256 KB/s', bps: 256 * 1024 },
  { label: '512 KB/s', bps: 512 * 1024 },
  { label: '1 MB/s', bps: 1024 * 1024 },
  { label: '5 MB/s', bps: 5 * 1024 * 1024 },
  { label: '10 MB/s', bps: 10 * 1024 * 1024 },
];

export const ProgressModal: React.FC<ProgressModalProps> = ({
  download,
  snapshot,
  onClose: _onClose,
  onPause,
  onResume,
  onCancel,
  onOpenFile,
  onOpenFolder,
  onUpdateSpeedLimit,
  onUpdateCompletionAction,
}) => {
  const { t, tStatus } = useI18n();
  const [activeTab, setActiveTab] = useState<ModalTab>('status');
  const [showDetails, setShowDetails] = useState(true);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Speed Limiter Tab local state
  const currentLimitBPS = snapshot?.speedLimitBps ?? download.speedLimitBps ?? 0;
  const [limitEnabled, setLimitEnabled] = useState(currentLimitBPS > 0);
  const [limitValue, setLimitValue] = useState<string>(() => {
    if (currentLimitBPS >= 1024 * 1024) return (currentLimitBPS / (1024 * 1024)).toFixed(1);
    if (currentLimitBPS > 0) return String(Math.round(currentLimitBPS / 1024));
    return '1024';
  });
  const [limitUnit, setLimitUnit] = useState<'KB' | 'MB'>(
    currentLimitBPS >= 1024 * 1024 ? 'MB' : 'KB'
  );

  // Completion options local state
  const [compAction, setCompAction] = useState<CompletionAction>(
    download.completionAction ?? {
      notify: true,
      openFile: false,
      openFolder: false,
      quitApp: false,
    }
  );

  useEffect(() => {
    setCompAction(
      download.completionAction ?? {
        notify: true,
        openFile: false,
        openFolder: false,
        quitApp: false,
      }
    );
  }, [download.id]);

  const status = snapshot?.status ?? download.status;
  const statusText = snapshot?.statusText ?? download.statusText;
  const totalSize = snapshot?.totalSize ?? download.totalSize;
  const downloaded = snapshot?.downloaded ?? download.downloaded;
  const progress = Math.min(100, Math.max(0, snapshot?.progress ?? download.progress ?? 0));
  const transferRate = snapshot?.transferRate ?? download.transferRate ?? 0;
  const timeLeftSec = snapshot?.timeLeftSec ?? download.timeLeftSec ?? -1;
  const resumeCapable = snapshot?.resumeCapable ?? download.resumeCapable;
  const errorMessage = snapshot?.errorMessage ?? download.errorMessage;
  const chunks = snapshot?.chunks ?? [];

  const isActive = status === 'downloading' || status === 'connecting' || status === 'assembling';
  const isCompleted = status === 'completed';

  const handleCopyUrl = () => {
    navigator.clipboard?.writeText(download.url);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1500);
  };

  const applySpeedLimit = (enabled: boolean, valStr = limitValue, unit = limitUnit) => {
    setLimitEnabled(enabled);
    if (!enabled) {
      onUpdateSpeedLimit(download.id, 0);
      return;
    }
    const num = parseFloat(valStr);
    if (Number.isNaN(num) || num <= 0) return;
    const bps = Math.round(num * (unit === 'MB' ? 1024 * 1024 : 1024));
    onUpdateSpeedLimit(download.id, bps);
  };

  const toggleCompletionFlag = (key: keyof CompletionAction) => {
    const next = { ...compAction, [key]: !compAction[key] };
    setCompAction(next);
    onUpdateCompletionAction(download.id, next);
  };

  const isPaused = status === 'paused';
  const isError = status === 'error';
  const pctBadgeCls = isCompleted
    ? 'bg-emerald-500 text-white'
    : isPaused
    ? 'bg-[#C5B095] text-[#094154]'
    : isError
    ? 'bg-rose-500 text-white'
    : 'bg-[#2BA1B9] text-white';

  const mainBarCls = isCompleted
    ? 'bg-gradient-to-r from-emerald-500 to-[#2BA1B9]'
    : isPaused
    ? 'bg-gradient-to-r from-[#C5B095] to-[#B09472]'
    : isError
    ? 'bg-rose-500'
    : 'bg-gradient-to-r from-[#2BA1B9] via-[#4D909D] to-[#C5B095]';

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-white text-[#094154]">
      {/* IDM-Style Tabs + Compact Live Status Pill (no duplicate dark titlebar) */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#C1CCDF]/80 bg-[#F8FAFC] px-4 pt-2">
        <div className="flex items-center gap-1">
          {[
            { id: 'status' as ModalTab, label: t('progress.tabStatus'), icon: <Activity size={13} />, accent: 'border-[#2BA1B9]', iconCls: 'text-[#2BA1B9]' },
            { id: 'limiter' as ModalTab, label: t('progress.tabLimiter'), icon: <Gauge size={13} />, accent: 'border-[#8C6839]', iconCls: 'text-[#8C6839]' },
            { id: 'completion' as ModalTab, label: t('progress.tabCompletion'), icon: <CheckSquare size={13} />, accent: 'border-emerald-600', iconCls: 'text-emerald-600' },
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 rounded-t-lg border-b-2 px-3.5 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? `${tab.accent} bg-white text-[#094154]`
                    : 'border-transparent text-[#094154]/60 hover:bg-[#C1CCDF]/20 hover:text-[#094154]'
                }`}
              >
                <span className={active ? tab.iconCls : 'text-[#094154]/45'}>{tab.icon}</span>
                {tab.label}
                {tab.id === 'limiter' && limitEnabled && (
                  <span className="ml-1 h-1.5 w-1.5 rounded-full bg-[#8C6839]" />
                )}
              </button>
            );
          })}
        </div>

        <div className="mb-1.5 flex shrink-0 items-center gap-2">
          <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold tabular-nums ${pctBadgeCls}`}>
            {progress.toFixed(1)}%
          </span>
          <span className="text-[11px] font-semibold text-[#094154]/70 tabular-nums">
            {isActive ? formatSpeed(transferRate) : tStatus(statusText || status)}
          </span>
        </div>
      </div>

        {/* Tab Content */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-white p-5">
          {activeTab === 'status' && (
            <div className="space-y-4">
              {/* File Name + Active URL Pill */}
              <div className="space-y-1.5 rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] px-3.5 py-2.5">
                <div className="truncate text-xs font-bold text-[#094154]" title={download.fileName}>
                  {download.fileName}
                </div>
                <div className="flex items-center gap-2">
                  <span className="truncate text-[11px] font-medium text-[#094154]/65" title={download.url}>
                    {download.url}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    title={t('common.copyUrl')}
                    className="ml-auto shrink-0 rounded-md p-1 text-[#8C6839] transition-colors hover:bg-[#C5B095]/25 hover:text-[#094154]"
                  >
                    {copiedUrl ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                  </button>
                </div>
              </div>

              {/* Info Panel (2-column clean key-value metrics) */}
              <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 rounded-xl border border-[#C1CCDF]/75 bg-gradient-to-br from-white to-[#F8FAFC] p-4 text-xs shadow-[0_1px_2px_rgba(9,65,84,0.03)]">
                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">{t('progress.status')}</span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      isActive
                        ? 'bg-[#2BA1B9]/12 text-[#094154]'
                        : isCompleted
                        ? 'bg-emerald-50 text-emerald-700'
                        : isError
                        ? 'bg-rose-50 text-rose-700'
                        : 'bg-[#C5B095]/28 text-[#7A572C]'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        isActive
                          ? 'animate-pulse bg-[#2BA1B9]'
                          : isCompleted
                          ? 'bg-emerald-500'
                          : isError
                          ? 'bg-rose-500'
                          : 'bg-[#8C6839]'
                      }`}
                    />
                    {tStatus(statusText || status)}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">{t('progress.fileSize')}</span>
                  <span className="font-semibold text-[#094154] tabular-nums">
                    {totalSize > 0 ? formatBytes(totalSize) : t('common.unknown')}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">{t('progress.downloaded')}</span>
                  <span className="font-semibold text-[#094154] tabular-nums">
                    {formatBytes(downloaded)}{' '}
                    <span className={isPaused ? 'text-[#8C6839]' : isCompleted ? 'text-emerald-600' : 'text-[#2BA1B9]'}>
                      ({progress.toFixed(2)}%)
                    </span>
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">{t('progress.transferRate')}</span>
                  <span className={`font-bold tabular-nums ${isActive ? 'text-[#2BA1B9]' : 'text-[#8C6839]'}`}>
                    {isActive ? formatSpeed(transferRate) : '0 KB/sec'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">{t('progress.timeLeft')}</span>
                  <span className="font-semibold text-[#7A572C] tabular-nums">
                    {isCompleted ? t('common.done') : isActive ? formatETA(timeLeftSec) : '—'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">{t('progress.resumeCapable')}</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      resumeCapable
                        ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                        : 'bg-[#C5B095]/30 text-[#7A572C] ring-1 ring-[#C5B095]/60'
                    }`}
                  >
                    {resumeCapable ? (
                      <>
                        <ShieldCheck size={12} className="text-emerald-600" /> {t('common.yes')}
                      </>
                    ) : (
                      <>
                        <ShieldAlert size={12} className="text-[#8C6839]" /> {t('common.no')}
                      </>
                    )}
                  </span>
                </div>
              </div>

              {errorMessage && status === 'error' && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                  <span className="font-semibold">{t('common.error')}:</span> {errorMessage}
                </div>
              )}

              {/* Main Progress Bar */}
              <div className="space-y-1.5">
                <div className="relative h-3.5 w-full overflow-hidden rounded-full bg-[#C1CCDF]/45">
                  <div
                    className={`relative h-full rounded-full transition-all duration-300 ${mainBarCls} ${
                      isActive ? 'progress-shimmer' : ''
                    }`}
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>

              {/* Action Buttons Row */}
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => setShowDetails((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#094154] transition-colors hover:border-[#C5B095] hover:bg-[#C5B095]/15"
                >
                  {showDetails ? (
                    <>
                      <ChevronsUp size={14} className="text-[#8C6839]" />
                      &laquo; {t('progress.hideDetails')}
                    </>
                  ) : (
                    <>
                      <ChevronsDown size={14} className="text-[#8C6839]" />
                      {t('progress.showDetails')} &raquo;
                    </>
                  )}
                </button>

                <div className="flex items-center gap-2">
                  {isCompleted ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenFile(download.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700"
                      >
                        <FileCheck2 size={14} /> {t('common.openFile')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenFolder(download.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#C5B095] bg-[#C5B095]/15 px-4 py-2 text-xs font-semibold text-[#094154] transition-colors hover:bg-[#C5B095]/30"
                      >
                        <FolderOpen size={14} className="text-[#8C6839]" /> {t('common.openFolder')}
                      </button>
                    </>
                  ) : (
                    <>
                      {isActive ? (
                        <button
                          type="button"
                          onClick={() => onPause(download.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#C5B095] px-4 py-2 text-xs font-semibold text-[#094154] shadow-sm transition-colors hover:bg-[#b59c7d]"
                        >
                          <Pause size={14} /> {t('common.pause')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onResume(download.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-[#2BA1B9]/25 transition-colors hover:bg-[#4D909D]"
                        >
                          <Play size={14} /> {t('common.resume')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onCancel(download.id)}
                        className="rounded-xl border border-rose-200 bg-rose-50/60 px-4 py-2 text-xs font-semibold text-rose-700 transition-colors hover:border-rose-300 hover:bg-rose-100"
                      >
                        {t('common.cancel')}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Expandable Details Section */}
              {showDetails && (
                <div className="mt-3 space-y-3 border-t border-[#C1CCDF]/70 pt-4">
                  <SegmentVisualizer chunks={chunks} totalSize={totalSize} />

                  {/* Connections Table: N. | Downloaded | Info */}
                  <div className="overflow-hidden rounded-xl border border-[#C1CCDF]/80">
                    <div className="max-h-44 overflow-y-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead className="sticky top-0 bg-[#F8FAFC] text-[11px] font-semibold text-[#094154]">
                          <tr className="border-b border-[#C1CCDF]/75">
                            <th className="w-14 px-3 py-2">N.</th>
                            <th className="w-36 px-3 py-2">{t('progress.colDownloaded')}</th>
                            <th className="px-3 py-2">{t('progress.colInfo')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#C1CCDF]/40 bg-white">
                          {chunks.length === 0 ? (
                            <tr>
                              <td colSpan={3} className="px-3 py-4 text-center text-[#094154]/50">
                                {t('progress.waitingSegments')}
                              </td>
                            </tr>
                          ) : (
                            chunks.map((c) => (
                              <tr key={c.index} className="hover:bg-[#F8FAFC]">
                                <td className="px-3 py-1.5 font-bold text-[#094154] tabular-nums">
                                  {c.index}
                                </td>
                                <td className="px-3 py-1.5 font-medium text-[#094154]/85 tabular-nums">
                                  {formatBytes(c.downloaded)}
                                </td>
                                <td className="px-3 py-1.5">
                                  <span className="inline-flex items-center gap-1.5 text-[#094154]/85">
                                    <span
                                      className={`h-1.5 w-1.5 rounded-full ${
                                        c.status === 'downloading'
                                          ? 'bg-[#2BA1B9]'
                                          : c.status === 'completed'
                                          ? 'bg-emerald-500'
                                          : c.status === 'paused'
                                          ? 'bg-[#C5B095]'
                                          : c.status === 'error'
                                          ? 'bg-rose-500'
                                          : 'bg-[#4D909D]'
                                      }`}
                                    />
                                    {tStatus(c.info)}
                                  </span>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Speed Limiter Tab */}
          {activeTab === 'limiter' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-[#C5B095]/60 bg-[#C5B095]/12 p-4">
                <div>
                  <h4 className="text-xs font-bold text-[#094154]">{t('progress.useLimiter')}</h4>
                  <p className="mt-0.5 text-[11px] text-[#094154]/65">
                    {t('progress.useLimiterDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={limitEnabled}
                  onClick={() => applySpeedLimit(!limitEnabled)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    limitEnabled ? 'bg-[#8C6839]' : 'bg-[#C1CCDF]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      limitEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className={`space-y-3 transition-opacity ${limitEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none'}`}>
                <label className="block text-xs font-semibold text-[#094154]">
                  {t('progress.maxSpeed')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={limitValue}
                    onChange={(e) => setLimitValue(e.target.value)}
                    className="w-36 rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs font-semibold text-[#094154] tabular-nums focus:border-[#8C6839] focus:outline-none focus:ring-2 focus:ring-[#C5B095]/30"
                  />
                  <select
                    value={limitUnit}
                    onChange={(e) => setLimitUnit(e.target.value as 'KB' | 'MB')}
                    className="rounded-xl border border-[#C1CCDF] bg-white px-3 py-2 text-xs font-semibold text-[#094154] focus:border-[#8C6839] focus:outline-none"
                  >
                    <option value="KB">KB/sec</option>
                    <option value="MB">MB/sec</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => applySpeedLimit(true)}
                    className="rounded-xl bg-[#C5B095] px-4 py-2 text-xs font-semibold text-[#094154] transition-colors hover:bg-[#b59c7d]"
                  >
                    {t('progress.applyLive')}
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {SPEED_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        const isMB = p.bps >= 1024 * 1024;
                        const val = isMB ? String(p.bps / (1024 * 1024)) : String(p.bps / 1024);
                        setLimitUnit(isMB ? 'MB' : 'KB');
                        setLimitValue(val);
                        applySpeedLimit(true, val, isMB ? 'MB' : 'KB');
                      }}
                      className="rounded-lg border border-[#C5B095]/55 bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-medium text-[#7A572C] transition-colors hover:border-[#8C6839] hover:bg-[#C5B095]/20"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-[#C5B095]/45 bg-[#C5B095]/18 px-3.5 py-2.5 text-[11px] text-[#7A572C]">
                {t('progress.currentCap')}{' '}
                <span className="font-bold text-[#094154]">
                  {currentLimitBPS > 0 ? formatSpeed(currentLimitBPS) : t('common.unlimited')}
                </span>
              </div>
            </div>
          )}

          {/* Options on Completion Tab */}
          {activeTab === 'completion' && (
            <div className="space-y-3">
              <p className="text-xs text-[#094154]/70">
                {t('progress.completionIntro')}
              </p>

              {[
                {
                  key: 'notify' as const,
                  title: t('progress.optNotifyTitle'),
                  desc: t('progress.optNotifyDesc'),
                  dot: 'bg-emerald-500',
                  border: 'hover:border-emerald-300',
                },
                {
                  key: 'openFile' as const,
                  title: t('progress.optOpenFileTitle'),
                  desc: t('progress.optOpenFileDesc'),
                  dot: 'bg-[#2BA1B9]',
                  border: 'hover:border-[#2BA1B9]/70',
                },
                {
                  key: 'openFolder' as const,
                  title: t('progress.optOpenFolderTitle'),
                  desc: t('progress.optOpenFolderDesc'),
                  dot: 'bg-[#8C6839]',
                  border: 'hover:border-[#C5B095]',
                },
                {
                  key: 'quitApp' as const,
                  title: t('progress.optQuitTitle'),
                  desc: t('progress.optQuitDesc'),
                  dot: 'bg-rose-500',
                  border: 'hover:border-rose-300',
                },
              ].map((opt) => (
                <label
                  key={opt.key}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border border-[#C1CCDF]/75 bg-[#F8FAFC] p-3.5 transition-colors ${opt.border}`}
                >
                  <input
                    type="checkbox"
                    checked={compAction[opt.key]}
                    onChange={() => toggleCompletionFlag(opt.key)}
                    className="mt-0.5 h-4 w-4 rounded border-[#C1CCDF] accent-[#2BA1B9]"
                  />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#094154]">
                      <span className={`h-2 w-2 rounded-full ${opt.dot}`} />
                      {opt.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#094154]/60">{opt.desc}</div>
                  </div>
                </label>
              ))}
            </div>
          )}
        </div>
    </div>
  );
};
