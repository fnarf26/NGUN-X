import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api from '../services/bridge';
import type { AppLanguage, AppSettings } from '../types';

export function normalizeLanguage(raw?: string | null): AppLanguage {
  const v = (raw || '').trim().toLowerCase();
  if (v === 'id' || v.startsWith('id-') || v.startsWith('id_') || v === 'indonesian') {
    return 'id';
  }
  return 'en';
}

const en = {
  // Common
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.delete': 'Delete',
  'common.browse': 'Browse',
  'common.save': 'Save',
  'common.unknown': 'Unknown',
  'common.auto': 'Auto',
  'common.yes': 'Yes',
  'common.no': 'No',
  'common.done': 'Done',
  'common.idle': 'Idle',
  'common.copyUrl': 'Copy URL',
  'common.unlimited': 'Unlimited',
  'common.later': 'Later',
  'common.open': 'Open',
  'common.openFile': 'Open File',
  'common.openFolder': 'Open Folder',
  'common.pause': 'Pause',
  'common.resume': 'Resume',
  'common.error': 'Error',

  // Categories
  'cat.Compressed': 'Compressed',
  'cat.Documents': 'Documents',
  'cat.Music': 'Music',
  'cat.Programs': 'Programs',
  'cat.Video': 'Video',
  'cat.General': 'General',

  // MenuBar
  'menu.tasks': 'Tasks',
  'menu.file': 'File',
  'menu.downloads': 'Downloads',
  'menu.view': 'View',
  'menu.help': 'Help',
  'menu.addNewDownload': 'Add new download...',
  'menu.schedulerQueues': 'Scheduler & Queues...',
  'menu.options': 'Options',
  'menu.optionsDots': 'Options...',
  'menu.exitApp': 'Exit NGUN-X',
  'menu.openFile': 'Open file',
  'menu.openContainingFolder': 'Open containing folder',
  'menu.removeSelected': 'Remove selected',
  'menu.resumeSelected': 'Resume selected',
  'menu.stopSelected': 'Stop selected',
  'menu.stopAllDownloads': 'Stop all downloads',
  'menu.deleteCompleted': 'Delete completed',
  'menu.enableSpeedLimiter': 'Enable Speed Limiter',
  'menu.disableSpeedLimiter': 'Disable Speed Limiter',
  'menu.categoriesSidebar': 'Categories Sidebar',
  'menu.toolbarLabels': 'Toolbar Labels',
  'menu.localhostBridgeInfo': 'Localhost Bridge Info',
  'menu.aboutApp': 'About NGUN-X',

  // Toolbar
  'toolbar.addUrl': 'Add URL',
  'toolbar.addUrlTitle': 'Add a new download URL (Ctrl+N)',
  'toolbar.resume': 'Resume',
  'toolbar.resumeTitle': 'Resume selected download(s)',
  'toolbar.stop': 'Stop',
  'toolbar.stopTitle': 'Pause selected download(s)',
  'toolbar.stopAll': 'Stop All',
  'toolbar.stopAllTitle': 'Pause all active downloads',
  'toolbar.delete': 'Delete',
  'toolbar.deleteTitle': 'Delete selected download(s)',
  'toolbar.deleteCompleted': 'Delete Completed',
  'toolbar.deleteCompletedTitle': 'Remove all completed items from list',
  'toolbar.options': 'Options',
  'toolbar.optionsTitle': 'Configure language, connections, folders, speed limit, and bridge',
  'toolbar.scheduler': 'Scheduler',
  'toolbar.schedulerTitle': 'Manage queues and scheduled download windows',
  'toolbar.startQueue': 'Start Queue',
  'toolbar.startQueueTitle': 'Start processing the active download queue',
  'toolbar.stopQueue': 'Stop Queue',
  'toolbar.stopQueueTitle': 'Stop active download queue',

  // Sidebar
  'sidebar.categories': 'Categories',
  'sidebar.totalCategories': 'Total Categories',
  'sidebar.allDownloads': 'All Downloads',
  'sidebar.unfinished': 'Unfinished',
  'sidebar.finished': 'Finished',
  'sidebar.queues': 'Queues',

  // MainPage filter titles & toasts
  'filter.all': 'All Downloads',
  'filter.category': 'All Downloads / {category}',
  'filter.unfinished': 'Unfinished Downloads',
  'filter.finished': 'Finished Downloads',
  'filter.queues': 'All Queues',
  'filter.queue': 'Queues / {queue}',
  'toast.downloadComplete': 'Download Complete',
  'toast.closeChildTitle': 'Close child windows first',
  'toast.closeChildDetail': 'There are still {count} open window(s). Close them before exiting the main app.',
  'toast.allPausedTitle': 'All Downloads Paused',
  'toast.allPausedDetail': 'Progress saved safely to SQLite.',
  'toast.completedClearedTitle': 'Completed Cleared',
  'toast.completedClearedDetail': 'Removed {count} completed record(s) from list.',
  'toast.actionFailed': 'Action Failed',
  'toast.noQueueTitle': 'No Queue Items',
  'toast.noQueueDetail': 'There are no pending downloads in {queue}.',
  'toast.queueStarted': 'Queue Started',
  'toast.queueStopped': 'Queue Stopped',
  'toast.limiterEnabled': 'Global Speed Limiter Enabled',
  'toast.limiterDisabled': 'Global Speed Limiter Disabled',
  'toast.cannotOpenFile': 'Cannot Open File',
  'toast.cannotOpenFolder': 'Cannot Open Folder',
  'toast.urlCopied': 'URL Copied',

  // DownloadTable
  'table.itemSingular': 'item',
  'table.itemPlural': 'items',
  'table.selectAll': 'Select All',
  'table.deselectAll': 'Deselect All',
  'table.deleteCount': 'Delete ({count})',
  'table.searchPlaceholder': 'Filter files or URLs...',
  'table.emptyTitle': 'No downloads in this view',
  'table.emptyDescPrefix': 'Click',
  'table.emptyDescSuffix': 'to start a high-speed multi-threaded download.',
  'table.addDownloadUrl': 'Add Download URL',
  'table.colFileName': 'File Name',
  'table.colQueue': 'Q',
  'table.colSize': 'Size',
  'table.colStatus': 'Status',
  'table.colTimeLeft': 'Time left',
  'table.colTransferRate': 'Transfer rate',
  'table.colLastTry': 'Last Try Date',
  'table.colDescription': 'Description',
  'table.statusComplete': 'Complete',
  'table.statusError': 'Error',
  'table.statusQueued': 'Queued',
  'table.statusFinalizing': 'Finalizing...',
  'table.openProgressTooltip': 'Open download progress window',
  'table.connShort': '{count} conn',
  'table.selectAllTooltip': 'Select All / Deselect All',

  // StatusBar
  'status.downloads': 'downloads',
  'status.selected': 'selected',
  'status.active': 'active',
  'status.toggleLimiter': 'Toggle Global Speed Limiter',
  'status.limitPrefix': 'Limit: {speed}',
  'status.limiterOff': 'Limiter: Off',
  'status.openBridgeSettings': 'Open Localhost Bridge Settings',

  // ContextMenu
  'ctx.downloadProgress': 'Download Progress',
  'ctx.resumeDownload': 'Resume Download',
  'ctx.pauseStop': 'Pause / Stop',
  'ctx.openFile': 'Open File',
  'ctx.openFolder': 'Open Folder',
  'ctx.copyUrl': 'Copy Download URL',
  'ctx.removeDownload': 'Remove Download...',

  // DeleteConfirmModal
  'delete.singlePrefix': 'Remove',
  'delete.singleSuffix': 'from your download list?',
  'delete.multiPrefix': 'Remove',
  'delete.multiCount': '{count} selected downloads',
  'delete.multiSuffix': 'from your download list?',
  'delete.fromDisk': 'Also delete downloaded file(s) permanently from disk',

  // DownloadCompleteModal
  'complete.title': 'Download complete',
  'complete.savedAs': 'Saved as',

  // DownloadInfoModal
  'dlInfo.url': 'URL',
  'dlInfo.category': 'Category',
  'dlInfo.saveAs': 'Save As',
  'dlInfo.browseFolder': 'Browse Folder',
  'dlInfo.rememberPathPrefix': 'Remember this path for',
  'dlInfo.rememberPathSuffix': 'category',
  'dlInfo.description': 'Description',
  'dlInfo.descPlaceholder': 'Optional note...',
  'dlInfo.downloadLater': 'Download Later',
  'dlInfo.startDownload': 'Start Download',
  'dlInfo.size': 'Size',
  'dlInfo.checking': 'Checking',
  'dlInfo.connBadge': '{count} Conn',
  'dlInfo.videoAudio': 'Video+Audio',
  'dlInfo.hlsStream': 'HLS Stream',
  'dlInfo.failedAdd': 'Failed to add download',

  // AddUrlModal
  'addUrl.addressLabel': 'Download Address (File URL or Video Page URL)',
  'addUrl.addressPlaceholder': 'https://example.com/file.zip or https://www.youtube.com/watch?v=...',
  'addUrl.inspect': 'Inspect',
  'addUrl.detecting': 'Detecting...',
  'addUrl.videoDetected': '{platform} Video Detected',
  'addUrl.formatsFound': '{count} formats found',
  'addUrl.selectQuality': 'Select Quality / Format',
  'addUrl.estSize': 'Est. {size}',
  'addUrl.stream': 'Stream',
  'addUrl.sizeLabel': 'Size:',
  'addUrl.categoryLabel': 'Category:',
  'addUrl.multiThreadReady': 'Multi-thread Ready',
  'addUrl.singleStream': 'Single Stream',
  'addUrl.dynamicPageHint': 'This page loads its video dynamically via browser scripts / embedded player. Open this URL in Chrome or Firefox and play the video — the NGUN-X browser extension will capture the HLS/MP4 stream and its resolutions automatically.',
  'addUrl.saveAsLabel': 'Save As (Optional)',
  'addUrl.saveAsPlaceholder': 'Auto-detected from server or video title',
  'addUrl.category': 'Category',
  'addUrl.autoDetect': 'Auto Detect',
  'addUrl.saveToDir': 'Save To Directory',
  'addUrl.queue': 'Queue',
  'addUrl.connections': 'Connections',
  'addUrl.threads': '{count} threads',
  'addUrl.description': 'Description',
  'addUrl.descPlaceholder': 'Optional note about this file...',
  'addUrl.advancedHeaders': 'Advanced Headers (Cookies, User-Agent, Referer)',
  'addUrl.cookies': 'Cookies',
  'addUrl.referer': 'Referer',
  'addUrl.customUa': 'Custom User-Agent',
  'addUrl.customUaPlaceholder': 'Leave blank to use default NGUN-X User-Agent',
  'addUrl.downloadLater': 'Download Later',
  'addUrl.startDownload': 'Start Download',
  'addUrl.invalidUrl': 'Please enter a valid HTTP or HTTPS download URL.',

  // ProgressModal & SegmentVisualizer
  'progress.tabStatus': 'Download status',
  'progress.tabLimiter': 'Speed Limiter',
  'progress.tabCompletion': 'Options on completion',
  'progress.status': 'Status',
  'progress.fileSize': 'File size',
  'progress.downloaded': 'Downloaded',
  'progress.transferRate': 'Transfer rate',
  'progress.timeLeft': 'Time left',
  'progress.resumeCapable': 'Resume capability',
  'progress.hideDetails': 'Hide details',
  'progress.showDetails': 'Show details',
  'progress.colDownloaded': 'Downloaded',
  'progress.colInfo': 'Info',
  'progress.waitingSegments': 'Waiting for connection segments...',
  'progress.segmentTitle': 'Start positions and download progress by connections',
  'progress.segmentActive': 'Active',
  'progress.segmentCompleted': 'Completed',
  'progress.segmentPaused': 'Paused',
  'progress.useLimiter': 'Use speed limiter for this download',
  'progress.useLimiterDesc': 'Token-bucket rate limiter takes effect immediately without pausing connections.',
  'progress.maxSpeed': 'Maximum download speed',
  'progress.applyLive': 'Apply Live',
  'progress.currentCap': 'Current per-download cap:',
  'progress.completionIntro': 'Choose automatic actions NGUN-X should execute once this file finishes downloading:',
  'progress.optNotifyTitle': 'Show download complete notification',
  'progress.optNotifyDesc': 'Display a completion banner when all segments have been verified.',
  'progress.optOpenFileTitle': 'Open downloaded file automatically',
  'progress.optOpenFileDesc': 'Launch the file using your operating system default application.',
  'progress.optOpenFolderTitle': 'Open containing folder on completion',
  'progress.optOpenFolderDesc': 'Highlight the saved file inside Windows Explorer or Linux file manager.',
  'progress.optQuitTitle': 'Exit NGUN-X when all active downloads complete',
  'progress.optQuitDesc': 'Automatically close the application once no other downloads remain active.',

  // OptionsModal
  'options.tabGeneral': 'General & Connection',
  'options.tabFileTypes': 'File Types',
  'options.tabSaveTo': 'Save To',
  'options.tabSpeed': 'Speed Limiter',
  'options.tabBridge': 'Localhost Bridge',
  'options.languageLabel': 'Application Language',
  'options.languageHint': 'Applied immediately across all NGUN-X windows.',
  'options.defaultDir': 'Default Download Directory',
  'options.defaultConnections': 'Default Connections',
  'options.connectionsOption': '{count} connections',
  'options.maxConcurrent': 'Max Concurrent',
  'options.chunkRetries': 'Chunk Retries',
  'options.defaultUa': 'Default User-Agent',
  'options.autoOpenProgress': 'Automatically open Download Progress window when starting a new download',
  'options.categorizeSubfolders': 'Organize downloaded files into category subfolders (Compressed, Video, Music, etc.)',
  'options.videoEngineTitle': 'Video Extractor Engine (YouTube & 1000+ Sites)',
  'options.engineUpdating': 'Updating...',
  'options.engineReady': 'Ready',
  'options.engineAutoSetup': 'Auto-setup on first video',
  'options.engineDesc': 'Click {action} to refresh video detection for YouTube & 1000+ sites if extraction fails.',
  'options.engineUpdateBtn': 'Update',
  'options.engineInstallBtn': 'Install Now',
  'options.fileTypesIntro': 'Files are automatically sorted into categories based on comma-separated extensions:',
  'options.autoExtMatch': 'Automatic extension matching',
  'options.saveToIntroPrefix': 'Set a custom default folder for each download category. Leave empty to use the automatic folder inside',
  'options.customFolder': 'Custom Folder',
  'options.autoDefault': 'Auto Default',
  'options.resetDefaultFolder': 'Reset to automatic default folder',
  'options.enableGlobalLimiter': 'Enable Global Speed Limiter',
  'options.enableGlobalLimiterDesc': 'Shared token bucket cap across all active downloads simultaneously.',
  'options.globalMaxSpeed': 'Global Maximum Speed (KB/sec)',
  'options.bridgeTitle': 'Localhost Browser Extension Bridge',
  'options.bridgeListening': 'Listening',
  'options.bridgeDisabled': 'Disabled',
  'options.bridgeDesc': 'Allows Chrome and Firefox extensions to send download links, video streams, and cookies directly to NGUN-X.',
  'options.bridgeInfo': 'Chrome and Firefox extensions will automatically connect to NGUN-X whenever the bridge is enabled and the port matches.',
  'options.advanced': 'Advanced',
  'options.bridgePort': 'Port (restart to change)',
  'options.saveOptions': 'Save Options',
  'options.disableBridgeTitle': 'Disable Browser Extension Bridge?',
  'options.disableBridgeB1': 'Browser extensions (Chrome & Firefox) will not be able to connect to NGUN-X or capture download links automatically.',
  'options.disableBridgeB2': "Files downloaded through your browser will fall back to the browser's built-in download manager.",
  'options.disableBridgeB3': 'Manual downloads (pasting links directly in NGUN-X) will continue to work normally.',
  'options.disableBridgeBtn': 'Disable Bridge',
  'options.keepEnabledBtn': 'Keep Enabled',

  // SchedulerModal
  'scheduler.queues': 'Queues',
  'scheduler.newQueuePlaceholder': 'New queue...',
  'scheduler.createQueueTitle': 'Create new queue',
  'scheduler.queueMeta': '{items} items • {active} active',
  'scheduler.stopNow': 'Stop Now',
  'scheduler.startNow': 'Start Now',
  'scheduler.simultaneous': 'Simultaneous downloads in this queue',
  'scheduler.enableDaily': 'Enable automatic daily schedule',
  'scheduler.startAt': 'Start queue at',
  'scheduler.stopAt': 'Stop queue at',
  'scheduler.applySchedule': 'Apply Schedule',

  // AboutModal
  'about.subtitle': 'Cross-Platform Download Manager',
  'about.description': 'is a native cross-platform (Windows & Linux) high-speed segmented download manager engineered with Go, Wails v2, React, and WAL-mode SQLite.',
  'about.goEngineSub': 'HTTP Multi-Thread',
  'about.sqliteSub': 'Persistent Resume',
  'about.bridgeSub': 'HTTP + WS :45890',
  'about.updateTitle': 'Application Updates',
  'about.checkUpdate': 'Check Update',
  'about.checking': 'Checking...',
  'about.upToDateTitle': 'You are up to date!',
  'about.upToDateDesc': 'You are running the latest version of NGUN-X ({version}).',
  'about.downloadingUpdate': 'Downloading NGUN-X v{version}...',
  'about.connecting': 'Connecting...',
  'about.readyTitle': 'Update v{version} Ready to Install!',
  'about.readyDesc': 'Click Install Update Now to apply the update. NGUN-X will close briefly while the installer runs.',
  'about.installNow': 'Install Update Now',
  'about.installing': 'Launching installer & closing NGUN-X to apply update...',
  'about.errStartDownload': 'Failed to start update download.',
  'about.errCheck': 'Failed to check for updates from GitHub.',
  'about.errInstall': 'Failed to launch the update installer.',
  'about.errGeneric': 'An error occurred while processing the update.',
} as const;

export type TranslationKey = keyof typeof en;

const id: Record<TranslationKey, string> = {
  // Common
  'common.cancel': 'Batal',
  'common.close': 'Tutup',
  'common.delete': 'Hapus',
  'common.browse': 'Pilih',
  'common.save': 'Simpan',
  'common.unknown': 'Tidak diketahui',
  'common.auto': 'Otomatis',
  'common.yes': 'Ya',
  'common.no': 'Tidak',
  'common.done': 'Selesai',
  'common.idle': 'Siaga',
  'common.copyUrl': 'Salin URL',
  'common.unlimited': 'Tanpa batas',
  'common.later': 'Nanti',
  'common.open': 'Buka',
  'common.openFile': 'Buka File',
  'common.openFolder': 'Buka Folder',
  'common.pause': 'Jeda',
  'common.resume': 'Lanjutkan',
  'common.error': 'Gagal',

  // Categories
  'cat.Compressed': 'Arsip',
  'cat.Documents': 'Dokumen',
  'cat.Music': 'Musik',
  'cat.Programs': 'Program',
  'cat.Video': 'Video',
  'cat.General': 'Umum',

  // MenuBar
  'menu.tasks': 'Tugas',
  'menu.file': 'Berkas',
  'menu.downloads': 'Unduhan',
  'menu.view': 'Tampilan',
  'menu.help': 'Bantuan',
  'menu.addNewDownload': 'Tambah unduhan baru...',
  'menu.schedulerQueues': 'Penjadwal & Antrian...',
  'menu.options': 'Pengaturan',
  'menu.optionsDots': 'Pengaturan...',
  'menu.exitApp': 'Keluar NGUN-X',
  'menu.openFile': 'Buka file',
  'menu.openContainingFolder': 'Buka folder tujuan',
  'menu.removeSelected': 'Hapus yang dipilih',
  'menu.resumeSelected': 'Lanjutkan yang dipilih',
  'menu.stopSelected': 'Hentikan yang dipilih',
  'menu.stopAllDownloads': 'Hentikan semua unduhan',
  'menu.deleteCompleted': 'Hapus yang selesai',
  'menu.enableSpeedLimiter': 'Aktifkan Pembatas Kecepatan',
  'menu.disableSpeedLimiter': 'Matikan Pembatas Kecepatan',
  'menu.categoriesSidebar': 'Panel Kategori',
  'menu.toolbarLabels': 'Label Toolbar',
  'menu.localhostBridgeInfo': 'Info Localhost Bridge',
  'menu.aboutApp': 'Tentang NGUN-X',

  // Toolbar
  'toolbar.addUrl': 'Tambah URL',
  'toolbar.addUrlTitle': 'Tambahkan URL unduhan baru (Ctrl+N)',
  'toolbar.resume': 'Lanjutkan',
  'toolbar.resumeTitle': 'Lanjutkan unduhan yang dipilih',
  'toolbar.stop': 'Hentikan',
  'toolbar.stopTitle': 'Jeda unduhan yang dipilih',
  'toolbar.stopAll': 'Stop Semua',
  'toolbar.stopAllTitle': 'Jeda semua unduhan yang aktif',
  'toolbar.delete': 'Hapus',
  'toolbar.deleteTitle': 'Hapus unduhan yang dipilih',
  'toolbar.deleteCompleted': 'Hapus Selesai',
  'toolbar.deleteCompletedTitle': 'Hapus semua item selesai dari daftar',
  'toolbar.options': 'Pengaturan',
  'toolbar.optionsTitle': 'Atur bahasa, koneksi, folder, batas kecepatan, dan bridge',
  'toolbar.scheduler': 'Penjadwal',
  'toolbar.schedulerTitle': 'Kelola antrian dan jadwal unduhan otomatis',
  'toolbar.startQueue': 'Mulai Antrian',
  'toolbar.startQueueTitle': 'Mulai memproses antrian unduhan aktif',
  'toolbar.stopQueue': 'Stop Antrian',
  'toolbar.stopQueueTitle': 'Hentikan antrian unduhan yang berjalan',

  // Sidebar
  'sidebar.categories': 'Kategori',
  'sidebar.totalCategories': 'Jumlah Kategori',
  'sidebar.allDownloads': 'Semua Unduhan',
  'sidebar.unfinished': 'Belum Selesai',
  'sidebar.finished': 'Selesai',
  'sidebar.queues': 'Antrian',

  // MainPage filter titles & toasts
  'filter.all': 'Semua Unduhan',
  'filter.category': 'Semua Unduhan / {category}',
  'filter.unfinished': 'Unduhan Belum Selesai',
  'filter.finished': 'Unduhan Selesai',
  'filter.queues': 'Semua Antrian',
  'filter.queue': 'Antrian / {queue}',
  'toast.downloadComplete': 'Unduhan Selesai',
  'toast.closeChildTitle': 'Tutup window tambahan terlebih dahulu',
  'toast.closeChildDetail': 'Masih ada {count} window yang terbuka. Tutup window tersebut sebelum menutup aplikasi utama.',
  'toast.allPausedTitle': 'Semua Unduhan Dijeda',
  'toast.allPausedDetail': 'Progres berhasil disimpan dengan aman ke SQLite.',
  'toast.completedClearedTitle': 'Daftar Selesai Dibersihkan',
  'toast.completedClearedDetail': 'Menghapus {count} catatan selesai dari daftar.',
  'toast.actionFailed': 'Aksi Gagal',
  'toast.noQueueTitle': 'Tidak Ada Antrian',
  'toast.noQueueDetail': 'Tidak ada daftar antrian di {queue}.',
  'toast.queueStarted': 'Antrian Dimulai',
  'toast.queueStopped': 'Antrian Dihentikan',
  'toast.limiterEnabled': 'Pembatas Kecepatan Global Aktif',
  'toast.limiterDisabled': 'Pembatas Kecepatan Global Nonaktif',
  'toast.cannotOpenFile': 'Gagal Membuka File',
  'toast.cannotOpenFolder': 'Gagal Membuka Folder',
  'toast.urlCopied': 'URL Disalin',

  // DownloadTable
  'table.itemSingular': 'item',
  'table.itemPlural': 'item',
  'table.selectAll': 'Pilih Semua',
  'table.deselectAll': 'Batal Pilih',
  'table.deleteCount': 'Hapus ({count})',
  'table.searchPlaceholder': 'Cari file atau URL...',
  'table.emptyTitle': 'Belum ada unduhan di tampilan ini',
  'table.emptyDescPrefix': 'Klik',
  'table.emptyDescSuffix': 'untuk memulai unduhan multi-thread berkecepatan tinggi.',
  'table.addDownloadUrl': 'Tambah URL Unduhan',
  'table.colFileName': 'Nama File',
  'table.colQueue': 'Q',
  'table.colSize': 'Ukuran',
  'table.colStatus': 'Status',
  'table.colTimeLeft': 'Sisa Waktu',
  'table.colTransferRate': 'Kecepatan',
  'table.colLastTry': 'Terakhir Dicoba',
  'table.colDescription': 'Keterangan',
  'table.statusComplete': 'Selesai',
  'table.statusError': 'Gagal',
  'table.statusQueued': 'Antri',
  'table.statusFinalizing': 'Menyelesaikan...',
  'table.openProgressTooltip': 'Buka jendela progres unduhan',
  'table.connShort': '{count} koneksi',
  'table.selectAllTooltip': 'Pilih Semua / Batal Pilih',

  // StatusBar
  'status.downloads': 'unduhan',
  'status.selected': 'dipilih',
  'status.active': 'aktif',
  'status.toggleLimiter': 'Aktifkan/Matikan Pembatas Kecepatan Global',
  'status.limitPrefix': 'Batas: {speed}',
  'status.limiterOff': 'Pembatas: Nonaktif',
  'status.openBridgeSettings': 'Buka Pengaturan Localhost Bridge',

  // ContextMenu
  'ctx.downloadProgress': 'Progres Unduhan',
  'ctx.resumeDownload': 'Lanjutkan Unduhan',
  'ctx.pauseStop': 'Jeda / Hentikan',
  'ctx.openFile': 'Buka File',
  'ctx.openFolder': 'Buka Folder',
  'ctx.copyUrl': 'Salin URL Unduhan',
  'ctx.removeDownload': 'Hapus Unduhan...',

  // DeleteConfirmModal
  'delete.singlePrefix': 'Hapus',
  'delete.singleSuffix': 'dari daftar unduhan?',
  'delete.multiPrefix': 'Hapus',
  'delete.multiCount': '{count} unduhan yang dipilih',
  'delete.multiSuffix': 'dari daftar unduhan?',
  'delete.fromDisk': 'Hapus permanen file yang sudah diunduh dari disk',

  // DownloadCompleteModal
  'complete.title': 'Unduhan selesai',
  'complete.savedAs': 'Disimpan di',

  // DownloadInfoModal
  'dlInfo.url': 'URL',
  'dlInfo.category': 'Kategori',
  'dlInfo.saveAs': 'Simpan Ke',
  'dlInfo.browseFolder': 'Pilih Folder',
  'dlInfo.rememberPathPrefix': 'Ingat lokasi ini untuk kategori',
  'dlInfo.rememberPathSuffix': '',
  'dlInfo.description': 'Keterangan',
  'dlInfo.descPlaceholder': 'Catatan opsional...',
  'dlInfo.downloadLater': 'Unduh Nanti',
  'dlInfo.startDownload': 'Mulai Unduh',
  'dlInfo.size': 'Ukuran',
  'dlInfo.checking': 'Memeriksa',
  'dlInfo.connBadge': '{count} Koneksi',
  'dlInfo.videoAudio': 'Video+Audio',
  'dlInfo.hlsStream': 'Stream HLS',
  'dlInfo.failedAdd': 'Gagal menambahkan unduhan',

  // AddUrlModal
  'addUrl.addressLabel': 'Alamat Unduhan (URL File atau Halaman Video)',
  'addUrl.addressPlaceholder': 'https://example.com/file.zip atau https://www.youtube.com/watch?v=...',
  'addUrl.inspect': 'Deteksi',
  'addUrl.detecting': 'Mendeteksi...',
  'addUrl.videoDetected': 'Video {platform} Terdeteksi',
  'addUrl.formatsFound': '{count} format ditemukan',
  'addUrl.selectQuality': 'Pilih Kualitas / Format',
  'addUrl.estSize': 'Perkiraan {size}',
  'addUrl.stream': 'Stream',
  'addUrl.sizeLabel': 'Ukuran:',
  'addUrl.categoryLabel': 'Kategori:',
  'addUrl.multiThreadReady': 'Siap Multi-Thread',
  'addUrl.singleStream': 'Stream Tunggal',
  'addUrl.dynamicPageHint': 'Halaman ini memuat video secara dinamis lewat skrip browser / pemutar tertanam. Buka URL ini di Chrome atau Firefox lalu putar videonya — ekstensi browser NGUN-X akan menangkap stream HLS/MP4 beserta resolusinya secara otomatis.',
  'addUrl.saveAsLabel': 'Nama File (Opsional)',
  'addUrl.saveAsPlaceholder': 'Otomatis dideteksi dari server atau judul video',
  'addUrl.category': 'Kategori',
  'addUrl.autoDetect': 'Deteksi Otomatis',
  'addUrl.saveToDir': 'Folder Tujuan',
  'addUrl.queue': 'Antrian',
  'addUrl.connections': 'Koneksi',
  'addUrl.threads': '{count} thread',
  'addUrl.description': 'Keterangan',
  'addUrl.descPlaceholder': 'Catatan opsional tentang file ini...',
  'addUrl.advancedHeaders': 'Header Lanjutan (Cookies, User-Agent, Referer)',
  'addUrl.cookies': 'Cookies',
  'addUrl.referer': 'Referer',
  'addUrl.customUa': 'User-Agent Kustom',
  'addUrl.customUaPlaceholder': 'Kosongkan untuk memakai User-Agent bawaan NGUN-X',
  'addUrl.downloadLater': 'Unduh Nanti',
  'addUrl.startDownload': 'Mulai Unduh',
  'addUrl.invalidUrl': 'Masukkan URL unduhan HTTP atau HTTPS yang valid.',

  // ProgressModal & SegmentVisualizer
  'progress.tabStatus': 'Status unduhan',
  'progress.tabLimiter': 'Pembatas Kecepatan',
  'progress.tabCompletion': 'Opsi saat selesai',
  'progress.status': 'Status',
  'progress.fileSize': 'Ukuran file',
  'progress.downloaded': 'Terunduh',
  'progress.transferRate': 'Kecepatan transfer',
  'progress.timeLeft': 'Sisa waktu',
  'progress.resumeCapable': 'Dukungan lanjutkan',
  'progress.hideDetails': 'Sembunyikan detail',
  'progress.showDetails': 'Tampilkan detail',
  'progress.colDownloaded': 'Terunduh',
  'progress.colInfo': 'Info',
  'progress.waitingSegments': 'Menunggu segmen koneksi...',
  'progress.segmentTitle': 'Posisi awal dan progres unduhan tiap koneksi',
  'progress.segmentActive': 'Aktif',
  'progress.segmentCompleted': 'Selesai',
  'progress.segmentPaused': 'Dijeda',
  'progress.useLimiter': 'Gunakan pembatas kecepatan untuk unduhan ini',
  'progress.useLimiterDesc': 'Pembatas kecepatan berlaku seketika tanpa menjeda koneksi.',
  'progress.maxSpeed': 'Kecepatan unduhan maksimum',
  'progress.applyLive': 'Terapkan',
  'progress.currentCap': 'Batas kecepatan unduhan saat ini:',
  'progress.completionIntro': 'Pilih aksi otomatis yang dijalankan NGUN-X setelah file ini selesai diunduh:',
  'progress.optNotifyTitle': 'Tampilkan notifikasi unduhan selesai',
  'progress.optNotifyDesc': 'Menampilkan jendela selesai setelah semua segmen terverifikasi.',
  'progress.optOpenFileTitle': 'Buka file secara otomatis',
  'progress.optOpenFileDesc': 'Menjalankan file dengan aplikasi bawaan sistem operasi.',
  'progress.optOpenFolderTitle': 'Buka folder penyimpanan saat selesai',
  'progress.optOpenFolderDesc': 'Menyorot file yang tersimpan di Windows Explorer atau file manager Linux.',
  'progress.optQuitTitle': 'Keluar NGUN-X saat semua unduhan aktif selesai',
  'progress.optQuitDesc': 'Menutup aplikasi secara otomatis jika tidak ada unduhan lain yang berjalan.',

  // OptionsModal
  'options.tabGeneral': 'Umum & Koneksi',
  'options.tabFileTypes': 'Tipe File',
  'options.tabSaveTo': 'Simpan Ke',
  'options.tabSpeed': 'Batas Kecepatan',
  'options.tabBridge': 'Localhost Bridge',
  'options.languageLabel': 'Bahasa Aplikasi',
  'options.languageHint': 'Langsung diterapkan ke seluruh jendela NGUN-X.',
  'options.defaultDir': 'Folder Unduhan Bawaan',
  'options.defaultConnections': 'Jumlah Koneksi Bawaan',
  'options.connectionsOption': '{count} koneksi',
  'options.maxConcurrent': 'Maks. Bersamaan',
  'options.chunkRetries': 'Ulang Segmen',
  'options.defaultUa': 'User-Agent Bawaan',
  'options.autoOpenProgress': 'Otomatis buka jendela Progres Unduhan saat memulai unduhan baru',
  'options.categorizeSubfolders': 'Pisahkan file unduhan ke subfolder kategori (Compressed, Video, Music, dll.)',
  'options.videoEngineTitle': 'Mesin Ekstraktor Video (YouTube & 1000+ Situs)',
  'options.engineUpdating': 'Memperbarui...',
  'options.engineReady': 'Siap',
  'options.engineAutoSetup': 'Otomatis saat video pertama',
  'options.engineDesc': 'Klik {action} untuk memperbarui deteksi video YouTube & 1000+ situs jika ekstraksi gagal.',
  'options.engineUpdateBtn': 'Perbarui',
  'options.engineInstallBtn': 'Pasang Sekarang',
  'options.fileTypesIntro': 'File otomatis dikelompokkan ke kategori berdasarkan ekstensi (dipisahkan koma):',
  'options.autoExtMatch': 'Pencocokan ekstensi otomatis',
  'options.saveToIntroPrefix': 'Atur folder bawaan khusus untuk tiap kategori. Kosongkan untuk memakai folder otomatis di dalam',
  'options.customFolder': 'Folder Kustom',
  'options.autoDefault': 'Bawaan Otomatis',
  'options.resetDefaultFolder': 'Kembalikan ke folder bawaan otomatis',
  'options.enableGlobalLimiter': 'Aktifkan Pembatas Kecepatan Global',
  'options.enableGlobalLimiterDesc': 'Membatasi total kecepatan untuk semua unduhan aktif secara bersamaan.',
  'options.globalMaxSpeed': 'Kecepatan Maksimum Global (KB/detik)',
  'options.bridgeTitle': 'Localhost Bridge Ekstensi Browser',
  'options.bridgeListening': 'Aktif',
  'options.bridgeDisabled': 'Nonaktif',
  'options.bridgeDesc': 'Memungkinkan ekstensi Chrome dan Firefox mengirim tautan unduhan, stream video, dan cookies langsung ke NGUN-X.',
  'options.bridgeInfo': 'Ekstensi Chrome dan Firefox akan otomatis terhubung ke NGUN-X selama bridge aktif dan port-nya cocok.',
  'options.advanced': 'Lanjutan',
  'options.bridgePort': 'Port (restart untuk mengubah)',
  'options.saveOptions': 'Simpan Pengaturan',
  'options.disableBridgeTitle': 'Nonaktifkan Bridge Ekstensi Browser?',
  'options.disableBridgeB1': 'Ekstensi browser (Chrome & Firefox) tidak akan bisa terhubung ke NGUN-X atau menangkap link unduhan secara otomatis.',
  'options.disableBridgeB2': 'File yang diunduh lewat browser akan kembali ditangani oleh download manager bawaan browser.',
  'options.disableBridgeB3': 'Unduhan manual (dengan menempelkan link langsung di aplikasi NGUN-X) tetap berjalan normal.',
  'options.disableBridgeBtn': 'Nonaktifkan Bridge',
  'options.keepEnabledBtn': 'Tetap Aktifkan',

  // SchedulerModal
  'scheduler.queues': 'Antrian',
  'scheduler.newQueuePlaceholder': 'Antrian baru...',
  'scheduler.createQueueTitle': 'Buat antrian baru',
  'scheduler.queueMeta': '{items} item • {active} aktif',
  'scheduler.stopNow': 'Hentikan',
  'scheduler.startNow': 'Mulai',
  'scheduler.simultaneous': 'Unduhan bersamaan dalam antrian ini',
  'scheduler.enableDaily': 'Aktifkan jadwal harian otomatis',
  'scheduler.startAt': 'Mulai antrian pukul',
  'scheduler.stopAt': 'Hentikan antrian pukul',
  'scheduler.applySchedule': 'Terapkan Jadwal',

  // AboutModal
  'about.subtitle': 'Manajer Unduhan Lintas Platform',
  'about.description': 'adalah manajer unduhan tersegmentasi lintas platform (Windows & Linux) berkecepatan tinggi yang dibangun dengan Go, Wails v2, React, dan SQLite mode WAL.',
  'about.goEngineSub': 'HTTP Multi-Thread',
  'about.sqliteSub': 'Lanjutkan Persisten',
  'about.bridgeSub': 'HTTP + WS :45890',
  'about.updateTitle': 'Pembaruan Aplikasi',
  'about.checkUpdate': 'Cek Pembaruan',
  'about.checking': 'Memeriksa...',
  'about.upToDateTitle': 'Aplikasi sudah paling terbaru!',
  'about.upToDateDesc': 'Kamu sedang menggunakan NGUN-X versi terbaru ({version}).',
  'about.downloadingUpdate': 'Mengunduh NGUN-X v{version}...',
  'about.connecting': 'Menghubungkan...',
  'about.readyTitle': 'Pembaruan v{version} Siap Dipasang!',
  'about.readyDesc': 'Klik Pasang Pembaruan Sekarang untuk langsung memperbarui. NGUN-X akan menutup sementara saat instalasi berjalan.',
  'about.installNow': 'Pasang Pembaruan Sekarang',
  'about.installing': 'Menjalankan installer & menutup NGUN-X untuk memasang pembaruan...',
  'about.errStartDownload': 'Gagal memulai unduhan pembaruan.',
  'about.errCheck': 'Gagal memeriksa pembaruan dari GitHub.',
  'about.errInstall': 'Gagal menjalankan installer pembaruan.',
  'about.errGeneric': 'Terjadi kesalahan saat memproses pembaruan.',
};

const TRANSLATIONS: Record<AppLanguage, Record<TranslationKey, string>> = { en, id };

const STATUS_ID_MAP: Record<string, string> = {
  'Connecting...': 'Menghubungkan...',
  'Resolving YouTube stream...': 'Menyiapkan stream YouTube...',
  'Receiving data...': 'Menerima data...',
  'Paused': 'Dijeda',
  'Queued': 'Dalam antrian',
  'Completed': 'Selesai',
  'Complete': 'Selesai',
  'Finalizing file...': 'Menyelesaikan file...',
  'Refreshing YouTube stream link...': 'Memperbarui tautan YouTube...',
  'Resuming download...': 'Melanjutkan unduhan...',
  'Resuming with refreshed URL...': 'Melanjutkan dengan URL baru...',
  'Waiting...': 'Menunggu...',
};

interface I18nContextValue {
  lang: AppLanguage;
  setLang: (l: AppLanguage) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  tCat: (name: string) => string;
  tStatus: (raw?: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'en',
  setLang: () => {},
  t: (key) => en[key] ?? key,
  tCat: (name) => name,
  tStatus: (raw) => raw || '',
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLang] = useState<AppLanguage>('en');

  useEffect(() => {
    let mounted = true;
    api.settings
      .get()
      .then((s) => {
        if (mounted && s?.language) {
          setLang(normalizeLanguage(s.language));
        }
      })
      .catch(() => {});

    const unsub = api.events.on<AppSettings>('settings:updated', (s) => {
      if (mounted && s?.language) {
        setLang(normalizeLanguage(s.language));
      }
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>): string => {
      let str = TRANSLATIONS[lang]?.[key] ?? en[key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
        }
      }
      return str;
    },
    [lang]
  );

  const tCat = useCallback(
    (name: string): string => {
      const k = `cat.${name}` as TranslationKey;
      if (k in en) {
        return TRANSLATIONS[lang][k] ?? name;
      }
      return name;
    },
    [lang]
  );

  const tStatus = useCallback(
    (raw?: string): string => {
      if (!raw) return '';
      if (lang !== 'id') return raw;
      return STATUS_ID_MAP[raw] ?? raw;
    },
    [lang]
  );

  const value = useMemo(
    () => ({ lang, setLang, t, tCat, tStatus }),
    [lang, t, tCat, tStatus]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n() {
  return useContext(I18nContext);
}
