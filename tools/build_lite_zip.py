#!/usr/bin/env python3
"""Packages Value Study Lite (lite/) as a self-contained zip for hosting
anywhere static files are served, such as an Eden "Bring my own code" page.

In the repository, lite/index.html loads the shared modules from ../js/ so
the full app and Lite use the same value math. The zip flattens that into
one folder: index.html at the top, the shared modules in js/.

Run: python3 tools/build_lite_zip.py [output.zip]
Default output: dist/value-study-lite.zip
"""
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LITE = ROOT / "lite"
SHARED = ["js/color.js", "js/process.js"]


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "dist" / "value-study-lite.zip"
    out.parent.mkdir(parents=True, exist_ok=True)

    html = (LITE / "index.html").read_text(encoding="utf-8")
    html, n = re.subn(r'src="\.\./js/', 'src="js/', html)
    if n != len(SHARED):
        sys.exit(f"Expected {len(SHARED)} ../js/ scripts in lite/index.html, found {n}")
    if re.search(r'(src|href)="/(?!/)', html):
        sys.exit("lite/index.html has a link starting with '/'. Use relative links.")

    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("index.html", html)
        for name in ("lite.css", "lite.js"):
            z.write(LITE / name, name)
        for rel in SHARED:
            z.write(ROOT / rel, rel)

    with zipfile.ZipFile(out) as z:
        for info in z.infolist():
            print(f"  {info.filename:16} {info.file_size:>7,} bytes")
    print(f"Wrote {out.relative_to(ROOT) if out.is_relative_to(ROOT) else out} ({out.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
