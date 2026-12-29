import React, { useState } from 'react';
import {
  X,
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
} from 'lucide-react';
import type { AddDownloadRequest, AppSettings, Category, ProbeResult, Queue } from '../types';
import { formatBytes } from '../utils/format';
import api from '../services/bridge';

interface AddUrlModalProps {
  settings: AppSettings;
  categories: Category[];
  queues: Queue[];
  onClose: () => void;
  onSubmit: (req: AddDownloadRequest) => Promise<void>;
}

export const AddUrlModal: React.FC<AddUrlModalProps> = ({
  settings,
  categories,
  queues,
  onClose,
  onSubmit,
}) => {
  const [url, setUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [saveDir, setSaveDir] = useState(settings.defaultSaveDir);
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
  const [probeError, setProbeError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleProbe = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;
    setProbing(true);
    setProbeError('');
    try {
      const res = await api.downloads.probe(trimmed, cookies, userAgent, referer);
      setProbeInfo(res);
      if (!fileName && res.fileName) setFileName(res.fileName);
      if (!category && res.category) setCategory(res.category);
    } catch (err: any) {
      setProbeError(err?.message || String(err));
    } finally {
      setProbing(false);
    }
  };

  const handleBrowse = async () => {
    try {
      const dir = await api.downloads.selectSaveDirectory(saveDir);
      if (dir) setSaveDir(dir);
    } catch {
      // ignore cancel
    }
  };

  const submitDownload = async (startImmediately: boolean) => {
    const trimmed = url.trim();
    if (!trimmed) {
      setProbeError('Please enter a valid HTTP or HTTPS download URL.');
      return;
    }
    setSubmitting(true);
    setProbeError('');
    try {
      await onSubmit({
        url: trimmed,
        fileName: fileName.trim() || undefined,
        saveDir: saveDir.trim() || undefined,
        category: category || undefined,
        queueName,
        connections,
        description: description.trim() || undefined,
        cookies: cookies.trim() || undefined,
        userAgent: userAgent.trim() || undefined,
        referer: referer.trim() || undefined,
        startImmediately,
      });
      onClose();
    } catch (err: any) {
      setProbeError(err?.message || String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#094154]/45 p-4 backdrop-blur-[2px]">
      <div className="flex w-full max-w-[580px] flex-col overflow-hidden rounded-2xl border border-[#C1CCDF] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between bg-[#094154] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2">
            <Link2 size={17} className="text-[#2BA1B9]" />
            <h3 className="text-sm font-semibold">Add New Download</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <X size={17} />
          </button>
        </div>

        {/* Form Body */}
        <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5 text-xs">
          {/* URL Input + Probe */}
          <div className="space-y-1.5">
            <label className="block font-semibold text-[#094154]">Download Address (URL)</label>
            <div className="flex gap-2">
              <input
                type="url"
                autoFocus
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleProbe()}
                placeholder="https://example.com/archive.zip"
                className="flex-1 rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs text-[#094154] placeholder-[#094154]/40 focus:border-[#2BA1B9] focus:outline-none focus:ring-2 focus:ring-[#2BA1B9]/20"
              />
              <button
                type="button"
                disabled={probing || !url.trim()}
                onClick={handleProbe}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-[#F8FAFC] px-3.5 py-2 font-semibold text-[#094154] transition-colors hover:border-[#2BA1B9] hover:bg-[#2BA1B9]/10 disabled:opacity-45"
              >
                {probing ? <Loader2 size={14} className="animate-spin text-[#2BA1B9]" /> : <Search size={14} className="text-[#2BA1B9]" />}
                Inspect
              </button>
            </div>
          </div>

          {/* Probe Metadata Banner */}
          {probeInfo && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2BA1B9]/40 bg-[#2BA1B9]/8 px-3.5 py-2.5 text-[11px] text-[#094154]">
              <div className="flex items-center gap-3">
                <span>
                  Size: <strong className="tabular-nums">{probeInfo.fileSize > 0 ? formatBytes(probeInfo.fileSize) : 'Unknown'}</strong>
                </span>
                <span>
                  Category: <strong>{probeInfo.category}</strong>
                </span>
              </div>
              <span className="inline-flex items-center gap-1 font-semibold">
                {probeInfo.resumeCapable ? (
                  <>
                    <ShieldCheck size={13} className="text-[#2BA1B9]" /> Multi-thread Ready
                  </>
                ) : (
                  <>
                    <ShieldAlert size={13} className="text-[#C5B095]" /> Single Stream
                  </>
                )}
              </span>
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
              <label className="block font-semibold text-[#094154]">Save As (Optional)</label>
              <input
                type="text"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="Auto-detected from server"
                className="w-full rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs text-[#094154] placeholder-[#094154]/40 focus:border-[#2BA1B9] focus:outline-none focus:ring-2 focus:ring-[#2BA1B9]/20"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block font-semibold text-[#094154]">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-[#C1CCDF] bg-white px-3 py-2 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
              >
                <option value="">Auto Detect</option>
                {categories.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Destination Directory */}
          <div className="space-y-1.5">
            <label className="block font-semibold text-[#094154]">Save To Directory</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={saveDir}
                onChange={(e) => setSaveDir(e.target.value)}
                className="flex-1 rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleBrowse}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-[#F8FAFC] px-3 py-2 font-semibold text-[#094154] transition-colors hover:border-[#4D909D] hover:bg-[#C1CCDF]/25"
              >
                <FolderOpen size={14} className="text-[#4D909D]" />
                Browse
              </button>
            </div>
          </div>

          {/* Queue & Connections */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block font-semibold text-[#094154]">Queue</label>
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
                <label className="font-semibold text-[#094154]">Connections</label>
                <span className="rounded-md bg-[#2BA1B9]/15 px-1.5 py-0.5 text-[11px] font-bold text-[#094154] tabular-nums">
                  {connections} threads
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={32}
                value={connections}
                onChange={(e) => setConnections(Number(e.target.value))}
                className="w-full accent-[#2BA1B9] mt-1.5"
              />
            </div>
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label className="block font-semibold text-[#094154]">Description</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional note about this file..."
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
              <span>Advanced Headers (Cookies, User-Agent, Referer)</span>
              {showAdvanced ? <ChevronUp size={15} className="text-[#4D909D]" /> : <ChevronDown size={15} className="text-[#4D909D]" />}
            </button>
            {showAdvanced && (
              <div className="space-y-2.5 border-t border-[#C1CCDF]/70 p-3.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#094154]/75">Cookies</label>
                  <input
                    type="text"
                    value={cookies}
                    onChange={(e) => setCookies(e.target.value)}
                    placeholder="session_id=abc123; token=xyz"
                    className="w-full rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#094154]/75">Referer</label>
                  <input
                    type="text"
                    value={referer}
                    onChange={(e) => setReferer(e.target.value)}
                    placeholder="https://source-page.example/"
                    className="w-full rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#094154]/75">Custom User-Agent</label>
                  <input
                    type="text"
                    value={userAgent}
                    onChange={(e) => setUserAgent(e.target.value)}
                    placeholder="Leave blank to use default NGUN-X User-Agent"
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
            disabled={submitting || !url.trim()}
            onClick={() => submitDownload(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-white px-4 py-2 text-xs font-semibold text-[#094154] transition-colors hover:border-[#4D909D] hover:bg-[#C1CCDF]/20 disabled:opacity-45"
          >
            <Clock size={14} className="text-[#4D909D]" />
            Download Later
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-semibold text-[#094154]/70 hover:bg-[#C1CCDF]/30"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting || !url.trim()}
              onClick={() => submitDownload(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-5 py-2 text-xs font-semibold text-white shadow-sm shadow-[#2BA1B9]/25 transition-colors hover:bg-[#4D909D] disabled:opacity-45"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <DownloadIcon size={14} />}
              Start Download
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
