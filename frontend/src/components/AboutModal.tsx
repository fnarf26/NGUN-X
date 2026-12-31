import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Globe,
  Loader2,
  PackageCheck,
  RefreshCw,
  Rocket,
  Sparkles,
  X,
} from 'lucide-react';
import { AppLogo } from './AppLogo';
import api from '../services/bridge';
import type { UpdateCheckResult, UpdateDownloadState } from '../types';
import { formatBytes, formatSpeed } from '../utils/format';

interface AboutModalProps {
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ onClose }) => {
  const [appVersion, setAppVersion] = useState('1.2.0');
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<UpdateCheckResult | null>(null);
  const [checkError, setCheckError] = useState('');
  const [dlState, setDlState] = useState<UpdateDownloadState>({
    status: 'idle',
    latestVersion: '',
    assetName: '',
    filePath: '',
    downloaded: 0,
    totalSize: 0,
    progress: 0,
    transferRate: 0,
  });
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    let mounted = true;
    api.updater
      .version()
      .then((v) => {
        if (mounted && v) setAppVersion(v);
      })
      .catch(() => {});

    api.updater
      .status()
      .then((st) => {
        if (mounted && st && st.status !== 'idle') {
          setDlState(st);
        }
      })
      .catch(() => {});

    const unsub = api.events.on<UpdateDownloadState>('update:progress', (st) => {
      if (mounted && st) {
        setDlState(st);
      }
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  const handleCheckUpdate = async () => {
    if (checking || dlState.status === 'downloading') return;
    setChecking(true);
    setCheckError('');
    setCheckResult(null);
    try {
      const res = await api.updater.check();
      setCheckResult(res);
      if (res.currentVersion) {
        setAppVersion(res.currentVersion);
      }
      // Automatically download the GitHub Release installer when a newer version is available
      if (res.hasUpdate) {
        try {
          const st = await api.updater.startDownload();
          setDlState(st);
        } catch (dlErr: any) {
          setCheckError(dlErr?.message || 'Gagal memulai unduhan pembaruan.');
        }
      }
    } catch (err: any) {
      setCheckError(err?.message || 'Gagal memeriksa pembaruan dari GitHub.');
    } finally {
      setChecking(false);
    }
  };

  const handleCancelDownload = async () => {
    try {
      await api.updater.cancel();
      setDlState({
        status: 'idle',
        latestVersion: '',
        assetName: '',
        filePath: '',
        downloaded: 0,
        totalSize: 0,
        progress: 0,
        transferRate: 0,
      });
    } catch {
      // ignore
    }
  };

  const handleInstallNow = async () => {
    if (installing) return;
    setInstalling(true);
    setCheckError('');
    try {
      await api.updater.install();
    } catch (err: any) {
      setInstalling(false);
      setCheckError(err?.message || 'Gagal menjalankan installer pembaruan.');
    }
  };

  const isDownloading = dlState.status === 'downloading';
  const isReadyToInstall = dlState.status === 'ready';
  const isInstalling = dlState.status === 'installing' || installing;
  const isUpToDate = !checking && checkResult !== null && !checkResult.hasUpdate && !isDownloading && !isReadyToInstall;

  return (
    <div className="flex h-screen w-screen flex-col justify-between overflow-hidden bg-[#F8FAFC] text-[#094154]">
      {/* Accent top bar */}
      <div className="h-[3px] w-full shrink-0 bg-gradient-to-r from-[#094154] via-[#2BA1B9] to-[#C5B095]" />

      <div className="flex-1 space-y-3.5 overflow-y-auto p-5 text-xs text-[#094154]">
        {/* Brand Header */}
        <div className="flex items-center justify-between rounded-xl bg-gradient-to-r from-[#094154] via-[#0D5168] to-[#146B82] p-4 text-white shadow-sm">
          <div className="flex items-center gap-3.5">
            <AppLogo size={46} />
            <div>
              <div className="text-base font-bold tracking-wider">
                NGUN<span className="text-[#2BA1B9]">-X</span>
              </div>
              <div className="text-[11px] text-white/80">
                Cross-Platform Download Manager
              </div>
            </div>
          </div>
          <span className="rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 font-mono text-[11px] font-bold text-[#C5B095]">
            v{appVersion}
          </span>
        </div>

        <p className="leading-relaxed text-[#094154]/80">
          <strong>NGUN-X</strong> is a native cross-platform (Windows &amp; Linux) high-speed segmented
          download manager engineered with Go, Wails v2, React, and WAL-mode SQLite.
        </p>

        {/* Architecture Highlights */}
        <div className="grid grid-cols-3 gap-2.5 text-center">
          <div className="rounded-xl border border-[#C1CCDF]/80 bg-white p-2.5 shadow-2xs">
            <Cpu size={17} className="mx-auto mb-1 text-[#2BA1B9]" />
            <div className="font-bold">Go Engine</div>
            <div className="text-[10px] text-[#094154]/60">HTTP Multi-Thread</div>
          </div>
          <div className="rounded-xl border border-[#C1CCDF]/80 bg-white p-2.5 shadow-2xs">
            <Database size={17} className="mx-auto mb-1 text-[#8C6839]" />
            <div className="font-bold">SQLite WAL</div>
            <div className="text-[10px] text-[#094154]/60">Persistent Resume</div>
          </div>
          <div className="rounded-xl border border-[#C1CCDF]/80 bg-white p-2.5 shadow-2xs">
            <Globe size={17} className="mx-auto mb-1 text-emerald-600" />
            <div className="font-bold">Local Bridge</div>
            <div className="text-[10px] text-[#094154]/60">HTTP + WS :45890</div>
          </div>
        </div>

        {/* Software Update Card */}
        <div className="rounded-xl border border-[#C1CCDF] bg-white p-3.5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#2BA1B9]/15 text-[#2BA1B9]">
                <Sparkles size={15} />
              </span>
              <div>
                <div className="text-[12px] font-bold text-[#094154]">Pembaruan Aplikasi</div>
                <div className="text-[10.5px] text-[#4D909D]">GitHub Releases • fnarf26/NGUN-X</div>
              </div>
            </div>

            {!isDownloading && !isReadyToInstall && !isInstalling && (
              <button
                type="button"
                disabled={checking}
                onClick={handleCheckUpdate}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#2BA1B9] to-[#094154] px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-xs transition-all hover:from-[#32B2CC] hover:to-[#0C5269] active:scale-[0.98] disabled:opacity-60"
              >
                {checking ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <RefreshCw size={13} />
                )}
                {checking ? 'Memeriksa...' : 'Check Update'}
              </button>
            )}
          </div>

          {/* State: Already Up-To-Date */}
          {isUpToDate && (
            <div className="mt-3 flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/90 px-3 py-2.5 text-emerald-800">
              <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
              <div className="leading-snug">
                <div className="text-[12px] font-bold">Aplikasi sudah paling terbaru!</div>
                <div className="text-[10.5px] text-emerald-700/90">
                  Kamu sedang menggunakan NGUN-X versi terbaru (<span className="font-mono font-semibold">v{appVersion}</span>).
                </div>
              </div>
            </div>
          )}

          {/* State: Downloading Update inside App GUI */}
          {isDownloading && (
            <div className="mt-3 space-y-2 rounded-lg border border-[#2BA1B9]/35 bg-[#2BA1B9]/5 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Download size={14} className="shrink-0 animate-bounce text-[#2BA1B9]" />
                  <span className="truncate text-[11.5px] font-bold text-[#094154]">
                    Mengunduh NGUN-X v{dlState.latestVersion || checkResult?.latestVersion}...
                  </span>
                </div>
                <span className="shrink-0 rounded-full bg-[#2BA1B9] px-2 py-0.5 font-mono text-[10.5px] font-bold text-white tabular-nums">
                  {dlState.progress.toFixed(1)}%
                </span>
              </div>

              {dlState.assetName && (
                <div className="truncate font-mono text-[10px] text-[#4D909D]" title={dlState.assetName}>
                  {dlState.assetName}
                </div>
              )}

              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#C1CCDF]/60">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#2BA1B9] via-[#4D909D] to-[#094154] transition-all duration-200"
                  style={{ width: `${Math.max(2, Math.min(100, dlState.progress))}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[10.5px] text-[#094154]/75 tabular-nums">
                <span>
                  {formatBytes(dlState.downloaded)}
                  {dlState.totalSize > 0 ? ` / ${formatBytes(dlState.totalSize)}` : ''}
                </span>
                <div className="flex items-center gap-2.5">
                  <span className="font-semibold text-[#2BA1B9]">
                    {dlState.transferRate > 0 ? formatSpeed(dlState.transferRate) : 'Menghubungkan...'}
                  </span>
                  <button
                    type="button"
                    onClick={handleCancelDownload}
                    className="inline-flex items-center gap-0.5 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 transition-colors hover:bg-rose-100"
                  >
                    <X size={11} />
                    Batal
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* State: Update Ready — In-App Install Confirmation GUI */}
          {isReadyToInstall && !isInstalling && (
            <div className="mt-3 space-y-2.5 rounded-xl border border-emerald-300/80 bg-gradient-to-br from-emerald-50/90 via-white to-[#C5B095]/15 p-3">
              <div className="flex items-start gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                  <PackageCheck size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-bold text-[#094154]">
                    Pembaruan v{dlState.latestVersion || checkResult?.latestVersion} Siap Dipasang!
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[10px] text-[#4D909D]" title={dlState.assetName}>
                    {dlState.assetName} ({formatBytes(dlState.totalSize || dlState.downloaded)})
                  </div>
                  <p className="mt-1 text-[10.5px] leading-snug text-[#094154]/75">
                    Klik <strong>Install Update Sekarang</strong> untuk langsung memperbarui. NGUN-X akan menutup sementara saat proses instalasi berjalan.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={handleCancelDownload}
                  className="rounded-lg border border-[#C1CCDF] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#094154]/75 transition-colors hover:bg-slate-100"
                >
                  Nanti
                </button>
                <button
                  type="button"
                  onClick={handleInstallNow}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 via-[#2BA1B9] to-[#094154] px-3.5 py-1.5 text-[11.5px] font-semibold text-white shadow-sm transition-all hover:brightness-105 active:scale-[0.98]"
                >
                  <Rocket size={13} />
                  Install Update Sekarang
                </button>
              </div>
            </div>
          )}

          {/* State: Installing */}
          {isInstalling && (
            <div className="mt-3 flex items-center gap-2.5 rounded-lg border border-[#C5B095] bg-[#C5B095]/15 px-3 py-2.5 text-[#7A592F]">
              <Loader2 size={16} className="shrink-0 animate-spin text-[#2BA1B9]" />
              <div className="text-[11.5px] font-semibold">
                Menjalankan installer &amp; menutup NGUN-X untuk memasang pembaruan...
              </div>
            </div>
          )}

          {/* State: Error */}
          {(checkError || dlState.status === 'error') && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <div className="text-[11px] leading-snug">
                {checkError || dlState.errorMessage || 'Terjadi kesalahan saat memproses pembaruan.'}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="flex shrink-0 items-center justify-between border-t border-[#C1CCDF]/75 bg-white px-5 py-3">
        <span className="font-mono text-[10.5px] text-[#4D909D]">
          NGUN-X v{appVersion} • MIT / Open Source
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl bg-[#094154] px-5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#2BA1B9]"
        >
          Close
        </button>
      </div>
    </div>
  );
};
