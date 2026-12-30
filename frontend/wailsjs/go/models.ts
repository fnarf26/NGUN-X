export namespace controllers {
	
	export class ChildWindowConfig {
	    isChild: boolean;
	    mode: string;
	    param: string;
	    key: string;
	    bridgeAddr: string;
	
	    static createFrom(source: any = {}) {
	        return new ChildWindowConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.isChild = source["isChild"];
	        this.mode = source["mode"];
	        this.param = source["param"];
	        this.key = source["key"];
	        this.bridgeAddr = source["bridgeAddr"];
	    }
	}

}

export namespace models {
	
	export class CompletionAction {
	    notify: boolean;
	    openFile: boolean;
	    openFolder: boolean;
	    quitApp: boolean;
	
	    static createFrom(source: any = {}) {
	        return new CompletionAction(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.notify = source["notify"];
	        this.openFile = source["openFile"];
	        this.openFolder = source["openFolder"];
	        this.quitApp = source["quitApp"];
	    }
	}
	export class AddDownloadRequest {
	    url: string;
	    sourceUrl?: string;
	    preferredFormatId?: string;
	    preferredQuality?: string;
	    audioUrl?: string;
	    audioSize?: number;
	    fileSize?: number;
	    fileName: string;
	    saveDir: string;
	    category: string;
	    queueName: string;
	    connections: number;
	    speedLimitBps: number;
	    description: string;
	    headers: Record<string, string>;
	    cookies: string;
	    userAgent: string;
	    referer: string;
	    startImmediately: boolean;
	    openWindow?: boolean;
	    isHls?: boolean;
	    hlsManifest?: string;
	    completionAction?: CompletionAction;
	
	    static createFrom(source: any = {}) {
	        return new AddDownloadRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.url = source["url"];
	        this.sourceUrl = source["sourceUrl"];
	        this.preferredFormatId = source["preferredFormatId"];
	        this.preferredQuality = source["preferredQuality"];
	        this.audioUrl = source["audioUrl"];
	        this.audioSize = source["audioSize"];
	        this.fileSize = source["fileSize"];
	        this.fileName = source["fileName"];
	        this.saveDir = source["saveDir"];
	        this.category = source["category"];
	        this.queueName = source["queueName"];
	        this.connections = source["connections"];
	        this.speedLimitBps = source["speedLimitBps"];
	        this.description = source["description"];
	        this.headers = source["headers"];
	        this.cookies = source["cookies"];
	        this.userAgent = source["userAgent"];
	        this.referer = source["referer"];
	        this.startImmediately = source["startImmediately"];
	        this.openWindow = source["openWindow"];
	        this.isHls = source["isHls"];
	        this.hlsManifest = source["hlsManifest"];
	        this.completionAction = this.convertValues(source["completionAction"], CompletionAction);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class AppSettings {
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
	
	    static createFrom(source: any = {}) {
	        return new AppSettings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.defaultSaveDir = source["defaultSaveDir"];
	        this.defaultConnections = source["defaultConnections"];
	        this.maxConcurrentDownloads = source["maxConcurrentDownloads"];
	        this.globalSpeedLimitBps = source["globalSpeedLimitBps"];
	        this.globalSpeedLimitOn = source["globalSpeedLimitOn"];
	        this.userAgent = source["userAgent"];
	        this.bridgeEnabled = source["bridgeEnabled"];
	        this.bridgePort = source["bridgePort"];
	        this.autoOpenProgressModal = source["autoOpenProgressModal"];
	        this.categorizeSubfolders = source["categorizeSubfolders"];
	        this.maxRetries = source["maxRetries"];
	        this.showTrayNotifications = source["showTrayNotifications"];
	    }
	}
	export class Category {
	    id: number;
	    name: string;
	    extensions: string;
	    saveDir: string;
	    sortOrder: number;
	    isSystem: boolean;
	    count: number;
	
	    static createFrom(source: any = {}) {
	        return new Category(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.extensions = source["extensions"];
	        this.saveDir = source["saveDir"];
	        this.sortOrder = source["sortOrder"];
	        this.isSystem = source["isSystem"];
	        this.count = source["count"];
	    }
	}
	export class CategorySummary {
	    allCount: number;
	    unfinishedCount: number;
	    finishedCount: number;
	    categoryCounts: Record<string, number>;
	    queueCounts: Record<string, number>;
	
	    static createFrom(source: any = {}) {
	        return new CategorySummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.allCount = source["allCount"];
	        this.unfinishedCount = source["unfinishedCount"];
	        this.finishedCount = source["finishedCount"];
	        this.categoryCounts = source["categoryCounts"];
	        this.queueCounts = source["queueCounts"];
	    }
	}
	export class Chunk {
	    id: number;
	    downloadId: string;
	    index: number;
	    startByte: number;
	    endByte: number;
	    downloaded: number;
	    status: string;
	    info: string;
	    // Go type: time
	    updatedAt: any;
	
	    static createFrom(source: any = {}) {
	        return new Chunk(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.downloadId = source["downloadId"];
	        this.index = source["index"];
	        this.startByte = source["startByte"];
	        this.endByte = source["endByte"];
	        this.downloaded = source["downloaded"];
	        this.status = source["status"];
	        this.info = source["info"];
	        this.updatedAt = this.convertValues(source["updatedAt"], null);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ChunkProgress {
	    index: number;
	    startByte: number;
	    endByte: number;
	    downloaded: number;
	    totalBytes: number;
	    progress: number;
	    status: string;
	    info: string;
	
	    static createFrom(source: any = {}) {
	        return new ChunkProgress(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.index = source["index"];
	        this.startByte = source["startByte"];
	        this.endByte = source["endByte"];
	        this.downloaded = source["downloaded"];
	        this.totalBytes = source["totalBytes"];
	        this.progress = source["progress"];
	        this.status = source["status"];
	        this.info = source["info"];
	    }
	}
	
	export class Download {
	    id: string;
	    url: string;
	    finalUrl: string;
	    audioUrl?: string;
	    audioSize?: number;
	    fileName: string;
	    savePath: string;
	    category: string;
	    queueName: string;
	    totalSize: number;
	    downloaded: number;
	    progress: number;
	    status: string;
	    statusText: string;
	    resumeCapable: boolean;
	    connections: number;
	    speedLimitBps: number;
	    transferRate: number;
	    timeLeftSec: number;
	    description: string;
	    headers: Record<string, string>;
	    cookies: string;
	    userAgent: string;
	    referer: string;
	    completionAction: CompletionAction;
	    errorMessage: string;
	    // Go type: time
	    lastTryAt?: any;
	    // Go type: time
	    completedAt?: any;
	    // Go type: time
	    createdAt: any;
	    // Go type: time
	    updatedAt: any;
	    chunks?: Chunk[];
	
	    static createFrom(source: any = {}) {
	        return new Download(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.url = source["url"];
	        this.finalUrl = source["finalUrl"];
	        this.audioUrl = source["audioUrl"];
	        this.audioSize = source["audioSize"];
	        this.fileName = source["fileName"];
	        this.savePath = source["savePath"];
	        this.category = source["category"];
	        this.queueName = source["queueName"];
	        this.totalSize = source["totalSize"];
	        this.downloaded = source["downloaded"];
	        this.progress = source["progress"];
	        this.status = source["status"];
	        this.statusText = source["statusText"];
	        this.resumeCapable = source["resumeCapable"];
	        this.connections = source["connections"];
	        this.speedLimitBps = source["speedLimitBps"];
	        this.transferRate = source["transferRate"];
	        this.timeLeftSec = source["timeLeftSec"];
	        this.description = source["description"];
	        this.headers = source["headers"];
	        this.cookies = source["cookies"];
	        this.userAgent = source["userAgent"];
	        this.referer = source["referer"];
	        this.completionAction = this.convertValues(source["completionAction"], CompletionAction);
	        this.errorMessage = source["errorMessage"];
	        this.lastTryAt = this.convertValues(source["lastTryAt"], null);
	        this.completedAt = this.convertValues(source["completedAt"], null);
	        this.createdAt = this.convertValues(source["createdAt"], null);
	        this.updatedAt = this.convertValues(source["updatedAt"], null);
	        this.chunks = this.convertValues(source["chunks"], Chunk);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class MediaFormat {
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
	
	    static createFrom(source: any = {}) {
	        return new MediaFormat(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.label = source["label"];
	        this.quality = source["quality"];
	        this.container = source["container"];
	        this.videoCodec = source["videoCodec"];
	        this.audioCodec = source["audioCodec"];
	        this.url = source["url"];
	        this.audioUrl = source["audioUrl"];
	        this.fileSize = source["fileSize"];
	        this.audioSize = source["audioSize"];
	        this.hasVideo = source["hasVideo"];
	        this.hasAudio = source["hasAudio"];
	        this.needsMux = source["needsMux"];
	        this.suggestedName = source["suggestedName"];
	        this.category = source["category"];
	        this.userAgent = source["userAgent"];
	        this.referer = source["referer"];
	    }
	}
	export class MediaInfo {
	    platform: string;
	    title: string;
	    author: string;
	    durationSeconds: number;
	    thumbnailUrl: string;
	    sourceUrl: string;
	    extractor: string;
	    formats: MediaFormat[];
	
	    static createFrom(source: any = {}) {
	        return new MediaInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.platform = source["platform"];
	        this.title = source["title"];
	        this.author = source["author"];
	        this.durationSeconds = source["durationSeconds"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	        this.sourceUrl = source["sourceUrl"];
	        this.extractor = source["extractor"];
	        this.formats = this.convertValues(source["formats"], MediaFormat);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ProbeResult {
	    url: string;
	    finalUrl: string;
	    fileName: string;
	    fileSize: number;
	    contentType: string;
	    resumeCapable: boolean;
	    category: string;
	    statusCode: number;
	    isMediaPage: boolean;
	    media?: MediaInfo;
	
	    static createFrom(source: any = {}) {
	        return new ProbeResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.url = source["url"];
	        this.finalUrl = source["finalUrl"];
	        this.fileName = source["fileName"];
	        this.fileSize = source["fileSize"];
	        this.contentType = source["contentType"];
	        this.resumeCapable = source["resumeCapable"];
	        this.category = source["category"];
	        this.statusCode = source["statusCode"];
	        this.isMediaPage = source["isMediaPage"];
	        this.media = this.convertValues(source["media"], MediaInfo);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ProgressSnapshot {
	    downloadId: string;
	    status: string;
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
	
	    static createFrom(source: any = {}) {
	        return new ProgressSnapshot(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.downloadId = source["downloadId"];
	        this.status = source["status"];
	        this.statusText = source["statusText"];
	        this.totalSize = source["totalSize"];
	        this.downloaded = source["downloaded"];
	        this.progress = source["progress"];
	        this.transferRate = source["transferRate"];
	        this.timeLeftSec = source["timeLeftSec"];
	        this.resumeCapable = source["resumeCapable"];
	        this.speedLimitBps = source["speedLimitBps"];
	        this.errorMessage = source["errorMessage"];
	        this.chunks = this.convertValues(source["chunks"], ChunkProgress);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Queue {
	    id: number;
	    name: string;
	    maxConcurrent: number;
	    isRunning: boolean;
	    scheduleEnabled: boolean;
	    startTime: string;
	    stopTime: string;
	    stopOnComplete: boolean;
	    // Go type: time
	    createdAt: any;
	    itemCount: number;
	    activeCount: number;
	
	    static createFrom(source: any = {}) {
	        return new Queue(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.maxConcurrent = source["maxConcurrent"];
	        this.isRunning = source["isRunning"];
	        this.scheduleEnabled = source["scheduleEnabled"];
	        this.startTime = source["startTime"];
	        this.stopTime = source["stopTime"];
	        this.stopOnComplete = source["stopOnComplete"];
	        this.createdAt = this.convertValues(source["createdAt"], null);
	        this.itemCount = source["itemCount"];
	        this.activeCount = source["activeCount"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace services {
	
	export class MediaToolStatus {
	    ytDlpReady: boolean;
	    ytDlpPath: string;
	    ytDlpDownloading: boolean;
	    ffmpegReady: boolean;
	    ffmpegPath: string;
	    lastError?: string;
	
	    static createFrom(source: any = {}) {
	        return new MediaToolStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ytDlpReady = source["ytDlpReady"];
	        this.ytDlpPath = source["ytDlpPath"];
	        this.ytDlpDownloading = source["ytDlpDownloading"];
	        this.ffmpegReady = source["ffmpegReady"];
	        this.ffmpegPath = source["ffmpegPath"];
	        this.lastError = source["lastError"];
	    }
	}

}

