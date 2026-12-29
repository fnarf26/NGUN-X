import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
FILES = ["background.js", "content.js", "page_sniffer.js", "popup.html", "popup.css", "popup.js"]

for target_name, manifest_name in [("chrome", "manifest.chrome.json"), ("firefox", "manifest.firefox.json")]:
    dest = ROOT / target_name
    icons_dest = dest / "icons"
    icons_dest.mkdir(parents=True, exist_ok=True)

    for f in FILES:
        shutil.copy2(SRC / f, dest / f)

    shutil.copy2(SRC / manifest_name, dest / "manifest.json")

    for icon in (SRC / "icons").glob("*.png"):
        shutil.copy2(icon, icons_dest / icon.name)

print("Synced extension/src -> extension/chrome and extension/firefox")
