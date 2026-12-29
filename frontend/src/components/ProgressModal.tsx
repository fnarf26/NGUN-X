import React, { useEffect, useState } from 'react';
import {
  X,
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
  onClose,
  onPause,
  onResume,
  onCancel,
  onOpenFile,
  onOpenFolder,
  onUpdateSpeedLimit,
  onUpdateCompletionAction,
}) => {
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#094154]/40 p-4 backdrop-blur-[2px]">
      <div className="flex w-full max-w-[660px] flex-col overflow-hidden rounded-2xl border border-[#C1CCDF] bg-white shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between bg-[#094154] px-5 py-3.5 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex items-center rounded-lg bg-[#2BA1B9] px-2 py-0.5 text-xs font-bold text-white tabular-nums">
              {progress.toFixed(1)}%
            </span>
            <h3 className="truncate text-sm font-semibold tracking-tight" title={download.fileName}>
              {download.fileName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Minimize to background (download continues)"
            className="rounded-lg p-1 text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <X size={17} />
          </button>
        </div>

        {/* IDM-Style Tabs: Download status | Speed Limiter | Options on completion */}
        <div className="flex items-center gap-1 border-b border-[#C1CCDF]/80 bg-[#F8FAFC] px-4 pt-2">
          {[
            { id: 'status' as ModalTab, label: 'Download status', icon: <Activity size={13} /> },
            { id: 'limiter' as ModalTab, label: 'Speed Limiter', icon: <Gauge size={13} /> },
            { id: 'completion' as ModalTab, label: 'Options on completion', icon: <CheckSquare size={13} /> },
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 rounded-t-lg border-b-2 px-3.5 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-[#2BA1B9] bg-white text-[#094154]'
                    : 'border-transparent text-[#094154]/60 hover:bg-[#C1CCDF]/25 hover:text-[#094154]'
                }`}
              >
                <span className={active ? 'text-[#2BA1B9]' : 'text-[#4D909D]'}>{tab.icon}</span>
                {tab.label}
                {tab.id === 'limiter' && limitEnabled && (
                  <span className="ml-1 h-1.5 w-1.5 rounded-full bg-[#C5B095]" />
                )}
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        <div className="p-5">
          {activeTab === 'status' && (
            <div className="space-y-4">
              {/* Active URL Pill */}
              <div className="flex items-center gap-2 rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] px-3 py-2">
                <span className="truncate text-[11px] font-medium text-[#094154]/80" title={download.url}>
                  {download.url}
                </span>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  title="Copy URL"
                  className="ml-auto shrink-0 rounded-md p-1 text-[#4D909D] transition-colors hover:bg-[#C1CCDF]/40 hover:text-[#094154]"
                >
                  {copiedUrl ? <Check size={13} className="text-[#2BA1B9]" /> : <Copy size={13} />}
                </button>
              </div>

              {/* Info Panel (2-column clean key-value metrics) */}
              <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 rounded-xl border border-[#C1CCDF]/65 bg-white p-4 text-xs shadow-[0_1px_2px_rgba(9,65,84,0.03)]">
                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">Status</span>
                  <span className="flex items-center gap-1.5 font-semibold text-[#094154]">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        isActive
                          ? 'animate-pulse bg-[#2BA1B9]'
                          : isCompleted
                          ? 'bg-emerald-500'
                          : status === 'error'
                          ? 'bg-rose-500'
                          : 'bg-[#C5B095]'
                      }`}
                    />
                    {statusText || status}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">File size</span>
                  <span className="font-semibold text-[#094154] tabular-nums">
                    {totalSize > 0 ? formatBytes(totalSize) : 'Unknown'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">Downloaded</span>
                  <span className="font-semibold text-[#094154] tabular-nums">
                    {formatBytes(downloaded)}{' '}
                    <span className="text-[#2BA1B9]">({progress.toFixed(2)}%)</span>
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">Transfer rate</span>
                  <span className="font-bold text-[#2BA1B9] tabular-nums">
                    {isActive ? formatSpeed(transferRate) : '0 KB/sec'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">Time left</span>
                  <span className="font-semibold text-[#094154] tabular-nums">
                    {isCompleted ? 'Done' : isActive ? formatETA(timeLeftSec) : '—'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#094154]/60">Resume capability</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      resumeCapable
                        ? 'bg-[#2BA1B9]/12 text-[#094154]'
                        : 'bg-[#C5B095]/30 text-[#094154]'
                    }`}
                  >
                    {resumeCapable ? (
                      <>
                        <ShieldCheck size={12} className="text-[#2BA1B9]" /> Yes
                      </>
                    ) : (
                      <>
                        <ShieldAlert size={12} className="text-[#C5B095]" /> No
                      </>
                    )}
                  </span>
                </div>
              </div>

              {errorMessage && status === 'error' && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                  <span className="font-semibold">Error:</span> {errorMessage}
                </div>
              )}

              {/* Main Progress Bar (#2BA1B9) */}
              <div className="space-y-1.5">
                <div className="relative h-3.5 w-full overflow-hidden rounded-full bg-[#C1CCDF]/45">
                  <div
                    className={`relative h-full rounded-full bg-gradient-to-r from-[#2BA1B9] to-[#4D909D] transition-all duration-300 ${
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#094154] transition-colors hover:border-[#4D909D] hover:bg-[#C1CCDF]/25"
                >
                  {showDetails ? (
                    <>
                      <ChevronsUp size={14} className="text-[#4D909D]" />
                      &laquo; Hide details
                    </>
                  ) : (
                    <>
                      <ChevronsDown size={14} className="text-[#4D909D]" />
                      Show details &raquo;
                    </>
                  )}
                </button>

                <div className="flex items-center gap-2">
                  {isCompleted ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenFile(download.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#4D909D]"
                      >
                        <FileCheck2 size={14} /> Open File
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenFolder(download.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-white px-4 py-2 text-xs font-semibold text-[#094154] transition-colors hover:bg-[#F8FAFC]"
                      >
                        <FolderOpen size={14} className="text-[#4D909D]" /> Open Folder
                      </button>
                    </>
                  ) : (
                    <>
                      {isActive ? (
                        <button
                          type="button"
                          onClick={() => onPause(download.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-[#2BA1B9]/25 transition-colors hover:bg-[#4D909D]"
                        >
                          <Pause size={14} /> Pause
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onResume(download.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-[#2BA1B9]/25 transition-colors hover:bg-[#4D909D]"
                        >
                          <Play size={14} /> Resume
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onCancel(download.id)}
                        className="rounded-xl border border-[#C1CCDF] bg-white px-4 py-2 text-xs font-semibold text-[#094154] transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Expandable Details Section (Wajib Ada seperti Referensi Gambar 1) */}
              {showDetails && (
                <div className="mt-3 space-y-3 border-t border-[#C1CCDF]/70 pt-4">
                  <SegmentVisualizer chunks={chunks} totalSize={totalSize} />

                  {/* Connections Table: N. | Downloaded | Info */}
                  <div className="overflow-hidden rounded-xl border border-[#C1CCDF]/80">
                    <div className="max-h-44 overflow-y-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead className="sticky top-0 bg-[#C1CCDF]/35 text-[11px] font-semibold text-[#094154]">
                          <tr className="border-b border-[#C1CCDF]/75">
                            <th className="w-14 px-3 py-2">N.</th>
                            <th className="w-36 px-3 py-2">Downloaded</th>
                            <th className="px-3 py-2">Info</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#C1CCDF]/40 bg-white">
                          {chunks.length === 0 ? (
                            <tr>
                              <td colSpan={3} className="px-3 py-4 text-center text-[#094154]/50">
                                Waiting for connection segments...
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
                                          ? 'bg-[#094154]'
                                          : c.status === 'paused'
                                          ? 'bg-[#C5B095]'
                                          : c.status === 'error'
                                          ? 'bg-rose-500'
                                          : 'bg-[#4D909D]'
                                      }`}
                                    />
                                    {c.info}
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
              <div className="flex items-center justify-between rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-4">
                <div>
                  <h4 className="text-xs font-bold text-[#094154]">Use speed limiter for this download</h4>
                  <p className="mt-0.5 text-[11px] text-[#094154]/60">
                    Token-bucket rate limiter takes effect immediately without pausing connections.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={limitEnabled}
                  onClick={() => applySpeedLimit(!limitEnabled)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    limitEnabled ? 'bg-[#2BA1B9]' : 'bg-[#C1CCDF]'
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
                  Maximum download speed
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={limitValue}
                    onChange={(e) => setLimitValue(e.target.value)}
                    className="w-36 rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs font-semibold text-[#094154] tabular-nums focus:border-[#2BA1B9] focus:outline-none focus:ring-2 focus:ring-[#2BA1B9]/20"
                  />
                  <select
                    value={limitUnit}
                    onChange={(e) => setLimitUnit(e.target.value as 'KB' | 'MB')}
                    className="rounded-xl border border-[#C1CCDF] bg-white px-3 py-2 text-xs font-semibold text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  >
                    <option value="KB">KB/sec</option>
                    <option value="MB">MB/sec</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => applySpeedLimit(true)}
                    className="rounded-xl bg-[#2BA1B9] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#4D909D]"
                  >
                    Apply Live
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
                      className="rounded-lg border border-[#C1CCDF] bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-medium text-[#094154] transition-colors hover:border-[#2BA1B9] hover:bg-[#2BA1B9]/10"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl bg-[#C5B095]/20 px-3.5 py-2.5 text-[11px] text-[#094154]">
                Current per-download cap:{' '}
                <span className="font-bold">
                  {currentLimitBPS > 0 ? formatSpeed(currentLimitBPS) : 'Unlimited'}
                </span>
              </div>
            </div>
          )}

          {/* Options on Completion Tab */}
          {activeTab === 'completion' && (
            <div className="space-y-3">
              <p className="text-xs text-[#094154]/70">
                Choose automatic actions NGUN-X should execute once this file finishes downloading:
              </p>

              {[
                {
                  key: 'notify' as const,
                  title: 'Show download complete notification',
                  desc: 'Display a completion banner when all segments have been verified.',
                },
                {
                  key: 'openFile' as const,
                  title: 'Open downloaded file automatically',
                  desc: 'Launch the file using your operating system default application.',
                },
                {
                  key: 'openFolder' as const,
                  title: 'Open containing folder on completion',
                  desc: 'Highlight the saved file inside Windows Explorer or Linux file manager.',
                },
                {
                  key: 'quitApp' as const,
                  title: 'Exit NGUN-X when all active downloads complete',
                  desc: 'Automatically close the application once no other downloads remain active.',
                },
              ].map((opt) => (
                <label
                  key={opt.key}
                  className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#C1CCDF]/75 bg-[#F8FAFC] p-3.5 transition-colors hover:border-[#2BA1B9]/60"
                >
                  <input
                    type="checkbox"
                    checked={compAction[opt.key]}
                    onChange={() => toggleCompletionFlag(opt.key)}
                    className="mt-0.5 h-4 w-4 rounded border-[#C1CCDF] accent-[#2BA1B9]"
                  />
                  <div>
                    <div className="text-xs font-semibold text-[#094154]">{opt.title}</div>
                    <div className="mt-0.5 text-[11px] text-[#094154]/60">{opt.desc}</div>
                  </div>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
