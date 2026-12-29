import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "extension"
OUT = ROOT / "build" / "release"
VERSION = "1.1.0"
OUT.mkdir(parents=True, exist_ok=True)

targets = [
    ("chrome", OUT / f"NGUN-X-Extension-Chrome-v{VERSION}.zip"),
    ("firefox", OUT / f"NGUN-X-Extension-Firefox-v{VERSION}.zip"),
]

for folder, out_path in targets:
    src = EXT / folder
    if out_path.exists():
        out_path.unlink()
    # manifest.json must sit at the archive root so browsers can load it directly
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in sorted(src.rglob("*")):
            if f.is_file():
                zf.write(f, f.relative_to(src).as_posix())
    print(f"Created {out_path.name} ({out_path.stat().st_size / 1024:.1f} KB)")
