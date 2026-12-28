#!/usr/bin/env python3
"""Apply an overlay directory onto a copy of the initial workspace."""
import argparse
import shutil
import sys
from pathlib import Path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workspace", required=True)
    ap.add_argument("--overlay", default=str(Path(__file__).resolve().parent / "overlay"))
    args = ap.parse_args()
    overlay = Path(args.overlay)
    target = Path(args.workspace)
    if not overlay.is_dir():
        print("overlay not found: " + str(overlay))
        return 2
    if not target.is_dir():
        print("workspace not found: " + str(target))
        return 2
    count = 0
    for src in sorted(overlay.rglob("*")):
        if src.is_file():
            rel = src.relative_to(overlay)
            dst = target / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            count += 1
    print("APPLIED files=" + str(count))
    return 0


if __name__ == "__main__":
    sys.exit(main())
