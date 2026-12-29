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
} from '../types';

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
          SetOpenWindowCount(count: number): Promise<void>;
          GetOpenWindowCount(): Promise<number>;
          CanCloseMainWindow(): Promise<boolean>;
        };
      };
    };
    runtime?: {
      EventsOn(eventName: string, callback: (...data: any[]) => void): () => void;
      Quit(): void;
    };
  }
}

export const isWailsEnv = (): boolean => Boolean(window.go?.controllers?.DownloadController);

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
};

const api = {
  downloads: {
    async list(): Promise<Download[]> {
      if (window.go?.controllers?.DownloadController) {
        return (await window.go.controllers.DownloadController.ListDownloads()) ?? [];
      }
      return [];
    },
    async getSnapshot(id: string): Promise<ProgressSnapshot | null> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.GetProgressSnapshot(id);
      }
      return null;
    },
    async probe(url: string, cookies = '', userAgent = '', referer = ''): Promise<ProbeResult> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.ProbeURL(url, cookies, userAgent, referer);
      }
      throw new Error('Wails runtime is not connected');
    },
    async add(req: AddDownloadRequest): Promise<Download> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.AddDownload(req);
      }
      throw new Error('Wails runtime is not connected');
    },
    async start(id: string): Promise<void> {
      await window.go?.controllers?.DownloadController?.StartDownload(id);
    },
    async resume(id: string): Promise<void> {
      await window.go?.controllers?.DownloadController?.ResumeDownload(id);
    },
    async stop(id: string): Promise<void> {
      await window.go?.controllers?.DownloadController?.StopDownload(id);
    },
    async stopAll(): Promise<void> {
      await window.go?.controllers?.DownloadController?.StopAll();
    },
    async remove(id: string, deleteFromDisk = false): Promise<void> {
      await window.go?.controllers?.DownloadController?.DeleteDownload(id, deleteFromDisk);
    },
    async removeMultiple(ids: string[], deleteFromDisk = false): Promise<void> {
      await window.go?.controllers?.DownloadController?.DeleteMultiple(ids, deleteFromDisk);
    },
    async deleteCompleted(): Promise<number> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.DeleteCompleted();
      }
      return 0;
    },
    async setSpeedLimit(id: string, limitBPS: number): Promise<void> {
      await window.go?.controllers?.DownloadController?.SetDownloadSpeedLimit(id, limitBPS);
    },
    async setCompletionAction(id: string, action: CompletionAction): Promise<void> {
      await window.go?.controllers?.DownloadController?.SetCompletionAction(id, action);
    },
    async moveToQueue(id: string, queueName: string): Promise<void> {
      await window.go?.controllers?.DownloadController?.MoveToQueue(id, queueName);
    },
    async openFile(id: string): Promise<void> {
      await window.go?.controllers?.DownloadController?.OpenFile(id);
    },
    async openFolder(id: string): Promise<void> {
      await window.go?.controllers?.DownloadController?.OpenFolder(id);
    },
    async selectSaveDirectory(defaultDir: string): Promise<string> {
      if (window.go?.controllers?.DownloadController) {
        return window.go.controllers.DownloadController.SelectSaveDirectory(defaultDir);
      }
      return defaultDir;
    },
  },

  categories: {
    async list(): Promise<Category[]> {
      if (window.go?.controllers?.CategoryController) {
        return (await window.go.controllers.CategoryController.ListCategories()) ?? DEFAULT_CATEGORIES;
      }
      return DEFAULT_CATEGORIES;
    },
    async summary(): Promise<CategorySummary> {
      if (window.go?.controllers?.CategoryController) {
        return window.go.controllers.CategoryController.GetSummary();
      }
      return { allCount: 0, unfinishedCount: 0, finishedCount: 0, categoryCounts: {}, queueCounts: {} };
    },
    async update(cat: Category): Promise<void> {
      await window.go?.controllers?.CategoryController?.UpdateCategory(cat);
    },
    async create(name: string, extensions: string, saveDir: string): Promise<void> {
      await window.go?.controllers?.CategoryController?.CreateCategory(name, extensions, saveDir);
    },
  },

  settings: {
    async get(): Promise<AppSettings> {
      if (window.go?.controllers?.SettingsController) {
        return window.go.controllers.SettingsController.GetSettings();
      }
      return DEFAULT_SETTINGS;
    },
    async save(s: AppSettings): Promise<void> {
      await window.go?.controllers?.SettingsController?.SaveSettings(s);
    },
    async setGlobalSpeedLimit(enabled: boolean, limitBPS: number): Promise<void> {
      await window.go?.controllers?.SettingsController?.SetGlobalSpeedLimit(enabled, limitBPS);
    },
    async bridgeStatus(): Promise<BridgeStatus> {
      if (window.go?.controllers?.SettingsController) {
        return window.go.controllers.SettingsController.GetBridgeStatus();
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
      return { ytDlpReady: false, ytDlpPath: '', ytDlpDownloading: false, ffmpegReady: false, ffmpegPath: '' };
    },
    async ensureVideoEngine(forceUpdate = false): Promise<MediaToolStatus> {
      if (window.go?.controllers?.SettingsController) {
        return window.go.controllers.SettingsController.EnsureVideoEngine(forceUpdate);
      }
      return { ytDlpReady: false, ytDlpPath: '', ytDlpDownloading: false, ffmpegReady: false, ffmpegPath: '' };
    },
  },

  queues: {
    async list(): Promise<Queue[]> {
      if (window.go?.controllers?.QueueController) {
        return (await window.go.controllers.QueueController.ListQueues()) ?? DEFAULT_QUEUES;
      }
      return DEFAULT_QUEUES;
    },
    async create(name: string, maxConcurrent: number): Promise<void> {
      await window.go?.controllers?.QueueController?.CreateQueue(name, maxConcurrent);
    },
    async update(q: Queue): Promise<void> {
      await window.go?.controllers?.QueueController?.UpdateQueue(q);
    },
    async remove(name: string): Promise<void> {
      await window.go?.controllers?.QueueController?.DeleteQueue(name);
    },
    async start(name: string): Promise<void> {
      await window.go?.controllers?.QueueController?.StartQueue(name);
    },
    async stop(name: string): Promise<void> {
      await window.go?.controllers?.QueueController?.StopQueue(name);
    },
  },

  events: {
    on<T = any>(eventName: string, handler: (payload: T) => void): () => void {
      if (window.runtime?.EventsOn) {
        return window.runtime.EventsOn(eventName, (data: T) => handler(data));
      }
      return () => {};
    },
  },

  window: {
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
