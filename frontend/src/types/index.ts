export type DownloadStatus =
  | 'queued'
  | 'connecting'
  | 'downloading'
  | 'paused'
  | 'assembling'
  | 'completed'
  | 'error';

export type ChunkStatus =
  | 'pending'
  | 'connecting'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'error';

export interface CompletionAction {
  notify: boolean;
  openFile: boolean;
  openFolder: boolean;
  quitApp: boolean;
}

export interface ChunkProgress {
  index: number;
  startByte: number;
  endByte: number;
  downloaded: number;
  totalBytes: number;
  progress: number;
  status: ChunkStatus;
  info: string;
}

export interface Download {
  id: string;
  url: string;
  finalUrl: string;
  fileName: string;
  savePath: string;
  category: string;
  queueName: string;
  totalSize: number;
  downloaded: number;
  progress: number;
  status: DownloadStatus;
  statusText: string;
  resumeCapable: boolean;
  connections: number;
  speedLimitBps: number;
  transferRate: number;
  timeLeftSec: number;
  description: string;
  headers?: Record<string, string>;
  cookies?: string;
  userAgent?: string;
  referer?: string;
  completionAction: CompletionAction;
  errorMessage?: string;
  lastTryAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProgressSnapshot {
  downloadId: string;
  status: DownloadStatus;
  statusText: string;
  totalSize: number;
  downloaded: number;
  progress: number;
  transferRate: number;
  timeLeftSec: number;
  resumeCapable: boolean;
  speedLimitBps: number;
  errorMessage?: string;
  chunks: ChunkProgress[];
}

export interface AddDownloadRequest {
  url: string;
  sourceUrl?: string;
  preferredFormatId?: string;
  preferredQuality?: string;
  audioUrl?: string;
  audioSize?: number;
  fileSize?: number;
  fileName?: string;
  saveDir?: string;
  category?: string;
  queueName?: string;
  connections?: number;
  speedLimitBps?: number;
  description?: string;
  headers?: Record<string, string>;
  cookies?: string;
  userAgent?: string;
  referer?: string;
  startImmediately: boolean;
  openWindow?: boolean;
  isHls?: boolean;
  completionAction?: CompletionAction;
}

export interface MediaFormat {
  id: string;
  label: string;
  quality: string;
  container: string;
  videoCodec?: string;
  audioCodec?: string;
  url: string;
  audioUrl?: string;
  fileSize: number;
  audioSize?: number;
  hasVideo: boolean;
  hasAudio: boolean;
  needsMux: boolean;
  suggestedName: string;
  category: string;
  userAgent?: string;
  referer?: string;
}

export interface MediaInfo {
  platform: string;
  title: string;
  author: string;
  durationSeconds: number;
  thumbnailUrl: string;
  sourceUrl: string;
  extractor: string;
  formats: MediaFormat[];
}

export interface ProbeResult {
  url: string;
  finalUrl: string;
  fileName: string;
  fileSize: number;
  contentType: string;
  resumeCapable: boolean;
  category: string;
  statusCode: number;
  isMediaPage?: boolean;
  media?: MediaInfo;
}

export interface Category {
  id: number;
  name: string;
  extensions: string;
  saveDir: string;
  sortOrder: number;
  isSystem: boolean;
  count: number;
}

export interface CategorySummary {
  allCount: number;
  unfinishedCount: number;
  finishedCount: number;
  categoryCounts: Record<string, number>;
  queueCounts: Record<string, number>;
}

export interface Queue {
  id: number;
  name: string;
  maxConcurrent: number;
  isRunning: boolean;
  scheduleEnabled: boolean;
  startTime: string;
  stopTime: string;
  stopOnComplete: boolean;
  createdAt: string;
  itemCount: number;
  activeCount: number;
}

export type AppLanguage = 'en' | 'id';

export interface AppSettings {
  defaultSaveDir: string;
  defaultConnections: number;
  maxConcurrentDownloads: number;
  globalSpeedLimitBps: number;
  globalSpeedLimitOn: boolean;
  userAgent: string;
  bridgeEnabled: boolean;
  bridgePort: number;
  autoOpenProgressModal: boolean;
  categorizeSubfolders: boolean;
  maxRetries: number;
  showTrayNotifications: boolean;
  language: AppLanguage;
}

export interface BridgeStatus {
  running: boolean;
  address: string;
  activeDownloads: number;
  totalTransferRate: number;
  globalSpeedLimitOn: boolean;
  globalSpeedLimit: number;
}

export interface MediaToolStatus {
  ytDlpReady: boolean;
  ytDlpPath: string;
  ytDlpDownloading: boolean;
  ffmpegReady: boolean;
  ffmpegPath: string;
  lastError?: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  assetName: string;
  assetUrl: string;
  assetSize: number;
  publishedAt: string;
}

export interface UpdateDownloadState {
  status: 'idle' | 'downloading' | 'ready' | 'installing' | 'error';
  latestVersion: string;
  assetName: string;
  filePath: string;
  downloaded: number;
  totalSize: number;
  progress: number;
  transferRate: number;
  errorMessage?: string;
}

export type SidebarFilter =
  | { kind: 'all' }
  | { kind: 'category'; category: string }
  | { kind: 'unfinished' }
  | { kind: 'finished' }
  | { kind: 'queues' }
  | { kind: 'queue'; queueName: string };

export interface ToastMessage {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
}
