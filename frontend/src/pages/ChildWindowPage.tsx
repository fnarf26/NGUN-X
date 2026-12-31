import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import api, { type ChildWindowConfig } from '../services/bridge';
import type {
  AddDownloadRequest,
  AppSettings,
  BridgeStatus,
  Category,
  CompletionAction,
  Download,
  ProgressSnapshot,
  Queue,
} from '../types';
import { AddUrlModal } from '../components/AddUrlModal';
import { DownloadInfoModal } from '../components/DownloadInfoModal';
import { OptionsModal } from '../components/OptionsModal';
import { SchedulerModal } from '../components/SchedulerModal';
import { ProgressModal } from '../components/ProgressModal';
import { DeleteConfirmModal } from '../components/DeleteConfirmModal';
import { AboutModal } from '../components/AboutModal';
import { DownloadCompleteModal } from '../components/DownloadCompleteModal';

interface ChildWindowPageProps {
  config: ChildWindowConfig;
}

export const ChildWindowPage: React.FC<ChildWindowPageProps> = ({ config }) => {
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [queues, setQueues] = useState<Queue[]>([]);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>({
    running: true,
    address: config.bridgeAddr,
    activeDownloads: 0,
    totalTransferRate: 0,
    globalSpeedLimitOn: false,
    globalSpeedLimit: 0,
  });

  // Progress / Delete / Pending specific state
  const [download, setDownload] = useState<Download | null>(null);
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(null);
  const [pendingReq, setPendingReq] = useState<AddDownloadRequest | null>(null);
  const [deleteIds, setDeleteIds] = useState<string[]>([]);
  const [singleDeleteName, setSingleDeleteName] = useState<string | undefined>(undefined);

  const closeSelf = useCallback(() => {
    api.child.closeSelf();
  }, []);

  useEffect(() => {
    let mounted = true;

    const loadInit = async () => {
      try {
        switch (config.mode) {
          case 'add-url': {
            const [s, cats, qs] = await Promise.all([
              api.settings.get(),
              api.categories.list(),
              api.queues.list(),
            ]);
            if (!mounted) return;
            setSettings(s);
            setCategories(cats);
            setQueues(qs);
            break;
          }
          case 'download-info': {
            const [s, cats, pending] = await Promise.all([
              api.settings.get(),
              api.categories.list(),
              api.downloads.getPending(config.param).catch(() => null),
            ]);
            if (!mounted) return;
            if (!pending) {
              closeSelf();
              return;
            }
            setSettings(s);
            setCategories(cats);
            setPendingReq(pending);
            if (pending.fileName) {
              api.child.setTitle(`Download File Info — ${pending.fileName}`);
            }
            break;
          }
          case 'options': {
            const [s, cats, bs] = await Promise.all([
              api.settings.get(),
              api.categories.list(),
              api.settings.bridgeStatus(),
            ]);
            if (!mounted) return;
            setSettings(s);
            setCategories(cats);
            setBridgeStatus(bs);
            break;
          }
          case 'scheduler': {
            const qs = await api.queues.list();
            if (!mounted) return;
            setQueues(qs);
            break;
          }
          case 'progress':
          case 'complete': {
            const id = config.param;
            const [dl, snap] = await Promise.all([
              api.downloads.get(id),
              config.mode === 'progress' ? api.downloads.getSnapshot(id) : Promise.resolve(null),
            ]);
            if (!mounted) return;
            if (!dl) {
              closeSelf();
              return;
            }
            setDownload(dl);
            setSnapshot(snap);
            if (config.mode === 'progress') {
              const pct = (snap?.progress ?? dl.progress ?? 0).toFixed(1);
              api.child.setTitle(`${pct}% — ${dl.fileName} — NGUN-X`);
            } else {
              api.child.setTitle(`Download complete — ${dl.fileName}`);
            }
            break;
          }
          case 'delete-confirm': {
            const ids = config.param.split(',').filter(Boolean);
            setDeleteIds(ids);
            if (ids.length === 1) {
              const dl = await api.downloads.get(ids[0]).catch(() => null);
              if (mounted && dl) setSingleDeleteName(dl.fileName);
            }
            break;
          }
          case 'about':
          default:
            break;
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    loadInit();

    const unsubs: (() => void)[] = [];

    if (config.mode === 'progress' && config.param) {
      const targetId = config.param;
      unsubs.push(
        api.events.on<ProgressSnapshot>('download:progress', (snap) => {
          if (snap?.downloadId !== targetId) return;
          if (snap.status === 'completed') {
            closeSelf();
            return;
          }
          setSnapshot(snap);
          setDownload((prev) => {
            if (!prev) return prev;
            const next = {
              ...prev,
              status: snap.status,
              statusText: snap.statusText,
              totalSize: snap.totalSize,
              downloaded: snap.downloaded,
              progress: snap.progress,
              transferRate: snap.transferRate,
              timeLeftSec: snap.timeLeftSec,
              resumeCapable: snap.resumeCapable,
              speedLimitBps: snap.speedLimitBps,
              errorMessage: snap.errorMessage ?? prev.errorMessage,
            };
            const titlePrefix =
              snap.status === 'completed' ? 'Complete' : `${(snap.progress ?? 0).toFixed(1)}%`;
            api.child.setTitle(`${titlePrefix} — ${prev.fileName} — NGUN-X`);
            return next;
          });
        })
      );

      unsubs.push(
        api.events.on<Download>('download:updated', (dl) => {
          if (dl?.id === targetId) setDownload(dl);
        })
      );

      unsubs.push(
        api.events.on<Download>('download:completed', (dl) => {
          if (dl?.id === targetId) {
            closeSelf();
          }
        })
      );

      unsubs.push(
        api.events.on<{ id: string }>('download:removed', (p) => {
          if (p?.id === targetId) closeSelf();
        })
      );
    }

    if (config.mode === 'scheduler') {
      unsubs.push(
        api.events.on<Queue[]>('queue:updated', (qs) => {
          if (Array.isArray(qs)) setQueues(qs);
        })
      );
    }

    return () => {
      mounted = false;
      unsubs.forEach((u) => u());
    };
  }, [config.mode, config.param, closeSelf]);

  if (loading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-white text-[#094154]">
        <Loader2 size={22} className="animate-spin text-[#2BA1B9]" />
      </div>
    );
  }

  switch (config.mode) {
    case 'add-url':
      if (!settings) return null;
      return (
        <AddUrlModal
          settings={settings}
          categories={categories}
          queues={queues}
          initialUrl={config.param}
          onClose={closeSelf}
          onSubmit={async (req: AddDownloadRequest) => {
            const created = await api.downloads.add(req);
            if (req.startImmediately && settings.autoOpenProgressModal) {
              await api.window.openChild('progress', created.id);
            }
          }}
        />
      );

    case 'download-info':
      if (!settings || !pendingReq) return null;
      return (
        <DownloadInfoModal
          initialRequest={pendingReq}
          settings={settings}
          categories={categories}
          onClose={() => {
            api.downloads.deletePending(config.param);
            closeSelf();
          }}
          onStartDownload={async (req: AddDownloadRequest, rememberPath: boolean) => {
            if (rememberPath && req.category && req.saveDir) {
              const cat = categories.find((c) => c.name === req.category);
              if (cat) {
                void api.categories.update({ ...cat, saveDir: req.saveDir }).catch(() => {});
              }
            }
            await api.downloads.add({ ...req, startImmediately: true, openWindow: true });
            void api.downloads.deletePending(config.param).catch(() => {});
          }}
          onDownloadLater={async (req: AddDownloadRequest, rememberPath: boolean) => {
            if (rememberPath && req.category && req.saveDir) {
              const cat = categories.find((c) => c.name === req.category);
              if (cat) {
                void api.categories.update({ ...cat, saveDir: req.saveDir }).catch(() => {});
              }
            }
            await api.downloads.add({
              ...req,
              queueName: req.queueName || 'Main Download Queue',
              startImmediately: false,
              openWindow: false,
            });
            void api.downloads.deletePending(config.param).catch(() => {});
          }}
        />
      );

    case 'options':
      if (!settings) return null;
      return (
        <OptionsModal
          settings={settings}
          categories={categories}
          bridgeStatus={bridgeStatus}
          initialTab={config.param === 'bridge' ? 'bridge' : 'general'}
          onClose={closeSelf}
          onSaveSettings={async (s) => {
            await api.settings.save(s);
          }}
          onUpdateCategory={async (cat) => {
            await api.categories.update(cat);
          }}
        />
      );

    case 'scheduler':
      return (
        <SchedulerModal
          queues={queues}
          onClose={closeSelf}
          onUpdateQueue={async (q) => {
            await api.queues.update(q);
          }}
          onCreateQueue={async (name, maxConcurrent) => {
            await api.queues.create(name, maxConcurrent);
            const fresh = await api.queues.list();
            setQueues(fresh);
          }}
          onStartQueue={async (name) => {
            await api.queues.start(name);
            const fresh = await api.queues.list();
            setQueues(fresh);
          }}
          onStopQueue={async (name) => {
            await api.queues.stop(name);
            const fresh = await api.queues.list();
            setQueues(fresh);
          }}
        />
      );

    case 'progress':
      if (!download) return null;
      return (
        <ProgressModal
          download={download}
          snapshot={snapshot}
          onClose={closeSelf}
          onPause={(id) => api.downloads.stop(id)}
          onResume={(id) => api.downloads.resume(id)}
          onCancel={async (id) => {
            await api.downloads.stop(id);
            closeSelf();
          }}
          onOpenFile={(id) => api.downloads.openFile(id)}
          onOpenFolder={(id) => api.downloads.openFolder(id)}
          onUpdateSpeedLimit={(id, bps) => api.downloads.setSpeedLimit(id, bps)}
          onUpdateCompletionAction={(id, action: CompletionAction) =>
            api.downloads.setCompletionAction(id, action)
          }
        />
      );

    case 'complete':
      if (!download) return null;
      return (
        <DownloadCompleteModal
          download={download}
          onOpenFile={(id) => api.downloads.openFile(id)}
          onOpenFolder={(id) => api.downloads.openFolder(id)}
          onClose={closeSelf}
        />
      );

    case 'delete-confirm':
      return (
        <DeleteConfirmModal
          count={deleteIds.length}
          singleName={singleDeleteName}
          onClose={closeSelf}
          onConfirm={async (deleteFromDisk) => {
            await api.downloads.removeMultiple(deleteIds, deleteFromDisk);
            closeSelf();
          }}
        />
      );

    case 'about':
      return <AboutModal onClose={closeSelf} />;

    default:
      return null;
  }
};
