import type {
  AddDownloadRequest,
  AppSettings,
  BridgeStatus,
  Category,
  CategorySummary,
  CompletionAction,
  Download,
  MediaToolStatus,
  ProbeResult,
  ProgressSnapshot,
  Queue,
  UpdateCheckResult,
  UpdateDownloadState,
} from '../types';

export interface ChildWindowConfig {
  isChild: boolean;
  mode: string;
  param: string;
  key: string;
  bridgeAddr: string;
}

declare global {
  interface Window {
    go?: {
      controllers?: {
        DownloadController?: {
          ListDownloads(): Promise<Download[]>;
          GetDownload(id: string): Promise<Download | null>;
          GetProgressSnapshot(id: string): Promise<ProgressSnapshot | null>;
          ProbeURL(url: string, cookies: string, userAgent: string, referer: string): Promise<ProbeResult>;
          AddDownload(req: AddDownloadRequest): Promise<Download>;
          StartDownload(id: string): Promise<void>;
          ResumeDownload(id: string): Promise<void>;
          StopDownload(id: string): Promise<void>;
          StopAll(): Promise<void>;
          DeleteDownload(id: string, deleteFromDisk: boolean): Promise<void>;
          DeleteMultiple(ids: string[], deleteFromDisk: boolean): Promise<void>;
          DeleteCompleted(): Promise<number>;
          SetDownloadSpeedLimit(id: string, limitBPS: number): Promise<void>;
          SetCompletionAction(id: string, action: CompletionAction): Promise<void>;
          MoveToQueue(id: string, queueName: string): Promise<void>;
          OpenFile(id: string): Promise<void>;
          OpenFolder(id: string): Promise<void>;
          SelectSaveDirectory(defaultDir: string): Promise<string>;
        };
        CategoryController?: {
          ListCategories(): Promise<Category[]>;
          GetSummary(): Promise<CategorySummary>;
          CreateCategory(name: string, extensions: string, saveDir: string): Promise<void>;
          UpdateCategory(cat: Category): Promise<void>;
          DeleteCategory(name: string): Promise<void>;
        };
        SettingsController?: {
          GetSettings(): Promise<AppSettings>;
          SaveSettings(s: AppSettings): Promise<void>;
          SetGlobalSpeedLimit(enabled: boolean, limitBPS: number): Promise<void>;
          GetBridgeStatus(): Promise<BridgeStatus>;
          GetMediaToolStatus(): Promise<MediaToolStatus>;
          EnsureVideoEngine(forceUpdate: boolean): Promise<MediaToolStatus>;
          GetAppVersion(): Promise<string>;
          CheckForUpdate(): Promise<UpdateCheckResult>;
          StartUpdateDownload(): Promise<UpdateDownloadState>;
          GetUpdateStatus(): Promise<UpdateDownloadState>;
          CancelUpdateDownload(): Promise<void>;
          InstallUpdate(): Promise<void>;
        };
        QueueController?: {
          ListQueues(): Promise<Queue[]>;
          CreateQueue(name: string, maxConcurrent: number): Promise<void>;
          UpdateQueue(q: Queue): Promise<void>;
          DeleteQueue(name: string): Promise<void>;
          StartQueue(name: string): Promise<void>;
          StopQueue(name: string): Promise<void>;
        };
        WindowController?: {
          OpenChildWindow(mode: string, param: string): Promise<void>;
          SetOpenWindowCount(count: number): Promise<void>;
          GetOpenWindowCount(): Promise<number>;
          CanCloseMainWindow(): Promise<boolean>;
        };
        ChildController?: {
          GetConfig(): Promise<ChildWindowConfig>;
          SetWindowTitle(title: string): Promise<void>;
          BringToFront(): Promise<void>;
          CloseSelf(): Promise<void>;
          SelectDirectory(defaultDir: string): Promise<string>;
        };
      };
    };
    runtime?: {
      EventsOn(eventName: string, callback: (...data: any[]) => void): () => void;
      Quit(): void;
    };
  }
}

let activeChildCfg: ChildWindowConfig = {
  isChild: false,
  mode: '',
  param: '',
  key: '',
  bridgeAddr: '127.0.0.1:45890',
};

// Shared WebSocket event multiplexer for native OS child windows
type WSListener = (payload: any) => void;
const wsListeners = new Map<string, Set<WSListener>>();
let wsConn: WebSocket | null = null;
let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;

function ensureChildWebSocket(bridgeAddr: string, myKey: string) {
  if (wsConn && (wsConn.readyState === WebSocket.OPEN || wsConn.readyState === WebSocket.CONNECTING)) {
    return;
  }
  try {
    const sock = new WebSocket(`ws://${bridgeAddr}/ws`);
    wsConn = sock;
    sock.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        const eventName: string = msg?.event;
        const payload = msg?.payload;
        if (!eventName) return;

        // Auto-raise this OS child window when re-opened or when main window close is blocked
        if (
          (eventName === 'window:focus' && payload?.key === myKey) ||
          eventName === 'window:close-blocked'
        ) {
          window.go?.controllers?.ChildController?.BringToFront();
        }

        const handlers = wsListeners.get(eventName);
        if (handlers) {
          handlers.forEach((fn) => fn(payload));
        }
      } catch {
        // ignore malformed frames
      }
    };
    sock.onclose = () => {
      wsConn = null;
      if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
      wsReconnectTimer = setTimeout(() => ensureChildWebSocket(bridgeAddr, myKey), 1000);
    };
  } catch {
    // ignore
  }
}

async function bridgeFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const base = `http://${activeChildCfg.bridgeAddr || '127.0.0.1:45890'}`;
  const resp = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok) {
    throw new Error(data?.error || `HTTP ${resp.status}`);
  }
  return data as T;
}

const DEFAULT_CATEGORIES: Category[] = [
  { id: 1, name: 'Compressed', extensions: 'zip,rar,7z,tar,gz,bz2,xz,tgz,iso', saveDir: '', sortOrder: 1, isSystem: true, count: 0 },
  { id: 2, name: 'Documents', extensions: 'pdf,doc,docx,xls,xlsx,ppt,pptx,txt,md,csv', saveDir: '', sortOrder: 2, isSystem: true, count: 0 },
  { id: 3, name: 'Music', extensions: 'mp3,wav,flac,aac,ogg,m4a,opus', saveDir: '', sortOrder: 3, isSystem: true, count: 0 },
  { id: 4, name: 'Programs', extensions: 'exe,msi,dmg,pkg,deb,rpm,appimage,apk', saveDir: '', sortOrder: 4, isSystem: true, count: 0 },
  { id: 5, name: 'Video', extensions: 'mp4,mkv,avi,mov,wmv,flv,webm', saveDir: '', sortOrder: 5, isSystem: true, count: 0 },
  { id: 6, name: 'General', extensions: '', saveDir: '', sortOrder: 6, isSystem: true, count: 0 },
];

const DEFAULT_QUEUES: Queue[] = [
  { id: 1, name: 'Main Download Queue', maxConcurrent: 2, isRunning: false, scheduleEnabled: false, startTime: '', stopTime: '', stopOnComplete: false, createdAt: new Date().toISOString(), itemCount: 0, activeCount: 0 },
  { id: 2, name: 'Synchronization Queue', maxConcurrent: 1, isRunning: false, scheduleEnabled: false, startTime: '', stopTime: '', stopOnComplete: false, createdAt: new Date().toISOString(), itemCount: 0, activeCount: 0 },
];

const DEFAULT_SETTINGS: AppSettings = {
  defaultSaveDir: '~/Downloads/NGUN-X',
  defaultConnections: 8,
  maxConcurrentDownloads: 4,
  globalSpeedLimitBps: 0,
  globalSpeedLimitOn: false,
  userAgent: 'Mozilla/5.0 NGUN-X/1.0',
  bridgeEnabled: true,
  bridgePort: 45890,
  autoOpenProgressModal: true,
  categorizeSubfolders: false,
  maxRetries: 3,
  showTrayNotifications: true,
  language: 'en',
};

const api = {
  child: {
    async init(): Promise<ChildWindowConfig> {
      if (window.go?.controllers?.ChildController) {
        const cfg = await window.go.controllers.ChildController.GetConfig();
        activeChildCfg = cfg;
        if (cfg.isChild && cfg.bridgeAddr) {
          ensureChildWebSocket(cfg.bridgeAddr, cfg.key);
        }
        return cfg;
      }
      return activeChildCfg;
    },
    getConfig(): ChildWindowConfig {
      return activeChildCfg;
    },
    async setTitle(title: string): Promise<void> {
      await window.go?.controllers?.ChildController?.SetWindowTitle(title);
    },
    async closeSelf(): Promise<void> {
      if (window.go?.controllers?.ChildController) {
        await window.go.controllers.ChildController.CloseSelf();
      } else {
        window.close();
      }
    },
  },

  downloads: {
    async list(): Promise<Download[]> {
      if (window.go?.controllers?.DownloadController) {
        return (await window.go.controllers.DownloadController.ListDownloads()) ?? [];
      }
      if (activeChildCfg.isChild) {
        return (await bridgeFetch<Download[]>('/api/v1/downloads')) ?? [];
      }
      return [];
    },
    async get(id: string): Promise<Download | null> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.GetDownload(id);
      }
      if (activeChildCfg.isChild) {
        return bridgeFetch<Download>(`/api/v1/downloads/${encodeURIComponent(id)}/detail`);
      }
      return null;
    },
    async getPending(token: string): Promise<AddDownloadRequest | null> {
      if (activeChildCfg.isChild || token) {
        return bridgeFetch<AddDownloadRequest>(`/api/v1/pending-downloads/${encodeURIComponent(token)}`);
      }
      return null;
    },
    async deletePending(token: string): Promise<void> {
      if (!token) return;
      try {
        await bridgeFetch(`/api/v1/pending-downloads/${encodeURIComponent(token)}`, {
          method: 'DELETE',
        });
      } catch {
        // ignore cleanup failures
      }
    },
    async getSnapshot(id: string): Promise<ProgressSnapshot | null> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.GetProgressSnapshot(id);
      }
      if (activeChildCfg.isChild) {
        return bridgeFetch<ProgressSnapshot>(`/api/v1/downloads/${encodeURIComponent(id)}`);
      }
      return null;
    },
    async probe(url: string, cookies = '', userAgent = '', referer = ''): Promise<ProbeResult> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.ProbeURL(url, cookies, userAgent, referer);
      }
      if (activeChildCfg.isChild) {
        return bridgeFetch<ProbeResult>('/api/v1/probe', {
          method: 'POST',
          body: JSON.stringify({ url, cookies, userAgent, referer }),
        });
      }
      throw new Error('Wails runtime is not connected');
    },
    async add(req: AddDownloadRequest): Promise<Download> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.AddDownload(req);
      }
      if (activeChildCfg.isChild) {
        return bridgeFetch<Download>('/api/v1/downloads', {
          method: 'POST',
          body: JSON.stringify(req),
        });
      }
      throw new Error('Wails runtime is not connected');
    },
    async start(id: string): Promise<void> {
      if (window.go?.controllers?.DownloadController) {
        await window.go.controllers.DownloadController.StartDownload(id);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch(`/api/v1/downloads/${encodeURIComponent(id)}/start`, { method: 'POST' });
      }
    },
    async resume(id: string): Promise<void> {
      if (window.go?.controllers?.DownloadController) {
        await window.go.controllers.DownloadController.ResumeDownload(id);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch(`/api/v1/downloads/${encodeURIComponent(id)}/resume`, { method: 'POST' });
      }
    },
    async stop(id: string): Promise<void> {
      if (window.go?.controllers?.DownloadController) {
        await window.go.controllers.DownloadController.StopDownload(id);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch(`/api/v1/downloads/${encodeURIComponent(id)}/stop`, { method: 'POST' });
      }
    },
    async stopAll(): Promise<void> {
      await window.go?.controllers?.DownloadController?.StopAll();
    },
    async remove(id: string, deleteFromDisk = false): Promise<void> {
      if (window.go?.controllers?.DownloadController) {
        await window.go.controllers.DownloadController.DeleteDownload(id, deleteFromDisk);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch(`/api/v1/downloads/${encodeURIComponent(id)}?deleteFromDisk=${deleteFromDisk}`, {
          method: 'DELETE',
        });
      }
    },
    async removeMultiple(ids: string[], deleteFromDisk = false): Promise<void> {
      if (window.go?.controllers?.DownloadController) {
        await window.go.controllers.DownloadController.DeleteMultiple(ids, deleteFromDisk);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch('/api/v1/downloads/delete-multiple', {
          method: 'POST',
          body: JSON.stringify({ ids, deleteFromDisk }),
        });
      }
    },
    async deleteCompleted(): Promise<number> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.DeleteCompleted();
      }
      if (activeChildCfg.isChild) {
        const r = await bridgeFetch<{ count: number }>('/api/v1/downloads/delete-completed', { method: 'POST' });
        return r?.count ?? 0;
      }
      return 0;
    },
    async setSpeedLimit(id: string, limitBPS: number): Promise<void> {
      if (window.go?.controllers?.DownloadController) {
        await window.go.controllers.DownloadController.SetDownloadSpeedLimit(id, limitBPS);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch(`/api/v1/downloads/${encodeURIComponent(id)}/speed-limit`, {
          method: 'POST',
          body: JSON.stringify({ limitBps: limitBPS }),
        });
      }
    },
    async setCompletionAction(id: string, action: CompletionAction): Promise<void> {
      if (window.go?.controllers?.DownloadController) {
        await window.go.controllers.DownloadController.SetCompletionAction(id, action);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch(`/api/v1/downloads/${encodeURIComponent(id)}/completion`, {
          method: 'POST',
          body: JSON.stringify(action),
        });
      }
    },
    async moveToQueue(id: string, queueName: string): Promise<void> {
      await window.go?.controllers?.DownloadController?.MoveToQueue(id, queueName);
    },
    async openFile(id: string): Promise<void> {
      if (window.go?.controllers?.DownloadController) {
        await window.go.controllers.DownloadController.OpenFile(id);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch(`/api/v1/downloads/${encodeURIComponent(id)}/open-file`, { method: 'POST' });
      }
    },
    async openFolder(id: string): Promise<void> {
      if (window.go?.controllers?.DownloadController) {
        await window.go.controllers.DownloadController.OpenFolder(id);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch(`/api/v1/downloads/${encodeURIComponent(id)}/open-folder`, { method: 'POST' });
      }
    },
    async selectSaveDirectory(defaultDir: string): Promise<string> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.SelectSaveDirectory(defaultDir);
      }
      if (window.go?.controllers?.ChildController) {
        return window.go.controllers.ChildController.SelectDirectory(defaultDir);
      }
      return defaultDir;
    },
  },

  categories: {
    async list(): Promise<Category[]> {
      if (window.go?.controllers?.CategoryController) {
        return (await window.go.controllers.CategoryController.ListCategories()) ?? DEFAULT_CATEGORIES;
      }
      if (activeChildCfg.isChild) {
        return (await bridgeFetch<Category[]>('/api/v1/categories')) ?? DEFAULT_CATEGORIES;
      }
      return DEFAULT_CATEGORIES;
    },
    async summary(): Promise<CategorySummary> {
      if (window.go?.controllers?.CategoryController) {
        return window.go.controllers.CategoryController.GetSummary();
      }
      if (activeChildCfg.isChild) {
        return bridgeFetch<CategorySummary>('/api/v1/categories/summary');
      }
      return { allCount: 0, unfinishedCount: 0, finishedCount: 0, categoryCounts: {}, queueCounts: {} };
    },
    async update(cat: Category): Promise<void> {
      if (window.go?.controllers?.CategoryController) {
        await window.go.controllers.CategoryController.UpdateCategory(cat);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch('/api/v1/categories/update', {
          method: 'POST',
          body: JSON.stringify(cat),
        });
      }
    },
    async create(name: string, extensions: string, saveDir: string): Promise<void> {
      if (window.go?.controllers?.CategoryController) {
        await window.go.controllers.CategoryController.CreateCategory(name, extensions, saveDir);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch('/api/v1/categories', {
          method: 'POST',
          body: JSON.stringify({ name, extensions, saveDir }),
        });
      }
    },
  },

  settings: {
    async get(): Promise<AppSettings> {
      if (window.go?.controllers?.SettingsController) {
        return window.go.controllers.SettingsController.GetSettings();
      }
      if (activeChildCfg.isChild) {
        return bridgeFetch<AppSettings>('/api/v1/settings');
      }
      return DEFAULT_SETTINGS;
    },
    async save(s: AppSettings): Promise<void> {
      if (window.go?.controllers?.SettingsController) {
        await window.go.controllers.SettingsController.SaveSettings(s);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch('/api/v1/settings', {
          method: 'POST',
          body: JSON.stringify(s),
        });
      }
    },
    async setGlobalSpeedLimit(enabled: boolean, limitBPS: number): Promise<void> {
      if (window.go?.controllers?.SettingsController) {
        await window.go.controllers.SettingsController.SetGlobalSpeedLimit(enabled, limitBPS);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch('/api/v1/settings/speed-limit', {
          method: 'POST',
          body: JSON.stringify({ enabled, limitBps: limitBPS }),
        });
      }
    },
    async bridgeStatus(): Promise<BridgeStatus> {
      if (window.go?.controllers?.SettingsController) {
        return window.go.controllers.SettingsController.GetBridgeStatus();
      }
      if (activeChildCfg.isChild) {
        return bridgeFetch<BridgeStatus>('/api/v1/bridge-status');
      }
      return {
        running: false,
        address: '127.0.0.1:45890',
        activeDownloads: 0,
        totalTransferRate: 0,
        globalSpeedLimitOn: false,
        globalSpeedLimit: 0,
      };
    },
    async mediaToolStatus(): Promise<MediaToolStatus> {
      if (window.go?.controllers?.SettingsController) {
        return window.go.controllers.SettingsController.GetMediaToolStatus();
      }
      if (activeChildCfg.isChild) {
        return bridgeFetch<MediaToolStatus>('/api/v1/media-tools');
      }
      return { ytDlpReady: false, ytDlpPath: '', ytDlpDownloading: false, ffmpegReady: false, ffmpegPath: '' };
    },
    async ensureVideoEngine(forceUpdate = false): Promise<MediaToolStatus> {
      if (window.go?.controllers?.SettingsController) {
        return window.go.controllers.SettingsController.EnsureVideoEngine(forceUpdate);
      }
      if (activeChildCfg.isChild) {
        return bridgeFetch<MediaToolStatus>('/api/v1/media-tools/ensure', {
          method: 'POST',
          body: JSON.stringify({ forceUpdate }),
        });
      }
      return { ytDlpReady: false, ytDlpPath: '', ytDlpDownloading: false, ffmpegReady: false, ffmpegPath: '' };
    },
  },

  updater: {
    async version(): Promise<string> {
      if (window.go?.controllers?.SettingsController?.GetAppVersion) {
        return window.go.controllers.SettingsController.GetAppVersion();
      }
      if (activeChildCfg.isChild) {
        const res = await bridgeFetch<{ version: string }>('/api/v1/updater/version');
        return res?.version || '1.2.0';
      }
      return '1.2.0';
    },
    async check(): Promise<UpdateCheckResult> {
      if (window.go?.controllers?.SettingsController?.CheckForUpdate) {
        return window.go.controllers.SettingsController.CheckForUpdate();
      }
      return bridgeFetch<UpdateCheckResult>('/api/v1/updater/check');
    },
    async startDownload(): Promise<UpdateDownloadState> {
      if (window.go?.controllers?.SettingsController?.StartUpdateDownload) {
        return window.go.controllers.SettingsController.StartUpdateDownload();
      }
      return bridgeFetch<UpdateDownloadState>('/api/v1/updater/download', {
        method: 'POST',
        body: '{}',
      });
    },
    async status(): Promise<UpdateDownloadState> {
      if (window.go?.controllers?.SettingsController?.GetUpdateStatus) {
        return window.go.controllers.SettingsController.GetUpdateStatus();
      }
      return bridgeFetch<UpdateDownloadState>('/api/v1/updater/status');
    },
    async cancel(): Promise<void> {
      if (window.go?.controllers?.SettingsController?.CancelUpdateDownload) {
        await window.go.controllers.SettingsController.CancelUpdateDownload();
        return;
      }
      await bridgeFetch('/api/v1/updater/cancel', { method: 'POST', body: '{}' });
    },
    async install(): Promise<void> {
      if (window.go?.controllers?.SettingsController?.InstallUpdate) {
        await window.go.controllers.SettingsController.InstallUpdate();
        return;
      }
      await bridgeFetch('/api/v1/updater/install', { method: 'POST', body: '{}' });
    },
  },

  queues: {
    async list(): Promise<Queue[]> {
      if (window.go?.controllers?.QueueController) {
        return (await window.go.controllers.QueueController.ListQueues()) ?? DEFAULT_QUEUES;
      }
      if (activeChildCfg.isChild) {
        return (await bridgeFetch<Queue[]>('/api/v1/queues')) ?? DEFAULT_QUEUES;
      }
      return DEFAULT_QUEUES;
    },
    async create(name: string, maxConcurrent: number): Promise<void> {
      if (window.go?.controllers?.QueueController) {
        await window.go.controllers.QueueController.CreateQueue(name, maxConcurrent);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch('/api/v1/queues', {
          method: 'POST',
          body: JSON.stringify({ name, maxConcurrent }),
        });
      }
    },
    async update(q: Queue): Promise<void> {
      if (window.go?.controllers?.QueueController) {
        await window.go.controllers.QueueController.UpdateQueue(q);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch('/api/v1/queues/update', {
          method: 'POST',
          body: JSON.stringify(q),
        });
      }
    },
    async remove(name: string): Promise<void> {
      await window.go?.controllers?.QueueController?.DeleteQueue(name);
    },
    async start(name: string): Promise<void> {
      if (window.go?.controllers?.QueueController) {
        await window.go.controllers.QueueController.StartQueue(name);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch('/api/v1/queues/start', {
          method: 'POST',
          body: JSON.stringify({ name }),
        });
      }
    },
    async stop(name: string): Promise<void> {
      if (window.go?.controllers?.QueueController) {
        await window.go.controllers.QueueController.StopQueue(name);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch('/api/v1/queues/stop', {
          method: 'POST',
          body: JSON.stringify({ name }),
        });
      }
    },
  },

  events: {
    on<T = any>(eventName: string, handler: (payload: T) => void): () => void {
      if (!activeChildCfg.isChild && window.runtime?.EventsOn) {
        return window.runtime.EventsOn(eventName, (data: T) => handler(data));
      }
      if (activeChildCfg.isChild) {
        ensureChildWebSocket(activeChildCfg.bridgeAddr, activeChildCfg.key);
        let set = wsListeners.get(eventName);
        if (!set) {
          set = new Set();
          wsListeners.set(eventName, set);
        }
        const cb: WSListener = (data) => handler(data as T);
        set.add(cb);
        return () => {
          set?.delete(cb);
        };
      }
      return () => {};
    },
  },

  window: {
    async openChild(mode: string, param = ''): Promise<void> {
      if (window.go?.controllers?.WindowController) {
        await window.go.controllers.WindowController.OpenChildWindow(mode, param);
        return;
      }
      if (activeChildCfg.isChild) {
        await bridgeFetch('/api/v1/windows/open', {
          method: 'POST',
          body: JSON.stringify({ mode, param }),
        });
      }
    },
    async getOpenCount(): Promise<number> {
      if (window.go?.controllers?.WindowController) {
        return window.go.controllers.WindowController.GetOpenWindowCount();
      }
      return 0;
    },
    async setOpenCount(count: number): Promise<void> {
      await window.go?.controllers?.WindowController?.SetOpenWindowCount(count);
    },
    async canClose(): Promise<boolean> {
      if (window.go?.controllers?.WindowController) {
        return window.go.controllers.WindowController.CanCloseMainWindow();
      }
      return true;
    },
  },

  quit(): void {
    window.runtime?.Quit?.();
  },
};

export default api;
