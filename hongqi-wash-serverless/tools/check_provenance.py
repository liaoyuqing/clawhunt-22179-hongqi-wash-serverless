#!/usr/bin/env python3
"""Verify PROVENANCE.md: coverage, SHA-256 hashes and required authorization statements."""
import hashlib
import re
import sys
from pathlib import Path

PKG = Path(__file__).resolve().parent.parent
SCAN_DIRS = ["brief", "incident", "workspace", "solution", "verifier", "tools", "scripts"]
TOP_FILES = ["README.md", "MANIFEST.md"]
EXCLUDE_PARTS = {".lab", ".build", "node_modules", "__pycache__"}
REQUIRED_PHRASES = [
    "AI model training and evaluation",
    "rewrite",
    "redistribution",
    "fictional",
    "no real",
    "third-party",
    "SHA-256",
]


def scanned_files():
    out = set()
    for d in SCAN_DIRS:
        root = PKG / d
        if not root.exists():
            continue
        for p in root.rglob("*"):
            if not p.is_file():
                continue
            if any(part in EXCLUDE_PARTS for part in p.parts):
                continue
            if p.suffix == ".pyc":
                continue
            out.add(p.relative_to(PKG).as_posix())
    for f in TOP_FILES:
        if (PKG / f).is_file():
            out.add(f)
    return out


def main():
    prov_path = PKG / "PROVENANCE.md"
    if not prov_path.is_file():
        print("PROVENANCE_FAIL missing PROVENANCE.md")
        return 1
    text = prov_path.read_text(encoding="utf-8")
    problems = []
    lower = text.lower()
    for phrase in REQUIRED_PHRASES:
        if phrase.lower() not in lower:
            problems.append("missing statement phrase: " + phrase)
    rows = {}
    for line in text.splitlines():
        if not line.startswith("| "):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) != 5:
            continue
        if cells[0] in ("路径", "---") or cells[0].startswith("---"):
            continue
        rel, org, lic, sha, role = cells
        if not rel or "/" not in rel and rel not in TOP_FILES:
            continue
        if not re.fullmatch(r"[0-9a-f]{64}", sha):
            continue
        rows[rel] = sha
    expected = scanned_files()
    for rel in sorted(expected):
        p = PKG / rel
        actual = hashlib.sha256(p.read_bytes()).hexdigest()
        if rel not in rows:
            problems.append("not listed: " + rel)
        elif rows[rel] != actual:
            problems.append("hash mismatch: " + rel)
    for rel in sorted(set(rows) - expected):
        problems.append("listed but absent: " + rel)
    if problems:
        for item in problems[:40]:
            print("PROBLEM " + item)
        print("PROVENANCE_FAIL problems=" + str(len(problems)))
        return 1
    print("PROVENANCE_OK files=" + str(len(rows)) + " statements=" + str(len(REQUIRED_PHRASES)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
