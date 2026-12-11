"""Render the README figures: docs/readme/src/<name>.html -> docs/readme/<name>.webp.

Each page sets its CSS size on <body style="--w: 1600px; --h: 900px">. Chrome or Edge takes a screenshot at twice
that size, and Pillow saves it as WebP (the painting's grain makes PNGs several MB). Fonts come from Google Fonts, so
the machine needs to be online.

    python docs/readme/render.py            # every figure
    python docs/readme/render.py hero flow  # some
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
SRC = HERE / "src"
CANDIDATES = [
    os.environ.get("CHROME"),
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    shutil.which("google-chrome"),
    shutil.which("chromium"),
]


def main() -> None:
    chrome = next((c for c in CANDIDATES if c and Path(c).exists()), None)
    if not chrome:
        sys.exit("No Chrome or Edge found; set CHROME to its path.")
    names = sys.argv[1:] or sorted(p.stem for p in SRC.glob("*.html"))
    for name in names:
        page = SRC / f"{name}.html"
        m = re.search(r"--w:\s*(\d+)px;\s*--h:\s*(\d+)px", page.read_text(encoding="utf-8"))
        if not m:
            sys.exit(f"{page.name}: set --w and --h on <body>")
        w, h = m.groups()
        with tempfile.TemporaryDirectory() as tmp:
            shot = Path(tmp) / "shot.png"
            subprocess.run(
                [chrome, "--headless=new", "--hide-scrollbars", "--force-device-scale-factor=2",
                 "--allow-file-access-from-files", f"--window-size={w},{h}", "--virtual-time-budget=8000",
                 f"--screenshot={shot}", page.as_uri()],
                check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            out = HERE / f"{name}.webp"
            Image.open(shot).convert("RGB").save(out, "WEBP", quality=86, method=6)
        print(f"{out.name}  {w}x{h} @2x  {out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
