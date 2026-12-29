# NGUN-X Browser Extension (Chrome & Firefox)

Integrates **Google Chrome / Edge / Brave** and **Mozilla Firefox** with **NGUN-X Desktop** over the local bridge (`http://127.0.0.1:45890`).

## Features
- **Automatic Video & Music Detection:** Sniffs direct media streams (`MP4`, `WebM`, `MKV`, `MP3`, `M4A`, `AAC`, `FLAC`, `OGG`) and detects `<video>` / `<audio>` players as well as YouTube/Vimeo/TikTok pages.
- **Minimalist NGUN-X Floating Overlay:** Shows a sleek IDM-style floating bar (*Download this video* / *Download this audio*) in the official NGUN-X palette (`#094154`, `#2BA1B9`, `#4D909D`, `#C1CCDF`, `#C5B095`) with a quality/format dropdown.
- **Session Handoff:** Automatically passes page `Cookies`, `User-Agent`, and `Referer` headers directly to NGUN-X Desktop.

## Folder Structure
- `src/` — Canonical shared source (`background.js`, `content.js`, `popup.*`, `icons/`, and browser manifests)
- `chrome/` — Ready-to-load Manifest V3 package for Chrome / Edge / Brave
- `firefox/` — Ready-to-load Manifest V3 package for Firefox
- `sync.py` — Syncs changes from `src/` into both `chrome/` and `firefox/`

## Installation

### Chrome / Microsoft Edge / Brave
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select:
   `extension/chrome`

### Mozilla Firefox
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...**.
3. Select `extension/firefox/manifest.json`.
