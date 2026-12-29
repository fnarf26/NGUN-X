<div align="center">
  <img src="docs/logo-readme.png" alt="NGUN-X Logo" width="150" />
  <h1>NGUN-X</h1>
  <p>
    <strong>Cross-Platform High-Speed Segmented Download Manager</strong><br />
    Built with Go, Wails v2, React + TypeScript, Tailwind CSS, and SQLite (WAL Mode)
  </p>

  <p>
    <img src="https://img.shields.io/badge/Go-1.24%2B-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go" />
    <img src="https://img.shields.io/badge/Wails-v2-DF0000?style=flat-square" alt="Wails v2" />
    <img src="https://img.shields.io/badge/React-18%20%2B%20TypeScript-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React + TypeScript" />
    <img src="https://img.shields.io/badge/SQLite-WAL%20Mode-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite WAL" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20Linux-094154?style=flat-square" alt="Windows & Linux" />
  </p>
</div>

---

## Overview

**NGUN-X** (*Ngunduh Cross*) is a native desktop download manager for **Windows** and **Linux** engineered for high-speed multi-threaded downloads, persistent pause/resume, real-time speed limiting, and browser extension readiness—combining familiar productivity-first layout ergonomics with a clean, modern visual design.

---

## Screenshots

<div align="center">
  <img src="docs/screenshots/main-window.png" alt="NGUN-X Main Window" width="100%" />
  <p><em>Main Window — Categories Tree, Vector Icon Toolbar, and Live Bridge Status</em></p>
</div>

| Add URL & Video Quality Detection | Live Multi-Thread Download Progress |
| :---: | :---: |
| <img src="docs/screenshots/add-url-video.png" alt="Add URL Video Detection" width="430" /> | <img src="docs/screenshots/download-progress.png" alt="Download Progress Segment Visualizer" width="430" /> |

| Options — General & Video Engine | Options — File Types |
| :---: | :---: |
| <img src="docs/screenshots/options-general.png" alt="Options General" width="430" /> | <img src="docs/screenshots/options-filetypes.png" alt="Options File Types" width="430" /> |

<div align="center">
  <img src="docs/screenshots/scheduler.png" alt="Scheduler and Queue Manager" width="480" />
  <p><em>Scheduler &amp; Queue Manager</em></p>
</div>

---

## Key Features

- **Multi-Threaded Segmented Download Engine (Go):**
  - Inspects remote files via `HEAD` with automatic `GET Range: bytes=0-0` fallback.
  - Splits files into parallel HTTP Range connections (default **8**, configurable up to **32**).
  - Streams directly to disk via `os.File.WriteAt` onto pre-allocated `.ngunx` files—minimal RAM footprint and zero slow post-merge copy step.
- **Persistent Pause & Resume (SQLite WAL):**
  - Uses pure-Go `modernc.org/sqlite` with `PRAGMA journal_mode=WAL` for fast concurrent writes without CGO cross-compile friction.
  - Saves per-chunk byte offsets so downloads resume accurately across pauses or app restarts.
- **Real-Time Token-Bucket Speed Limiter:**
  - Powered by `golang.org/x/time/rate` with live global and per-download bandwidth caps.
- **Live Segment Visualization & Progress Modal:**
  - Real-time updates every ~300ms for transfer rate, ETA, per-chunk progress bars (*Start positions and download progress by connections*), and connection telemetry (`N.`, `Downloaded`, `Info`).
  - Dedicated tabs: **Download status**, **Speed Limiter**, and **Options on completion** (notify, open file, open folder, quit app).
- **Queue & Daily Scheduler:**
  - Organize downloads into queues (`Main Download Queue`, `Synchronization Queue`, or custom queues) with configurable concurrency and scheduled start/stop windows.
- **Automatic File Categorization:**
  - Sorts downloads automatically into `Compressed`, `Documents`, `Music`, `Programs`, `Video`, and `General` based on file extension.
- **Localhost Browser Extension Bridge (`127.0.0.1:45890`):**
  - Built-in HTTP + WebSocket API ready to receive URLs, cookies, `Referer`, and `User-Agent` headers from Chrome/Firefox extensions.

---

## Official Color Palette

| Role | Hex | Preview |
| :--- | :--- | :--- |
| Deep Ocean Navy (Primary Dark / Header / Sidebar Active) | `#094154` | ![#094154](https://img.shields.io/badge/-%23094154-094154?style=flat-square) |
| Vibrant Teal (Primary Accent / Progress Bar / CTA) | `#2BA1B9` | ![#2BA1B9](https://img.shields.io/badge/-%232BA1B9-2BA1B9?style=flat-square) |
| Muted Teal (Secondary Accent / Hover / Sub-progress) | `#4D909D` | ![#4D909D](https://img.shields.io/badge/-%234D909D-4D909D?style=flat-square) |
| Soft Steel Blue (Surface / Table Header / Borders) | `#C1CCDF` | ![#C1CCDF](https://img.shields.io/badge/-%23C1CCDF-C1CCDF?style=flat-square) |
| Warm Sand (Warning / Badges / Secondary Highlight) | `#C5B095` | ![#C5B095](https://img.shields.io/badge/-%23C5B095-C5B095?style=flat-square) |

---

## Project Architecture

Structured with clean modular separation inspired by Laravel, adapted idiomatically for Go + Wails v2:

```text
NGUN-X/
├── app/
│   ├── controllers/        # Wails-bound & API handlers (Download, Category, Settings, Queue)
│   ├── models/             # Data structs (Download.go, Chunk.go, Category.go, Setting.go, Queue.go)
│   ├── repositories/       # SQLite queries & batched WAL transactions
│   └── services/           # DownloadEngineService, ChunkWorkerService, SpeedLimiterService, FileAssemblerService, QueueSchedulerService
├── bootstrap/              # App DI container, DB init, bridge & Wails lifecycle
├── config/                 # Default app, database, and downloader configuration
├── database/
│   ├── migrations/         # Embedded SQL migrations (001..006)
│   └── sqlite.go           # SQLite WAL setup & auto-migrator
├── docs/                   # Documentation & README assets
├── extension/              # Browser Extension (Chrome MV3 & Firefox MV3 + shared src/)
├── routes/                 # Localhost HTTP/WebSocket bridge router (127.0.0.1:45890)
├── utils/                  # Byte/ETA formatters, filename sanitizer, category detector, OS opener
├── frontend/               # React + TypeScript + Tailwind CSS (Wails UI)
├── main.go                 # Wails v2 entry point
├── go.mod
└── wails.json
```

---

## Getting Started

### Prerequisites
- **Go** `1.24+`
- **Node.js** `20+`
- **Wails CLI v2**:
  ```bash
  go install github.com/wailsapp/wails/v2/cmd/wails@latest
  ```
- **Linux only:** `libgtk-3-dev` and `libwebkit2gtk-4.0-dev` (or `libwebkit2gtk-4.1-dev` with `-tags webkit2_41`)

### Run in Development Mode
```bash
wails dev
```

### Build Production Binary
```bash
wails build
```
The compiled executable will be placed in `build/bin/`.

### Run Automated Tests
```bash
go test -v ./...
```

---

## Localhost Browser Bridge API (`http://127.0.0.1:45890`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Check bridge status and version |
| `POST` | `/api/v1/probe` | Inspect remote URL metadata (`url`, `cookies`, `userAgent`, `referer`) |
| `GET` | `/api/v1/downloads` | List all downloads |
| `POST` | `/api/v1/downloads` | Add & optionally start a download from browser extension |
| `GET` | `/api/v1/downloads/{id}` | Get live progress & per-chunk snapshot |
| `POST` | `/api/v1/downloads/{id}/pause` | Pause download |
| `POST` | `/api/v1/downloads/{id}/resume` | Resume download |
| `WS` | `/ws` | Real-time JSON event stream (`download:progress`, `download:updated`, `download:completed`) |
