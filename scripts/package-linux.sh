#!/usr/bin/env bash
set -euo pipefail

VERSION="${1:-1.3.0}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_PATH="$ROOT/build/bin/ngun-x"
YTDLP_PATH="$ROOT/build/bin/yt-dlp"
RELEASE_DIR="$ROOT/build/release"
STAGE_NAME="NGUN-X-v${VERSION}-linux-amd64"
STAGE_DIR="$RELEASE_DIR/$STAGE_NAME"
TAR_PATH="$RELEASE_DIR/${STAGE_NAME}.tar.gz"
DEB_PATH="$RELEASE_DIR/${STAGE_NAME}.deb"
RPM_PATH="$RELEASE_DIR/${STAGE_NAME}.rpm"

if [[ ! -f "$BIN_PATH" ]]; then
  echo "ngun-x binary not found at $BIN_PATH. Run 'wails build -tags webkit2_41' first." >&2
  exit 1
fi

rm -rf "$STAGE_DIR" "$TAR_PATH" "$DEB_PATH" "$RPM_PATH"
mkdir -p "$STAGE_DIR/extension"

cp "$BIN_PATH" "$STAGE_DIR/ngun-x"
chmod +x "$STAGE_DIR/ngun-x"
if [[ -f "$YTDLP_PATH" ]]; then
  cp "$YTDLP_PATH" "$STAGE_DIR/yt-dlp"
  chmod +x "$STAGE_DIR/yt-dlp"
fi
cp "$ROOT/build/appicon.png" "$STAGE_DIR/ngun-x.png"

cp -r "$ROOT/extension/chrome" "$STAGE_DIR/extension/"
cp -r "$ROOT/extension/firefox" "$STAGE_DIR/extension/"
cp "$ROOT/extension/README.md" "$STAGE_DIR/extension/"

cat > "$STAGE_DIR/install.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="${HOME}/.local/bin"
APP_DIR="${HOME}/.local/share/applications"
ICON_DIR="${HOME}/.local/share/icons/hicolor/512x512/apps"

mkdir -p "$BIN_DIR" "$APP_DIR" "$ICON_DIR"

install -m 755 "$HERE/ngun-x" "$BIN_DIR/ngun-x"
if [[ -f "$HERE/yt-dlp" ]]; then
  mkdir -p "${HOME}/.config/NGUN-X/bin"
  install -m 755 "$HERE/yt-dlp" "${HOME}/.config/NGUN-X/bin/yt-dlp"
fi
install -m 644 "$HERE/ngun-x.png" "$ICON_DIR/ngun-x.png"

cat > "$APP_DIR/ngun-x.desktop" <<DESKTOP
[Desktop Entry]
Name=NGUN-X Download Manager
Comment=High-Speed Multi-Threaded Download Manager
Exec=${BIN_DIR}/ngun-x
Icon=ngun-x
Terminal=false
Type=Application
Categories=Network;FileTransfer;
StartupWMClass=ngun-x
DESKTOP

chmod +x "$APP_DIR/ngun-x.desktop"
"$BIN_DIR/ngun-x" --register-native-host || true
update-desktop-database "$APP_DIR" 2>/dev/null || true

echo "NGUN-X installed to ${BIN_DIR}/ngun-x"
echo "Native Messaging host registered for Chrome, Edge, Brave, and Firefox."
EOF
chmod +x "$STAGE_DIR/install.sh"

cat > "$STAGE_DIR/uninstall.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

rm -f "${HOME}/.local/bin/ngun-x"
rm -f "${HOME}/.local/share/applications/ngun-x.desktop"
rm -f "${HOME}/.local/share/icons/hicolor/512x512/apps/ngun-x.png"
update-desktop-database "${HOME}/.local/share/applications" 2>/dev/null || true

echo "NGUN-X removed."
EOF
chmod +x "$STAGE_DIR/uninstall.sh"

cat > "$STAGE_DIR/README.txt" <<EOF
NGUN-X v${VERSION} — Linux (amd64) Bundle
======================================

1. Quick Install (Recommended):
   ./install.sh

2. Direct Portable Run:
   ./ngun-x

3. System Runtime Dependencies (Ubuntu / Debian):
   sudo apt install libgtk-3-0 libwebkit2gtk-4.1-0

4. Browser Extensions:
   - Chrome / Edge / Brave: chrome://extensions -> Developer mode -> Load unpacked -> extension/chrome
   - Mozilla Firefox: about:debugging#/runtime/this-firefox -> Load Temporary Add-on -> extension/firefox/manifest.json
EOF

# 1. Portable tar.gz bundle
tar -C "$RELEASE_DIR" -czf "$TAR_PATH" "$STAGE_NAME"
echo "Created: $TAR_PATH ($(du -h "$TAR_PATH" | cut -f1))"

# 2. Debian / Ubuntu / Mint (.deb) & Fedora / RHEL (.rpm) via nfpm (when installed)
if command -v nfpm >/dev/null 2>&1; then
  DESKTOP_FILE="$RELEASE_DIR/ngun-x.desktop"
  cat > "$DESKTOP_FILE" <<'EOF'
[Desktop Entry]
Name=NGUN-X Download Manager
Comment=High-Speed Multi-Threaded Download Manager
Exec=/usr/bin/ngun-x
Icon=ngun-x
Terminal=false
Type=Application
Categories=Network;FileTransfer;
StartupWMClass=ngun-x
EOF

  YTDLP_NFPM_ENTRY=""
  if [[ -f "$YTDLP_PATH" ]]; then
    YTDLP_NFPM_ENTRY="  - src: \"${YTDLP_PATH}\"
    dst: \"/usr/share/ngun-x/bin/yt-dlp\"
    file_info:
      mode: 0755"
  fi

  NFPM_DEB_CFG="$RELEASE_DIR/nfpm-deb.yaml"
  cat > "$NFPM_DEB_CFG" <<EOF
name: "ngun-x"
arch: "amd64"
platform: "linux"
version: "${VERSION}"
maintainer: "NGUN-X Team <dev@ngunx.local>"
description: "High-Speed Cross-Platform Multi-Threaded Download Manager"
homepage: "https://github.com/fnarf26/NGUN-X"
depends:
  - libgtk-3-0
  - libwebkit2gtk-4.1-0
recommends:
  - ffmpeg
contents:
  - src: "${BIN_PATH}"
    dst: "/usr/bin/ngun-x"
    file_info:
      mode: 0755
${YTDLP_NFPM_ENTRY}
  - src: "${ROOT}/build/appicon.png"
    dst: "/usr/share/icons/hicolor/512x512/apps/ngun-x.png"
    file_info:
      mode: 0644
  - src: "${DESKTOP_FILE}"
    dst: "/usr/share/applications/ngun-x.desktop"
    file_info:
      mode: 0644
  - src: "${ROOT}/extension/chrome"
    dst: "/usr/share/ngun-x/extension/chrome"
  - src: "${ROOT}/extension/firefox"
    dst: "/usr/share/ngun-x/extension/firefox"
  - src: "${ROOT}/extension/README.md"
    dst: "/usr/share/ngun-x/extension/README.md"
EOF

  NFPM_RPM_CFG="$RELEASE_DIR/nfpm-rpm.yaml"
  cat > "$NFPM_RPM_CFG" <<EOF
name: "ngun-x"
arch: "amd64"
platform: "linux"
version: "${VERSION}"
maintainer: "NGUN-X Team <dev@ngunx.local>"
description: "High-Speed Cross-Platform Multi-Threaded Download Manager"
homepage: "https://github.com/fnarf26/NGUN-X"
depends:
  - gtk3
  - webkit2gtk4.1
recommends:
  - ffmpeg
contents:
  - src: "${BIN_PATH}"
    dst: "/usr/bin/ngun-x"
    file_info:
      mode: 0755
${YTDLP_NFPM_ENTRY}
  - src: "${ROOT}/build/appicon.png"
    dst: "/usr/share/icons/hicolor/512x512/apps/ngun-x.png"
    file_info:
      mode: 0644
  - src: "${DESKTOP_FILE}"
    dst: "/usr/share/applications/ngun-x.desktop"
    file_info:
      mode: 0644
  - src: "${ROOT}/extension/chrome"
    dst: "/usr/share/ngun-x/extension/chrome"
  - src: "${ROOT}/extension/firefox"
    dst: "/usr/share/ngun-x/extension/firefox"
  - src: "${ROOT}/extension/README.md"
    dst: "/usr/share/ngun-x/extension/README.md"
EOF

  nfpm package -p deb -f "$NFPM_DEB_CFG" -t "$DEB_PATH"
  nfpm package -p rpm -f "$NFPM_RPM_CFG" -t "$RPM_PATH"
  rm -f "$DESKTOP_FILE" "$NFPM_DEB_CFG" "$NFPM_RPM_CFG"
  echo "Created: $DEB_PATH ($(du -h "$DEB_PATH" | cut -f1))"
  echo "Created: $RPM_PATH ($(du -h "$RPM_PATH" | cut -f1))"
fi

rm -rf "$STAGE_DIR"
