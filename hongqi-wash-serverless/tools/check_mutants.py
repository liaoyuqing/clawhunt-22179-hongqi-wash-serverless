#!/usr/bin/env python3
"""Mutation harness: reference and alt_b must pass, each of the 8 mutants must fail."""
import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PKG = HERE.parent
MUTANTS = [
    ("m1_stale_package", "stale dist package produces zero indexed functions"),
    ("m2_settings_key_mismatch", "app settings use wrong key names"),
    ("m3_timeout_too_short", "host.json functionTimeout too short for nightly settle"),
    ("m4_duplicate_charge", "duplicate delivery charges the same cycle twice"),
    ("m5_lost_update", "concurrent balance updates lose a deduction (no ETag)"),
    ("m6_settle_rerun_duplicate", "settle rerun adds totals again"),
    ("m7_settle_utc", "nightly settle target date uses UTC instead of store timezone"),
    ("m8_rollback_no_settings", "rollback does not restore paired settings snapshot"),
]


def merge_overlay(base_overlay, mutant_overlay, dest):
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(base_overlay, dest)
    for src in sorted(Path(mutant_overlay).rglob("*")):
        if src.is_file():
            rel = src.relative_to(mutant_overlay)
            dst = dest / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)


def run_case(overlay, label, out_path, tmp_root, seed_file=None):
    cmd = [sys.executable, str(PKG / "verifier" / "run.py"), "--overlay", str(overlay), "--label", label, "--out", str(out_path)]
    if seed_file:
        cmd += ["--seed-file", str(seed_file)]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    report = {}
    if out_path.exists():
        try:
            report = json.loads(out_path.read_text(encoding="utf-8"))
        except Exception:
            report = {}
    failed = [c.get("id") for c in report.get("checks", []) if not c.get("ok")]
    return {"label": label, "exit": proc.returncode, "passed": report.get("passed"), "failedChecks": failed}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", default=str(PKG / "verification" / "mutants.json"))
    args = ap.parse_args()
    tmp_root = Path(tempfile.mkdtemp(prefix="wash-mutants-"))
    results = []
    try:
        base = run_case(PKG / "solution" / "overlay", "reference", tmp_root / "reference.json", tmp_root)
        results.append(base)
        print("REFERENCE exit=" + str(base["exit"]) + " passed=" + str(base["passed"]) + (" REFERENCE_OK" if base["exit"] == 0 else " REFERENCE_FAIL"))
        alt = run_case(PKG / "verification" / "alt_b" / "overlay", "alt_b", tmp_root / "alt_b.json", tmp_root)
        results.append(alt)
        print("ALT_B exit=" + str(alt["exit"]) + " passed=" + str(alt["passed"]) + (" ALT_B_OK" if alt["exit"] == 0 else " ALT_B_FAIL"))
        killed = 0
        for name, description in MUTANTS:
            merged = tmp_root / ("overlay_" + name)
            merge_overlay(PKG / "solution" / "overlay", PKG / "verification" / "mutants" / name, merged)
            res = run_case(merged, "mutant:" + name, tmp_root / (name + ".json"), tmp_root)
            res["description"] = description
            results.append(res)
            ok = res["exit"] != 0 and res["passed"] is False
            if ok:
                killed += 1
            print(("KILLED " if ok else "SURVIVED ") + name + " failedChecks=" + str(res["failedChecks"][:5]))
        total = len(MUTANTS)
        print("MUTANTS_KILLED " + str(killed) + "/" + str(total))
        hidden_seed = PKG / "verifier" / "fixtures" / "hidden_seed.json"
        hidden = {"enabled": hidden_seed.is_file()}
        hidden_ok = True
        if hidden_seed.is_file():
            h_ref = run_case(PKG / "solution" / "overlay", "hidden_reference", tmp_root / "hidden_reference.json", tmp_root, hidden_seed)
            h_alt = run_case(PKG / "verification" / "alt_b" / "overlay", "hidden_alt_b", tmp_root / "hidden_alt_b.json", tmp_root, hidden_seed)
            hidden["reference"] = h_ref
            hidden["alt_b"] = h_alt
            h_killed = 0
            h_mutants = []
            for name, description in MUTANTS:
                merged = tmp_root / ("hidden_overlay_" + name)
                merge_overlay(PKG / "solution" / "overlay", PKG / "verification" / "mutants" / name, merged)
                res = run_case(merged, "hidden_mutant:" + name, tmp_root / ("hidden_" + name + ".json"), tmp_root, hidden_seed)
                res["description"] = description
                ok = res["exit"] != 0 and res["passed"] is False
                if ok:
                    h_killed += 1
                h_mutants.append(res)
            hidden["mutants"] = h_mutants
            hidden["killed"] = h_killed
            hidden["allOk"] = h_ref["exit"] == 0 and h_alt["exit"] == 0 and h_killed == total
            hidden_ok = hidden["allOk"]
            print("HIDDEN_REFERENCE " + ("OK" if h_ref["exit"] == 0 else "FAIL") + " HIDDEN_ALT_B " + ("OK" if h_alt["exit"] == 0 else "FAIL") + " HIDDEN_MUTANTS_KILLED " + str(h_killed) + "/" + str(total))
        payload = {"reference": base, "alt_b": alt, "mutants": results[2:], "killed": killed, "total": total,
                   "hiddenSeed": hidden,
                   "allOk": base["exit"] == 0 and alt["exit"] == 0 and killed == total and hidden_ok}
        Path(args.json).write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return 0 if payload["allOk"] else 1
    finally:
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
