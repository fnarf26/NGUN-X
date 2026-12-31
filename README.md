<div align="center">
  <img src="docs/logo-readme.png" alt="NGUN-X Logo" width="132" />
  <h1>NGUN-X</h1>
  <p>
    <strong>Fast, Modern, Cross-Platform Download Manager</strong><br />
    Windows &amp; Linux • Built with Go, Wails v2, React, and SQLite
  </p>

  <p>
    <a href="https://github.com/fnarf26/NGUN-X/releases/latest">
      <img src="https://img.shields.io/github/v/release/fnarf26/NGUN-X?style=flat-square&color=2BA1B9" alt="Latest Release" />
    </a>
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20Linux-094154?style=flat-square" alt="Windows & Linux" />
    <img src="https://img.shields.io/badge/Go-Wails%20v2-4D909D?style=flat-square" alt="Go & Wails v2" />
    <img src="https://img.shields.io/badge/SQLite-WAL%20Mode-C5B095?style=flat-square&labelColor=094154" alt="SQLite WAL" />
  </p>
</div>

---

## About

**NGUN-X** (*Ngunduh Cross*) is a lightweight, high-speed desktop download manager for **Windows** and **Linux**. It combines multi-threaded segmented downloading, persistent pause/resume, automatic browser download capture, and built-in video stream detection inside a clean, modern interface.

---

## Screenshots

<div align="center">
  <img src="docs/screenshots/main-window.png" alt="NGUN-X Main Window" width="100%" />
  <p><em>Main Window — Categories Tree, Modern Vector Toolbar &amp; Download Queue</em></p>
</div>

<div align="center">
  <img src="docs/screenshots/youtube-popup.png" alt="NGUN-X Floating Video Catcher Popup on YouTube" width="100%" />
  <p><em>Floating Media Catcher Popup — Instant Video Resolution Detection on YouTube</em></p>
</div>

---

## Features

- **Multi-Threaded Segmented Downloads** — Splits files across parallel HTTP Range connections (up to 32) with direct streaming writes (`WriteAt`) and low RAM usage.
- **Persistent Pause & Resume** — Byte-level chunk progress saved in SQLite (WAL mode) so downloads resume accurately across pauses or restarts.
- **Automatic Browser Capture** — Intercepts direct browser downloads (Google Drive, ZIP, MKV, EXE, etc.) with a compact **Download File Info** confirmation dialog.
- **Video & HLS Stream Detection** — Floating draggable media bar detects YouTube, HLS (`.m3u8`), and 1,000+ video sites with bundled `yt-dlp` auto-setup and video/audio muxing.
- **Smart Category Folders** — Auto-sorts files into `Compressed`, `Documents`, `Music`, `Programs`, and `Video`, with customizable default folders in **Options → Save To**.
- **Queues, Scheduler & Speed Limiter** — Manage concurrent queues, daily schedules, and real-time global or per-download bandwidth limits.
- **Built-in Auto-Updater** — Check, download, and install new NGUN-X releases directly from **Help → About NGUN-X**.
- **Cross-Platform** — Native installers & packages for **Windows** (`.exe` / `.zip`) and **Linux** (`.tar.gz` / `.deb` / `.rpm`).

---

## Browser Extension Installation

Download the extension archive from the [Latest Release](https://github.com/fnarf26/NGUN-X/releases/latest) (or use the `extension/` folder inside the installed app) and extract it first.

### Chrome / Edge / Brave
1. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the extracted **`chrome`** folder (`NGUN-X-Extension-Chrome` / `extension/chrome`).

### Mozilla Firefox
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select `manifest.json` inside the extracted **`firefox`** folder (`NGUN-X-Extension-Firefox` / `extension/firefox`).
3. Ensure site permissions are allowed in `about:addons` → **NGUN-X** → **Permissions**.

> **Tip:** Once installed, the extension automatically launches NGUN-X in the background whenever a download or video link is triggered.

---

## Download

Get the latest installers and packages for **Windows** and **Linux** from the [Releases page](https://github.com/fnarf26/NGUN-X/releases/latest).
