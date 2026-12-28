#!/usr/bin/env python3
"""Verifier entrypoint for the Hongqi Wash serverless problem.

It copies the candidate workspace, replaces release-lab with the pristine
platform copy, optionally applies a solution overlay, runs the scenario driver
in a fresh sandbox, and judges the result with the independent oracle.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PKG = HERE.parent
sys.path.insert(0, str(HERE))
import oracle  # noqa: E402


def copy_overlay(overlay, work):
    overlay = Path(overlay)
    count = 0
    for src in sorted(overlay.rglob("*")):
        if src.is_file():
            rel = src.relative_to(overlay)
            dst = work / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            count += 1
    return count


def sanitize(text, tmp_root):
    if text is None:
        return ""
    s = str(text)
    for variant in {str(tmp_root), str(tmp_root).replace("\\", "/"), str(tmp_root).replace("/", "\\")}:
        s = s.replace(variant, "<work>")
    for variant in {str(PKG), str(PKG).replace("\\", "/"), str(PKG).replace("/", "\\")}:
        s = s.replace(variant, "<pkg>")
    s = re.sub(r"file:///[^\s\)\]]+", "file://<path>", s)
    s = re.sub(r"(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s\"'\)]+", "<path>", s)
    return s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workspace", default=str(PKG / "workspace"))
    ap.add_argument("--overlay", default=None)
    ap.add_argument("--no-solution", action="store_true")
    ap.add_argument("--label", default=None)
    ap.add_argument("--out", default=str(PKG / "verification" / "report.json"))
    ap.add_argument("--fixtures", default=str(HERE / "fixtures"))
    ap.add_argument("--seed-file", default=None)
    ap.add_argument("--work-dir", default=None)
    ap.add_argument("--keep", action="store_true")
    args = ap.parse_args()

    overlay = args.overlay
    if overlay is None and not args.no_solution:
        overlay = str(PKG / "solution" / "overlay")
    if args.no_solution:
        overlay = None
    if args.label:
        label = args.label
    elif overlay is None:
        label = "initial"
    else:
        try:
            label = Path(overlay).resolve().relative_to(PKG).as_posix()
        except Exception:
            label = "custom"

    if args.work_dir:
        base_tmp = Path(args.work_dir)
        if base_tmp.exists():
            shutil.rmtree(base_tmp)
        base_tmp.mkdir(parents=True)
    else:
        base_tmp = Path(tempfile.mkdtemp(prefix="wash-verifier-"))
    work = base_tmp / "work"
    shutil.copytree(args.workspace, work, ignore=shutil.ignore_patterns(".lab", ".build", "__pycache__", "node_modules"))
    rl = work / "release-lab"
    if rl.exists():
        shutil.rmtree(rl)
    shutil.copytree(HERE / "lib" / "pristine-release-lab", rl)
    applied = 0
    if overlay and Path(overlay).is_dir():
        applied = copy_overlay(overlay, work)

    scenario_path = base_tmp / "scenario.json"
    driver = HERE / "lib" / "driver.mjs"
    node = shutil.which("node") or "node"
    env = os.environ.copy()
    env["WASH_LAB_HOME"] = str(work / ".lab")
    driver_exit = 0
    driver_out = ""
    driver_err = ""
    try:
        driver_cmd = [node, str(driver), "--work", str(work), "--fixtures", args.fixtures, "--out", str(scenario_path)]
        if args.seed_file:
            driver_cmd += ["--seed-file", str(Path(args.seed_file).resolve())]
        proc = subprocess.run(
            driver_cmd,
            cwd=str(work), env=env, capture_output=True, text=True, timeout=360
        )
        driver_exit = proc.returncode
        driver_out = proc.stdout.strip()
        driver_err = proc.stderr.strip()
    except Exception as exc:
        driver_exit = -1
        driver_err = str(exc)

    scenario = {}
    if scenario_path.exists():
        try:
            scenario = json.loads(scenario_path.read_text(encoding="utf-8"))
        except Exception:
            scenario = {}
    try:
        checks = oracle.evaluate(str(work), scenario, args.fixtures, args.seed_file)
    except Exception as exc:
        checks = [{"id": "oracle_exception", "ok": False, "detail": str(exc)}]

    passed = bool(checks) and all(c.get("ok") for c in checks) and driver_exit == 0
    node_version = ""
    try:
        node_version = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=30).stdout.strip()
    except Exception:
        pass
    report = {
        "verifier": "hongqi-wash-serverless-verifier",
        "version": "1.0",
        "target": label,
        "seedFile": Path(args.seed_file).name if args.seed_file else "seed.json",
        "overlayFiles": applied,
        "nodeVersion": node_version,
        "pythonVersion": sys.version.split()[0],
        "driverExit": driver_exit,
        "driverStdout": sanitize(driver_out, base_tmp)[-400:],
        "driverStderr": sanitize(driver_err, base_tmp)[-700:],
        "passed": passed,
        "checks": checks,
        "summary": {
            "total": len(checks),
            "passed": sum(1 for c in checks if c.get("ok")),
            "failed": sum(1 for c in checks if not c.get("ok")),
        },
    }
    for c in checks:
        c["detail"] = sanitize(c.get("detail", ""), base_tmp)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    for c in checks:
        if not c.get("ok"):
            print("FAIL " + str(c.get("id")) + " :: " + str(c.get("detail"))[:400])
    if driver_err:
        print("DRIVER_STDERR " + sanitize(driver_err, base_tmp)[-600:])
    print("SUMMARY total=" + str(len(checks)) + " passed=" + str(report["summary"]["passed"]) + " failed=" + str(report["summary"]["failed"]))
    if passed:
        print("VERIFIER_OK")
    else:
        print("VERIFIER_FAIL")
    if args.keep or args.work_dir:
        print("WORKDIR " + str(work))
    elif not args.keep:
        shutil.rmtree(base_tmp, ignore_errors=True)
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
