#!/usr/bin/env python3
"""Package completeness and hygiene check. Prints PACKAGE_OK on success."""
import json
import re
import sys
from pathlib import Path

PKG = Path(__file__).resolve().parent.parent
REQUIRED = [
    "README.md", "MANIFEST.md", "PROVENANCE.md",
    "brief/task.md", "brief/feedback-r1.md", "brief/feedback-r2.md", "brief/feedback-r3.md",
    "incident/receipt.json", "incident/host-index.json", "incident/app.log", "incident/rollback.log", "incident/timeline.md",
    "workspace/README.md", "workspace/package.json",
    "workspace/release-lab/lab.mjs", "workspace/release-lab/README.md",
    "workspace/wash-core/types.ts", "workspace/wash-core/config.ts", "workspace/wash-core/ledger.ts",
    "workspace/wash-core/pricing.ts", "workspace/wash-core/cycle-key.ts", "workspace/wash-core/settle.ts",
    "workspace/wash-fn/host.json", "workspace/wash-fn/dist/package-meta.json",
    "workspace/infra/settings/prod.json", "workspace/infra/seed/prev-settings.json",
    "workspace/scripts/seed.mjs", "workspace/scripts/host.mjs", "workspace/scripts/deploy.mjs", "workspace/scripts/rollback.mjs",
    "workspace/data/seed.json", "tools/gen_wash.py",
    "solution/apply.py", "solution/README.md",
    "solution/overlay/wash-core/config.ts", "solution/overlay/wash-core/ledger.ts", "solution/overlay/wash-core/settle.ts",
    "solution/overlay/wash-fn/functions/ready/index.ts", "solution/overlay/wash-fn/host.json",
    "solution/overlay/infra/settings/prod.json", "solution/overlay/scripts/deploy.mjs", "solution/overlay/scripts/rollback.mjs",
    "verifier/run.py", "verifier/run.sh", "verifier/oracle.py", "verifier/REVIEW.md", "verifier/lib/driver.mjs",
    "verifier/lib/pristine-release-lab/lab.mjs", "verifier/fixtures/seed.json", "verifier/fixtures/prev-settings.json",
    "tools/gen_wash.py", "tools/cold_start.py", "tools/check_package.py", "tools/check_provenance.py",
    "tools/check_mutants.py", "tools/capture_incident.mjs", "tools/make_provenance.py",
    "scripts/verify.sh", "scripts/cold-start.sh",
    "verification/report.json", "verification/mutants.json",
]
FUNCTIONS = ["balance", "cyclesStart", "health", "nightlySettle", "onCycleFinished", "ready"]
MUTANTS = ["m1_stale_package", "m2_settings_key_mismatch", "m3_timeout_too_short", "m4_duplicate_charge",
           "m5_lost_update", "m6_settle_rerun_duplicate", "m7_settle_utc", "m8_rollback_no_settings"]
TASK_MARKERS = ["Serverless", "DRY_FREE_MINUTES", "NIGHT_DISCOUNT_PCT", "WEBSITE_TIME_ZONE", "cycleDeduct",
                "settlements", "checkpoints", "functionTimeout", "onCycleFinished", "nightlySettle",
                "cycles/start", "/api/ready", "M060", "13166", "release-lab"]


def main():
    problems = []
    for rel in REQUIRED:
        p = PKG / rel
        if not p.is_file():
            problems.append("missing: " + rel)
        elif p.stat().st_size == 0:
            problems.append("empty: " + rel)
    for name in FUNCTIONS:
        for suffix in ("function.json", "index.ts"):
            rel = "workspace/wash-fn/functions/" + name + "/" + suffix
            if not (PKG / rel).is_file():
                problems.append("missing: " + rel)
    for name in MUTANTS:
        if not (PKG / "verification" / "mutants" / name).is_dir():
            problems.append("missing mutant overlay: " + name)
    for side in ("workspace/infra/seed/prev-release", "verifier/fixtures/prev-release"):
        for rel in (side + "/wash-fn/host.json", side + "/wash-fn/functions/cyclesStart/index.ts", side + "/wash-core/config.ts"):
            if not (PKG / rel).is_file():
                problems.append("missing prev fixture: " + rel)

    task_path = PKG / "brief" / "task.md"
    if task_path.is_file():
        text = task_path.read_text(encoding="utf-8")
        for marker in TASK_MARKERS:
            if marker not in text:
                problems.append("task.md missing marker: " + marker)
    seed_path = PKG / "workspace" / "data" / "seed.json"
    if seed_path.is_file():
        seed = json.loads(seed_path.read_text(encoding="utf-8"))
        tables = seed.get("tables", {})
        counts = {k: len(v) for k, v in tables.items()}
        if counts.get("stores") != 4 or counts.get("machines") != 12 or counts.get("members") != 60 or counts.get("cycles") != 400:
            problems.append("seed counts unexpected: " + json.dumps(counts))
        if seed.get("seed") != 13166:
            problems.append("seed number is not 13166")

    report_path = PKG / "verification" / "report.json"
    if report_path.is_file():
        report = json.loads(report_path.read_text(encoding="utf-8"))
        if report.get("passed") is not True:
            problems.append("verification/report.json passed is not true")
    mut_path = PKG / "verification" / "mutants.json"
    if mut_path.is_file():
        mut = json.loads(mut_path.read_text(encoding="utf-8"))
        if mut.get("allOk") is not True or mut.get("killed") != 8:
            problems.append("verification/mutants.json is not allOk 8/8")

    # Secret scan with patterns assembled from fragments so this file does not self-match.
    patterns = ["cph" + "_", "Authorization" + ": Bearer", "ghp" + "_", "BEGIN " + "PRIVATE KEY", "gho" + "_"]
    skip_parts = {".lab", ".build", "node_modules", "__pycache__"}
    scanned = 0
    for p in PKG.rglob("*"):
        if not p.is_file():
            continue
        if any(part in skip_parts for part in p.parts):
            continue
        try:
            text = p.read_text(encoding="utf-8")
        except Exception:
            continue
        scanned += 1
        for pat in patterns:
            if pat in text:
                problems.append("secret pattern in " + p.relative_to(PKG).as_posix())

    if problems:
        for item in problems:
            print("PROBLEM " + item)
        print("PACKAGE_FAIL problems=" + str(len(problems)))
        return 1
    print("PACKAGE_OK files=" + str(len(REQUIRED)) + " functions=" + str(len(FUNCTIONS))
          + " mutants=" + str(len(MUTANTS)) + " scanned=" + str(scanned))
    return 0


if __name__ == "__main__":
    sys.exit(main())
