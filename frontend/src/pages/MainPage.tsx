import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react';
import type {
  AppSettings,
  BridgeStatus,
  Category,
  CategorySummary,
  Download,
  ProgressSnapshot,
  Queue,
  SidebarFilter,
  ToastMessage,
} from '../types';
import api from '../services/bridge';
import { useI18n } from '../i18n';
import { MenuBar } from '../components/MenuBar';
import { Toolbar } from '../components/Toolbar';
import { Sidebar } from '../components/Sidebar';
import { DownloadTable } from '../components/DownloadTable';
import { StatusBar } from '../components/StatusBar';
import { ContextMenu } from '../components/ContextMenu';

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
  language: 'en',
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
  const { t, tCat } = useI18n();
  const [downloads, setDownloads] = useState<Download[]>([]);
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
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; dl: Download } | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const tRef = useRef(t);
  tRef.current = t;

  const pushToast = useCallback((type: ToastMessage['type'], title: string, detail?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, title, detail }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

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

  // Spawn independent native OS child windows (outside the main window, minimizable)
  const openAddUrlWindow = useCallback(() => {
    api.window.openChild('add-url').catch((e) => pushToast('error', 'Cannot open window', String(e)));
  }, [pushToast]);

  const openOptionsWindow = useCallback(() => {
    api.window.openChild('options').catch((e) => pushToast('error', 'Cannot open window', String(e)));
  }, [pushToast]);

  const openSchedulerWindow = useCallback(() => {
    api.window.openChild('scheduler').catch((e) => pushToast('error', 'Cannot open window', String(e)));
  }, [pushToast]);

  const openAboutWindow = useCallback(() => {
    api.window.openChild('about').catch((e) => pushToast('error', 'Cannot open window', String(e)));
  }, [pushToast]);

  const openProgressWindow = useCallback(
    (dl: Download) => {
      api.window
        .openChild('progress', dl.id)
        .catch((e) => pushToast('error', 'Cannot open progress window', String(e)));
    },
    [pushToast]
  );

  const openDeleteConfirmWindow = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      api.window
        .openChild('delete-confirm', ids.join(','))
        .catch((e) => pushToast('error', 'Cannot open delete window', String(e)));
    },
    [pushToast]
  );

  // Initial load + Wails real-time event listeners
  useEffect(() => {
    loadAll();

    const unsubs: (() => void)[] = [];

    unsubs.push(
      api.events.on<ProgressSnapshot>('download:progress', (snap) => {
        if (!snap?.downloadId) return;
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
        setSelectedIds([dl.id]);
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
        if (dl.completionAction?.notify !== false && !dl.completionAction?.quitApp) {
          api.window.openChild('complete', dl.id).catch(() => {
            pushToast('success', tRef.current('toast.downloadComplete'), dl.fileName);
          });
        }
      })
    );

    unsubs.push(
      api.events.on<{ id: string }>('download:removed', (payload) => {
        const id = payload?.id;
        if (!id) return;
        setDownloads((prev) => prev.filter((x) => x.id !== id));
        setSelectedIds((prev) => prev.filter((x) => x !== id));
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
        const count = payload?.openCount || 1;
        pushToast(
          'warning',
          tRef.current('toast.closeChildTitle'),
          tRef.current('toast.closeChildDetail', { count })
        );
      })
    );

    const statusPoll = setInterval(() => {
      api.settings.bridgeStatus().then(setBridgeStatus).catch(() => {});
    }, 3000);

    return () => {
      unsubs.forEach((u) => u());
      clearInterval(statusPoll);
    };
  }, [loadAll, refreshMetadata, pushToast]);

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

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        openAddUrlWindow();
      } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        openOptionsWindow();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !inInput) {
        e.preventDefault();
        setSelectedIds(filteredDownloads.map((d) => d.id));
      } else if (e.key === 'Delete' && !inInput && selectedIds.length > 0) {
        e.preventDefault();
        openDeleteConfirmWindow(selectedIds);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedIds, openAddUrlWindow, openOptionsWindow, openDeleteConfirmWindow, filteredDownloads]);

  const filterTitle = useMemo(() => {
    switch (activeFilter.kind) {
      case 'all':
        return t('filter.all');
      case 'category':
        return t('filter.category', { category: tCat(activeFilter.category) });
      case 'unfinished':
        return t('filter.unfinished');
      case 'finished':
        return t('filter.finished');
      case 'queues':
        return t('filter.queues');
      case 'queue':
        return t('filter.queue', { queue: activeFilter.queueName });
    }
  }, [activeFilter, t, tCat]);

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

  const handleResumeSelected = async () => {
    for (const d of selectedDownloads) {
      if (d.status !== 'completed' && d.status !== 'downloading') {
        await api.downloads.resume(d.id);
      }
    }
    if (selectedDownloads.length === 1 && settings.autoOpenProgressModal) {
      openProgressWindow(selectedDownloads[0]);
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
    pushToast('info', t('toast.allPausedTitle'), t('toast.allPausedDetail'));
  };

  const handleDeleteCompleted = async () => {
    try {
      const removed = await api.downloads.deleteCompleted();
      pushToast('info', t('toast.completedClearedTitle'), t('toast.completedClearedDetail', { count: removed }));
    } catch (err: any) {
      pushToast('error', t('toast.actionFailed'), err?.message || String(err));
    }
  };

  const handleStartQueue = async (name = activeQueueName) => {
    const hasPendingInQueue = downloads.some(
      (d) => d.queueName === name && d.status !== 'completed'
    );
    if (!hasPendingInQueue) {
      pushToast('warning', t('toast.noQueueTitle'), t('toast.noQueueDetail', { queue: name }));
      return;
    }
    await api.queues.start(name);
    refreshMetadata();
    pushToast('info', t('toast.queueStarted'), name);
  };

  const handleStopQueue = async (name?: string) => {
    const target = name ?? queues.find((q) => q.isRunning)?.name ?? activeQueueName;
    await api.queues.stop(target);
    refreshMetadata();
    pushToast('warning', t('toast.queueStopped'), target);
  };

  const handleToggleGlobalLimiter = async () => {
    const nextOn = !settings.globalSpeedLimitOn;
    const bps = settings.globalSpeedLimitBps > 0 ? settings.globalSpeedLimitBps : 1024 * 1024;
    await api.settings.setGlobalSpeedLimit(nextOn, bps);
    pushToast(
      'info',
      nextOn ? t('toast.limiterEnabled') : t('toast.limiterDisabled')
    );
  };

  const handleOpenFile = async (dl: Download) => {
    try {
      await api.downloads.openFile(dl.id);
    } catch (err: any) {
      pushToast('error', t('toast.cannotOpenFile'), err?.message || String(err));
    }
  };

  const handleOpenFolder = async (dl: Download) => {
    try {
      await api.downloads.openFolder(dl.id);
    } catch (err: any) {
      pushToast('error', t('toast.cannotOpenFolder'), err?.message || String(err));
    }
  };

  const handleRequestQuit = async () => {
    const allowed = await api.window.canClose();
    if (!allowed) return;
    api.quit();
  };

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
        onDelete={() => openDeleteConfirmWindow(selectedIds)}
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
        onDelete={() => openDeleteConfirmWindow(selectedIds)}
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
          onDeleteSelected={() => openDeleteConfirmWindow(selectedIds)}
          onOpenProgress={openProgressWindow}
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
        onOpenOptions={() => api.window.openChild('options', 'bridge')}
      />

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          download={contextMenu.dl}
          onClose={() => setContextMenu(null)}
          onOpenProgress={() => openProgressWindow(contextMenu.dl)}
          onResume={() => api.downloads.resume(contextMenu.dl.id)}
          onStop={() => api.downloads.stop(contextMenu.dl.id)}
          onOpenFile={() => handleOpenFile(contextMenu.dl)}
          onOpenFolder={() => handleOpenFolder(contextMenu.dl)}
          onCopyUrl={() => {
            navigator.clipboard?.writeText(contextMenu.dl.url);
            pushToast('info', t('toast.urlCopied'));
          }}
          onDelete={() => openDeleteConfirmWindow(selectedIds.length ? selectedIds : [contextMenu.dl.id])}
        />
      )}

      {/* Floating Toasts */}
      {toasts.length > 0 && (
        <div className="fixed right-4 bottom-10 z-50 flex flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="flex w-80 items-start gap-2.5 rounded-xl border border-[#C1CCDF] bg-white p-3 shadow-lg"
            >
              <span className="mt-0.5 shrink-0">
                {t.type === 'success' && <CheckCircle2 size={16} className="text-[#2BA1B9]" />}
                {t.type === 'error' && <AlertCircle size={16} className="text-rose-600" />}
                {t.type === 'warning' && <AlertTriangle size={16} className="text-[#C5B095]" />}
                {t.type === 'info' && <Info size={16} className="text-[#4D909D]" />}
              </span>
              <div className="min-w-0 flex-1 text-xs">
                <div className="font-bold text-[#094154]">{t.title}</div>
                {t.detail && <div className="mt-0.5 leading-snug text-[#094154]/70">{t.detail}</div>}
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
