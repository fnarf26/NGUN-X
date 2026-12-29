import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react';
import type {
  AddDownloadRequest,
  AppSettings,
  BridgeStatus,
  Category,
  CategorySummary,
  CompletionAction,
  Download,
  ProgressSnapshot,
  Queue,
  SidebarFilter,
  ToastMessage,
} from '../types';
import api from '../services/bridge';
import { MenuBar } from '../components/MenuBar';
import { Toolbar } from '../components/Toolbar';
import { Sidebar } from '../components/Sidebar';
import { DownloadTable } from '../components/DownloadTable';
import { StatusBar } from '../components/StatusBar';
import { ProgressModal } from '../components/ProgressModal';
import { AddUrlModal } from '../components/AddUrlModal';
import { OptionsModal } from '../components/OptionsModal';
import { SchedulerModal } from '../components/SchedulerModal';
import { ContextMenu } from '../components/ContextMenu';
import { AboutModal } from '../components/AboutModal';
import { DeleteConfirmModal } from '../components/DeleteConfirmModal';

const INITIAL_SETTINGS: AppSettings = {
  defaultSaveDir: '',
  defaultConnections: 8,
  maxConcurrentDownloads: 4,
  globalSpeedLimitBps: 0,
  globalSpeedLimitOn: false,
  userAgent: '',
  bridgeEnabled: true,
  bridgePort: 45890,
  autoOpenProgressModal: true,
  categorizeSubfolders: false,
  maxRetries: 3,
  showTrayNotifications: true,
};

const INITIAL_BRIDGE: BridgeStatus = {
  running: false,
  address: '127.0.0.1:45890',
  activeDownloads: 0,
  totalTransferRate: 0,
  globalSpeedLimitOn: false,
  globalSpeedLimit: 0,
};

export const MainPage: React.FC = () => {
  const [downloads, setDownloads] = useState<Download[]>([]);
  const [snapshots, setSnapshots] = useState<Record<string, ProgressSnapshot>>({});
  const [categories, setCategories] = useState<Category[]>([]);
  const [summary, setSummary] = useState<CategorySummary>({
    allCount: 0,
    unfinishedCount: 0,
    finishedCount: 0,
    categoryCounts: {},
    queueCounts: {},
  });
  const [queues, setQueues] = useState<Queue[]>([]);
  const [settings, setSettings] = useState<AppSettings>(INITIAL_SETTINGS);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>(INITIAL_BRIDGE);

  // UI View State
  const [activeFilter, setActiveFilter] = useState<SidebarFilter>({ kind: 'all' });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showSidebar, setShowSidebar] = useState(true);
  const [showToolbarLabels, setShowToolbarLabels] = useState(true);

  // Floating Windows State
  const [progressModalIds, setProgressModalIds] = useState<string[]>([]);
  const [showAddUrl, setShowAddUrl] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [showScheduler, setShowScheduler] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [windowOrder, setWindowOrder] = useState<string[]>([]);
  const [windowAttention, setWindowAttention] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; dl: Download } | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const focusWindow = useCallback((winKey: string) => {
    setWindowOrder((prev) => [...prev.filter((k) => k !== winKey), winKey]);
  }, []);

  const getWindowZ = useCallback(
    (winKey: string) => {
      const idx = windowOrder.indexOf(winKey);
      return idx >= 0 ? 50 + idx : 50;
    },
    [windowOrder]
  );

  const openWindowCount =
    progressModalIds.length +
    (showAddUrl ? 1 : 0) +
    (showOptions ? 1 : 0) +
    (showScheduler ? 1 : 0) +
    (showAbout ? 1 : 0) +
    (showDeleteConfirm ? 1 : 0);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const pushToast = useCallback((type: ToastMessage['type'], title: string, detail?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, title, detail }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  useEffect(() => {
    api.window.setOpenCount(openWindowCount).catch(() => {});
  }, [openWindowCount]);

  const triggerCloseBlockedAlert = useCallback(
    (count: number) => {
      setWindowAttention(true);
      setTimeout(() => setWindowAttention(false), 1600);
      pushToast(
        'warning',
        'Tutup jendela aktif terlebih dahulu',
        `Masih ada ${count} jendela terbuka. Tutup jendela tersebut sebelum menutup aplikasi utama.`
      );
    },
    [pushToast]
  );

  const refreshMetadata = useCallback(async () => {
    try {
      const [cats, sum, qList, bridge] = await Promise.all([
        api.categories.list(),
        api.categories.summary(),
        api.queues.list(),
        api.settings.bridgeStatus(),
      ]);
      setCategories(cats);
      setSummary(sum);
      setQueues(qList);
      setBridgeStatus(bridge);
    } catch {
      // ignore transient errors during startup
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [dls, sets] = await Promise.all([api.downloads.list(), api.settings.get()]);
      setDownloads(dls);
      setSettings(sets);
      await refreshMetadata();
    } catch (err: any) {
      pushToast('error', 'Failed to load downloads', err?.message || String(err));
    }
  }, [refreshMetadata, pushToast]);

  // Initial load + Wails real-time event listeners
  useEffect(() => {
    loadAll();

    const unsubs: (() => void)[] = [];

    unsubs.push(
      api.events.on<ProgressSnapshot>('download:progress', (snap) => {
        if (!snap?.downloadId) return;
        setSnapshots((prev) => ({ ...prev, [snap.downloadId]: snap }));
        setDownloads((prev) =>
          prev.map((d) =>
            d.id === snap.downloadId
              ? {
                  ...d,
                  status: snap.status,
                  statusText: snap.statusText,
                  totalSize: snap.totalSize,
                  downloaded: snap.downloaded,
                  progress: snap.progress,
                  transferRate: snap.transferRate,
                  timeLeftSec: snap.timeLeftSec,
                  resumeCapable: snap.resumeCapable,
                  speedLimitBps: snap.speedLimitBps,
                  errorMessage: snap.errorMessage ?? d.errorMessage,
                }
              : d
          )
        );
      })
    );

    unsubs.push(
      api.events.on<Download>('download:added', (dl) => {
        if (!dl?.id) return;
        setDownloads((prev) => [dl, ...prev.filter((x) => x.id !== dl.id)]);
        refreshMetadata();
      })
    );

    unsubs.push(
      api.events.on<Download>('download:updated', (dl) => {
        if (!dl?.id) return;
        setDownloads((prev) => prev.map((x) => (x.id === dl.id ? { ...x, ...dl } : x)));
        refreshMetadata();
      })
    );

    unsubs.push(
      api.events.on<Download>('download:completed', (dl) => {
        if (!dl?.id) return;
        setDownloads((prev) => prev.map((x) => (x.id === dl.id ? { ...x, ...dl } : x)));
        refreshMetadata();
        if (dl.completionAction?.notify !== false) {
          pushToast('success', 'Download Complete', dl.fileName);
        }
      })
    );

    unsubs.push(
      api.events.on<{ id: string }>('download:removed', (payload) => {
        const id = payload?.id;
        if (!id) return;
        setDownloads((prev) => prev.filter((x) => x.id !== id));
        setSelectedIds((prev) => prev.filter((x) => x !== id));
        setProgressModalIds((prev) => prev.filter((x) => x !== id));
        refreshMetadata();
      })
    );

    unsubs.push(
      api.events.on('download:bulk_updated', () => {
        loadAll();
      })
    );

    unsubs.push(
      api.events.on<Queue[]>('queue:updated', (qList) => {
        if (Array.isArray(qList)) setQueues(qList);
      })
    );

    unsubs.push(
      api.events.on<AppSettings>('settings:updated', (s) => {
        if (s) setSettings(s);
        api.settings.bridgeStatus().then(setBridgeStatus).catch(() => {});
      })
    );

    unsubs.push(
      api.events.on<{ openCount: number }>('window:close-blocked', (payload) => {
        triggerCloseBlockedAlert(payload?.openCount || 1);
      })
    );

    const statusPoll = setInterval(() => {
      api.settings.bridgeStatus().then(setBridgeStatus).catch(() => {});
    }, 3000);

    return () => {
      unsubs.forEach((u) => u());
      clearInterval(statusPoll);
    };
  }, [loadAll, refreshMetadata, pushToast, triggerCloseBlockedAlert]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setShowAddUrl(true);
        focusWindow('add-url');
      } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setShowOptions(true);
        focusWindow('options');
      } else if (e.key === 'Delete' && !inInput && selectedIds.length > 0 && openWindowCount === 0) {
        e.preventDefault();
        setShowDeleteConfirm(true);
        focusWindow('delete-confirm');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedIds, openWindowCount, focusWindow]);

  // Load fresh chunk snapshot whenever a Progress Window is opened
  const openProgressModal = useCallback(
    async (dl: Download) => {
      setProgressModalIds((prev) => (prev.includes(dl.id) ? prev : [...prev, dl.id]));
      focusWindow(`progress-${dl.id}`);
      try {
        const snap = await api.downloads.getSnapshot(dl.id);
        if (snap) {
          setSnapshots((prev) => ({ ...prev, [dl.id]: snap }));
        }
      } catch {
        // ignore
      }
    },
    [focusWindow]
  );

  // Derived lists & telemetry
  const filteredDownloads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return downloads.filter((d) => {
      switch (activeFilter.kind) {
        case 'category':
          if (d.category !== activeFilter.category) return false;
          break;
        case 'unfinished':
          if (d.status === 'completed') return false;
          break;
        case 'finished':
          if (d.status !== 'completed') return false;
          break;
        case 'queue':
          if (d.queueName !== activeFilter.queueName) return false;
          break;
        case 'queues':
          if (!d.queueName) return false;
          break;
        case 'all':
        default:
          break;
      }
      if (!q) return true;
      return (
        d.fileName.toLowerCase().includes(q) ||
        d.url.toLowerCase().includes(q) ||
        (d.description || '').toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q)
      );
    });
  }, [downloads, activeFilter, searchQuery]);

  const filterTitle = useMemo(() => {
    switch (activeFilter.kind) {
      case 'all':
        return 'All Downloads';
      case 'category':
        return `All Downloads / ${activeFilter.category}`;
      case 'unfinished':
        return 'Unfinished Downloads';
      case 'finished':
        return 'Finished Downloads';
      case 'queues':
        return 'All Queues';
      case 'queue':
        return `Queues / ${activeFilter.queueName}`;
    }
  }, [activeFilter]);

  const selectedDownloads = useMemo(
    () => downloads.filter((d) => selectedIds.includes(d.id)),
    [downloads, selectedIds]
  );

  const activeCount = useMemo(
    () =>
      downloads.filter(
        (d) => d.status === 'downloading' || d.status === 'connecting' || d.status === 'assembling'
      ).length,
    [downloads]
  );

  const liveTotalTransferRate = useMemo(
    () =>
      downloads.reduce(
        (acc, d) => (d.status === 'downloading' ? acc + (d.transferRate || 0) : acc),
        0
      ),
    [downloads]
  );

  const effectiveBridgeStatus = useMemo<BridgeStatus>(
    () => ({
      ...bridgeStatus,
      activeDownloads: activeCount,
      totalTransferRate: liveTotalTransferRate,
    }),
    [bridgeStatus, activeCount, liveTotalTransferRate]
  );

  const hasCompleted = useMemo(
    () => downloads.some((d) => d.status === 'completed'),
    [downloads]
  );

  const isAnyQueueRunning = useMemo(() => queues.some((q) => q.isRunning), [queues]);

  const activeQueueName = useMemo(() => {
    if (activeFilter.kind === 'queue') return activeFilter.queueName;
    return queues[0]?.name || 'Main Download Queue';
  }, [activeFilter, queues]);

  // Action Handlers
  const handleAddDownload = async (req: AddDownloadRequest) => {
    const created = await api.downloads.add(req);
    setDownloads((prev) => [created, ...prev.filter((x) => x.id !== created.id)]);
    setSelectedIds([created.id]);
    refreshMetadata();
    if (req.startImmediately && settingsRef.current.autoOpenProgressModal) {
      openProgressModal(created);
    } else if (!req.startImmediately) {
      pushToast('info', 'Added to Queue', `${created.fileName} queued in ${created.queueName}`);
    }
  };

  const handleResumeSelected = async () => {
    for (const d of selectedDownloads) {
      if (d.status !== 'completed' && d.status !== 'downloading') {
        await api.downloads.resume(d.id);
      }
    }
    if (selectedDownloads.length === 1 && settings.autoOpenProgressModal) {
      openProgressModal(selectedDownloads[0]);
    }
  };

  const handleStopSelected = async () => {
    for (const d of selectedDownloads) {
      if (d.status === 'downloading' || d.status === 'connecting') {
        await api.downloads.stop(d.id);
      }
    }
  };

  const handleStopAll = async () => {
    await api.downloads.stopAll();
    pushToast('info', 'All Downloads Paused', 'Progress saved safely to SQLite.');
  };

  const handleConfirmDelete = async (deleteFromDisk: boolean) => {
    setShowDeleteConfirm(false);
    if (selectedIds.length === 0) return;
    try {
      await api.downloads.removeMultiple(selectedIds, deleteFromDisk);
      setSelectedIds([]);
      pushToast('info', 'Download(s) Removed');
    } catch (err: any) {
      pushToast('error', 'Delete Failed', err?.message || String(err));
    }
  };

  const handleDeleteCompleted = async () => {
    try {
      const removed = await api.downloads.deleteCompleted();
      pushToast('info', 'Completed Cleared', `Removed ${removed} completed record(s) from list.`);
    } catch (err: any) {
      pushToast('error', 'Action Failed', err?.message || String(err));
    }
  };

  const handleStartQueue = async (name = activeQueueName) => {
    await api.queues.start(name);
    refreshMetadata();
    pushToast('info', 'Queue Started', name);
  };

  const handleStopQueue = async (name?: string) => {
    const target = name ?? queues.find((q) => q.isRunning)?.name ?? activeQueueName;
    await api.queues.stop(target);
    refreshMetadata();
    pushToast('warning', 'Queue Stopped', target);
  };

  const handleToggleGlobalLimiter = async () => {
    const nextOn = !settings.globalSpeedLimitOn;
    const bps = settings.globalSpeedLimitBps > 0 ? settings.globalSpeedLimitBps : 1024 * 1024;
    await api.settings.setGlobalSpeedLimit(nextOn, bps);
    pushToast(
      'info',
      nextOn ? 'Global Speed Limiter Enabled' : 'Global Speed Limiter Disabled'
    );
  };

  const handleOpenFile = async (dl: Download) => {
    try {
      await api.downloads.openFile(dl.id);
    } catch (err: any) {
      pushToast('error', 'Cannot Open File', err?.message || String(err));
    }
  };

  const handleOpenFolder = async (dl: Download) => {
    try {
      await api.downloads.openFolder(dl.id);
    } catch (err: any) {
      pushToast('error', 'Cannot Open Folder', err?.message || String(err));
    }
  };

  const openAddUrlWindow = () => {
    setShowAddUrl(true);
    focusWindow('add-url');
  };
  const openOptionsWindow = () => {
    setShowOptions(true);
    focusWindow('options');
  };
  const openSchedulerWindow = () => {
    setShowScheduler(true);
    focusWindow('scheduler');
  };
  const openAboutWindow = () => {
    setShowAbout(true);
    focusWindow('about');
  };
  const openDeleteConfirmWindow = () => {
    setShowDeleteConfirm(true);
    focusWindow('delete-confirm');
  };

  const handleRequestQuit = () => {
    if (openWindowCount > 0) {
      triggerCloseBlockedAlert(openWindowCount);
      return;
    }
    api.quit();
  };

  const progressDownloads = progressModalIds
    .map((id) => downloads.find((d) => d.id === id))
    .filter((d): d is Download => Boolean(d));

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#F8FAFC] text-[#094154]">
      {/* Top Menu Bar (Tasks, File, Downloads, View, Help) */}
      <MenuBar
        selectedDownload={selectedDownloads[0] ?? null}
        bridgeStatus={effectiveBridgeStatus}
        showSidebar={showSidebar}
        showToolbarLabels={showToolbarLabels}
        onAddUrl={openAddUrlWindow}
        onOpenFile={() => selectedDownloads[0] && handleOpenFile(selectedDownloads[0])}
        onOpenFolder={() => selectedDownloads[0] && handleOpenFolder(selectedDownloads[0])}
        onResume={handleResumeSelected}
        onStop={handleStopSelected}
        onStopAll={handleStopAll}
        onDelete={() => selectedIds.length > 0 && openDeleteConfirmWindow()}
        onDeleteCompleted={handleDeleteCompleted}
        onOpenOptions={openOptionsWindow}
        onOpenScheduler={openSchedulerWindow}
        onToggleGlobalLimiter={handleToggleGlobalLimiter}
        onToggleSidebar={() => setShowSidebar((v) => !v)}
        onToggleToolbarLabels={() => setShowToolbarLabels((v) => !v)}
        onOpenAbout={openAboutWindow}
        onQuit={handleRequestQuit}
      />

      {/* Modern Vector Icon Toolbar */}
      <Toolbar
        selectedDownloads={selectedDownloads}
        activeCount={activeCount}
        hasCompleted={hasCompleted}
        isAnyQueueRunning={isAnyQueueRunning}
        showLabels={showToolbarLabels}
        onAddUrl={openAddUrlWindow}
        onResume={handleResumeSelected}
        onStop={handleStopSelected}
        onStopAll={handleStopAll}
        onDelete={() => selectedIds.length > 0 && openDeleteConfirmWindow()}
        onDeleteCompleted={handleDeleteCompleted}
        onOptions={openOptionsWindow}
        onScheduler={openSchedulerWindow}
        onStartQueue={() => handleStartQueue()}
        onStopQueue={() => handleStopQueue()}
      />

      {/* Main Split Workspace: Left Categories Tree + Right Download Table */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {showSidebar && (
          <Sidebar
            categories={categories}
            queues={queues}
            summary={summary}
            activeFilter={activeFilter}
            onSelectFilter={setActiveFilter}
          />
        )}

        <DownloadTable
          downloads={filteredDownloads}
          selectedIds={selectedIds}
          filterTitle={filterTitle}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSelectIds={setSelectedIds}
          onOpenProgress={openProgressModal}
          onOpenFile={handleOpenFile}
          onContextMenu={(e, dl) => {
            e.preventDefault();
            setContextMenu({ x: e.clientX, y: e.clientY, dl });
          }}
          onAddUrl={openAddUrlWindow}
        />
      </main>

      {/* Status Bar */}
      <StatusBar
        totalItems={filteredDownloads.length}
        selectedCount={selectedIds.length}
        activeCount={activeCount}
        bridgeStatus={effectiveBridgeStatus}
        onToggleGlobalLimiter={handleToggleGlobalLimiter}
        onOpenOptions={openOptionsWindow}
      />

      {/* Draggable Download Progress Windows */}
      {progressDownloads.map((dl, idx) => (
        <ProgressModal
          key={dl.id}
          download={dl}
          snapshot={snapshots[dl.id] ?? null}
          zIndex={getWindowZ(`progress-${dl.id}`)}
          cascadeIndex={idx}
          attention={windowAttention}
          onFocus={() => focusWindow(`progress-${dl.id}`)}
          onClose={() => setProgressModalIds((prev) => prev.filter((x) => x !== dl.id))}
          onPause={(id) => api.downloads.stop(id)}
          onResume={(id) => api.downloads.resume(id)}
          onCancel={async (id) => {
            await api.downloads.stop(id);
            setProgressModalIds((prev) => prev.filter((x) => x !== id));
          }}
          onOpenFile={(id) => api.downloads.openFile(id)}
          onOpenFolder={(id) => api.downloads.openFolder(id)}
          onUpdateSpeedLimit={(id, bps) => api.downloads.setSpeedLimit(id, bps)}
          onUpdateCompletionAction={(id, action: CompletionAction) =>
            api.downloads.setCompletionAction(id, action)
          }
        />
      ))}

      {/* Draggable Add URL Window */}
      {showAddUrl && (
        <AddUrlModal
          settings={settings}
          categories={categories}
          queues={queues}
          zIndex={getWindowZ('add-url')}
          cascadeIndex={progressDownloads.length}
          attention={windowAttention}
          onFocus={() => focusWindow('add-url')}
          onClose={() => setShowAddUrl(false)}
          onSubmit={handleAddDownload}
        />
      )}

      {/* Draggable Options Window */}
      {showOptions && (
        <OptionsModal
          settings={settings}
          categories={categories}
          bridgeStatus={effectiveBridgeStatus}
          zIndex={getWindowZ('options')}
          cascadeIndex={progressDownloads.length + (showAddUrl ? 1 : 0)}
          attention={windowAttention}
          onFocus={() => focusWindow('options')}
          onClose={() => setShowOptions(false)}
          onSaveSettings={async (s) => {
            await api.settings.save(s);
            setSettings(s);
            refreshMetadata();
            pushToast('success', 'Options Saved');
          }}
          onUpdateCategory={async (cat) => {
            await api.categories.update(cat);
            refreshMetadata();
          }}
        />
      )}

      {/* Draggable Scheduler & Queues Window */}
      {showScheduler && (
        <SchedulerModal
          queues={queues}
          zIndex={getWindowZ('scheduler')}
          cascadeIndex={progressDownloads.length + (showAddUrl ? 1 : 0) + (showOptions ? 1 : 0)}
          attention={windowAttention}
          onFocus={() => focusWindow('scheduler')}
          onClose={() => setShowScheduler(false)}
          onUpdateQueue={async (q) => {
            await api.queues.update(q);
            refreshMetadata();
            pushToast('success', 'Schedule Updated', q.name);
          }}
          onCreateQueue={async (name, maxConcurrent) => {
            await api.queues.create(name, maxConcurrent);
            refreshMetadata();
            pushToast('success', 'Queue Created', name);
          }}
          onStartQueue={handleStartQueue}
          onStopQueue={handleStopQueue}
        />
      )}

      {/* Draggable Delete Confirmation Window */}
      {showDeleteConfirm && (
        <DeleteConfirmModal
          count={selectedIds.length}
          singleName={selectedDownloads.length === 1 ? selectedDownloads[0].fileName : undefined}
          zIndex={getWindowZ('delete-confirm')}
          attention={windowAttention}
          onFocus={() => focusWindow('delete-confirm')}
          onClose={() => setShowDeleteConfirm(false)}
          onConfirm={handleConfirmDelete}
        />
      )}

      {/* Draggable About Window */}
      {showAbout && (
        <AboutModal
          zIndex={getWindowZ('about')}
          attention={windowAttention}
          onFocus={() => focusWindow('about')}
          onClose={() => setShowAbout(false)}
        />
      )}

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          download={contextMenu.dl}
          onClose={() => setContextMenu(null)}
          onOpenProgress={() => openProgressModal(contextMenu.dl)}
          onResume={() => api.downloads.resume(contextMenu.dl.id)}
          onStop={() => api.downloads.stop(contextMenu.dl.id)}
          onOpenFile={() => handleOpenFile(contextMenu.dl)}
          onOpenFolder={() => handleOpenFolder(contextMenu.dl)}
          onCopyUrl={() => {
            navigator.clipboard?.writeText(contextMenu.dl.url);
            pushToast('info', 'URL Copied');
          }}
          onDelete={openDeleteConfirmWindow}
        />
      )}

      {/* Floating Toasts */}
      {toasts.length > 0 && (
        <div className="fixed right-4 bottom-10 z-[999] flex flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="flex w-72 items-start gap-2.5 rounded-xl border border-[#C1CCDF] bg-white p-3 shadow-lg"
            >
              <span className="mt-0.5 shrink-0">
                {t.type === 'success' && <CheckCircle2 size={16} className="text-[#2BA1B9]" />}
                {t.type === 'error' && <AlertCircle size={16} className="text-rose-600" />}
                {t.type === 'warning' && <AlertTriangle size={16} className="text-[#C5B095]" />}
                {t.type === 'info' && <Info size={16} className="text-[#4D909D]" />}
              </span>
              <div className="min-w-0 flex-1 text-xs">
                <div className="font-bold text-[#094154]">{t.title}</div>
                {t.detail && <div className="mt-0.5 truncate text-[#094154]/65">{t.detail}</div>}
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="text-[#094154]/40 hover:text-[#094154]"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
