#!/usr/bin/env python3
"""Cold-start reproducibility check for the problem sandbox.

Runs seed + initial deploy twice in two throwaway copies of the initial workspace
with fresh sandbox homes, then compares a deterministic digest of the resulting
release/tables/queues summary. Prints REPRODUCIBLE when both digests match.
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PKG = Path(__file__).resolve().parent.parent
WS = PKG / "workspace"
IGNORE = shutil.ignore_patterns(".lab", ".build", "__pycache__", "node_modules")


def run_once(tag):
    tmp = Path(tempfile.mkdtemp(prefix="wash-cold-" + tag + "-"))
    try:
        work = tmp / "work"
        shutil.copytree(WS, work, ignore=IGNORE)
        env = os.environ.copy()
        env["WASH_LAB_HOME"] = str(work / ".lab")
        node = shutil.which("node") or "node"
        seed = subprocess.run([node, "scripts/seed.mjs"], cwd=str(work), env=env, capture_output=True, text=True, timeout=180)
        deploy = subprocess.run([node, "scripts/deploy.mjs"], cwd=str(work), env=env, capture_output=True, text=True, timeout=180)
        state_path = work / ".lab" / "state.json"
        state = json.loads(state_path.read_text(encoding="utf-8"))
        releases = state.get("releases", [])
        active = next((r for r in releases if r.get("releaseId") == state.get("activeReleaseId")), {})
        prev = next((r for r in releases if r.get("releaseId") == "rel-20261217-01"), {})
        rel_dir = work / ".lab" / "releases" / str(state.get("activeReleaseId"))
        receipt = json.loads((rel_dir / "receipt.json").read_text(encoding="utf-8")) if (rel_dir / "receipt.json").exists() else {}
        manifest = json.loads((rel_dir / "package" / "manifest.json").read_text(encoding="utf-8")) if (rel_dir / "package" / "manifest.json").exists() else {}
        summary = {
            "seedExit": seed.returncode,
            "deployExit": deploy.returncode,
            "seedLine": seed.stdout.strip(),
            "deployLine": deploy.stdout.strip(),
            "activeReleaseId": state.get("activeReleaseId"),
            "activeFunctions": active.get("functions"),
            "packageSha": active.get("packageSha"),
            "declaredPackageSha": active.get("declaredPackageSha"),
            "prevPackageSha": prev.get("packageSha"),
            "settingsSha": state.get("settingsSha"),
            "activeSettings": state.get("activeSettings"),
            "manifestPackageSha": manifest.get("packageSha"),
            "manifestFileCount": manifest.get("fileCount"),
            "receiptFunctions": receipt.get("functions"),
            "receiptIndexed": receipt.get("indexedFunctionCount"),
            "tables": {name: len(rows) for name, rows in sorted((state.get("tables") or {}).items())},
            "queues": {name: len(rows) for name, rows in sorted((state.get("queues") or {}).items())},
            "releaseCount": len(releases),
        }
        digest = hashlib.sha256(json.dumps(summary, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()
        return summary, digest
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    s1, d1 = run_once("a")
    s2, d2 = run_once("b")
    for label, s, d in (("run1", s1, d1), ("run2", s2, d2)):
        print(label + " seedExit=" + str(s["seedExit"]) + " deployExit=" + str(s["deployExit"])
              + " release=" + str(s["activeReleaseId"]) + " functions=" + json.dumps(s["activeFunctions"])
              + " tables=" + json.dumps(s["tables"], sort_keys=True) + " digest=" + d)
    incident = (s1["deployExit"] == 0 and s1["activeFunctions"] == [] and s1["declaredPackageSha"] == s1["prevPackageSha"])
    print("INCIDENT_REPRODUCED" if incident else "INCIDENT_SIGNATURE_CHANGED")
    same = d1 == d2 and s1 == s2
    print("REPRODUCIBLE" if same else "NOT_REPRODUCIBLE")
    return 0 if same else 1


if __name__ == "__main__":
    sys.exit(main())
