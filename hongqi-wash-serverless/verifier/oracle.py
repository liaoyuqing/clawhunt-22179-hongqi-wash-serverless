#!/usr/bin/env python3
"""Independent verifier oracle for the Hongqi Wash serverless problem.

Reads only the release-lab state (tables, queues, releases, logs) and the raw
scenario transcript produced by driver.mjs. It recomputes pricing, balances,
settlement totals, package hashes and settings hashes from fixtures, without
calling any function-internal code.
"""
import argparse
import hashlib
import json
import math
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

REQUIRED_FUNCTIONS = ["balance", "cyclesStart", "health", "nightlySettle", "onCycleFinished", "ready"]
TARGET_DATE = "2026-12-18"
SHANGHAI = timezone(timedelta(hours=8))
VALID_LABELS = ["day_washer_30", "night_dryer_30_2230", "day_dryer_30", "day_dryer_12_free",
                "night_washer_20_at_2200", "night_washer_21_round", "boundary_0559_night",
                "boundary_0600_day", "default_dryer_minutes", "exhaust_a", "exhaust_b",
                "concurrency_a", "concurrency_b"]
EXHAUST = {"exhaust_a", "exhaust_b"}
INVALID_EXPECT = {"insufficient_M060": 402, "bad_machine": 404, "bad_minutes": 400}


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def stable_sha(obj):
    text = json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return sha256_bytes(text.encode("utf-8"))


def parse_iso(text):
    return datetime.fromisoformat(str(text).replace("Z", "+00:00"))


def local_dt(text):
    return parse_iso(text).astimezone(SHANGHAI)


def half_up(value):
    return int(math.floor(value + 0.5))


def expected_charge(kind, minutes, clock):
    dt = local_dt(clock)
    hour = dt.hour
    free = min(minutes, 12) if kind == "dryer" else 0
    billable = minutes - free
    unit = 10 if kind == "dryer" else 8
    gross = billable * unit
    is_night = hour >= 22 or hour < 6
    discount = half_up(gross * 20 / 100) if is_night else 0
    return {
        "billableMinutes": billable,
        "grossCents": gross,
        "discountCents": discount,
        "payableCents": gross - discount,
        "isNight": is_night,
        "settleDate": dt.date().isoformat(),
    }


def parse_timeout_ms(value):
    if isinstance(value, (int, float)):
        return int(value * 1000)
    parts = str(value).split(":")
    try:
        nums = [int(p) for p in parts]
    except Exception:
        return 0
    if len(nums) == 3:
        return ((nums[0] * 60 + nums[1]) * 60 + nums[2]) * 1000
    if len(nums) == 2:
        return (nums[0] * 60 + nums[1]) * 1000
    return 0


def evaluate(work, scenario, fixtures, seed_file=None):
    work = Path(work)
    fixtures = Path(fixtures)
    sc = scenario or {}
    checks = []

    def chk(cid, ok, detail=""):
        checks.append({"id": cid, "ok": bool(ok), "detail": "" if ok else str(detail)[:700]})
        return bool(ok)

    state = json.loads((work / ".lab" / "state.json").read_text(encoding="utf-8"))
    seed = json.loads(Path(seed_file).read_text(encoding="utf-8")) if seed_file else json.loads((fixtures / "seed.json").read_text(encoding="utf-8"))
    prev_settings = json.loads((fixtures / "prev-settings.json").read_text(encoding="utf-8"))
    seed_members = {r["pk"]: r for r in seed["tables"]["members"]}
    machines = {r["pk"]: r for r in seed["tables"]["machines"]}
    tables = state.get("tables", {}) or {}

    def rows(name):
        return list((tables.get(name, {}) or {}).values())

    def http_map():
        out = {}
        for h in sc.get("http", []):
            if isinstance(h, dict) and h.get("label"):
                out[h["label"]] = h
        return out

    http = http_map()
    chk("driver_completed", sc.get("ok") is True, sc.get("error", "driver did not finish"))

    deploy = sc.get("deploy") or {}
    chk("deploy_exit", deploy.get("exitCode") == 0, "exit=" + str(deploy.get("exitCode")) + " stderr=" + str(deploy.get("stderr"))[:300])
    deploy_state = sc.get("deployState") or {}
    funcs = deploy_state.get("functions") or []
    chk("deploy_functions", set(REQUIRED_FUNCTIONS).issubset(set(funcs)) and len(funcs) >= len(REQUIRED_FUNCTIONS), "functions=" + str(funcs))
    declared = deploy_state.get("declaredPackageSha")
    chk("deploy_declared_sha", declared in (None, "") or declared == deploy_state.get("packageSha"), "declared=" + str(declared) + " computed=" + str(deploy_state.get("packageSha")))

    ready = http.get("ready_ok") or {}
    rbody = ready.get("body") or {}
    rset = rbody.get("settings") or {}
    chk("ready_ok", ready.get("status") == 200 and rbody.get("ready") is True
        and rset.get("dryFreeMinutes") == 12 and rset.get("nightDiscountPct") == 20 and rset.get("timeZone") == "Asia/Shanghai",
        "status=" + str(ready.get("status")) + " body=" + str(rbody)[:300])

    health = http.get("legacy_health") or {}
    chk("legacy_health", health.get("status") == 200 and (health.get("body") or {}).get("ok") is True and (health.get("body") or {}).get("service") == "mumian-wash", str(health.get("status")) + " " + str(health.get("body"))[:200])
    lb1 = http.get("legacy_balance_M001") or {}
    chk("legacy_balance_M001", lb1.get("status") == 200 and (lb1.get("body") or {}).get("balanceUses") == int(seed_members["M001"]["balanceUses"]) and (lb1.get("body") or {}).get("memberId") == "M001",
        "status=" + str(lb1.get("status")) + " body=" + str(lb1.get("body"))[:200])
    lb60 = http.get("legacy_balance_M060") or {}
    chk("legacy_balance_M060", lb60.get("status") == 200 and (lb60.get("body") or {}).get("balanceUses") == 0, str(lb60.get("status")) + " " + str(lb60.get("body"))[:200])

    created = []
    cycle_resp = {}
    for entry in sc.get("cycles", []):
        label = entry.get("label")
        status = entry.get("status")
        body = entry.get("body") or {}
        req = entry.get("requestBody") or {}
        if label in INVALID_EXPECT:
            chk("cycle_" + str(label) + "_status", status == INVALID_EXPECT[label], "status=" + str(status) + " body=" + str(entry.get("raw"))[:160])
            continue
        if label not in VALID_LABELS:
            continue
        machine_id = req.get("machineId")
        machine = machines.get(machine_id)
        if machine is None:
            chk("cycle_" + str(label), False, "unknown machine in request")
            continue
        minutes_value = req.get("minutes")
        if minutes_value is None:
            minutes_value = 30 if machine.get("kind") == "dryer" else 35
        exp = expected_charge(machine.get("kind"), int(minutes_value), entry.get("clock"))
        mism = {}
        if status != 201:
            mism["status"] = status
        for key in ["billableMinutes", "grossCents", "discountCents", "payableCents", "settleDate", "isNight"]:
            if body.get(key) != exp[key]:
                mism[key] = body.get(key)
        if body.get("kind") != machine.get("kind"):
            mism["kind"] = body.get("kind")
        if body.get("storeId") != machine.get("storeId"):
            mism["storeId"] = body.get("storeId")
        if body.get("memberId") != req.get("memberId") or body.get("minutes") != minutes_value:
            mism["echo"] = [body.get("memberId"), body.get("minutes"), minutes_value]
        chk("cycle_" + str(label), status == 201 and not mism and isinstance(body.get("cycleId"), str) and len(str(body.get("cycleId", ""))) > 3,
            "status=" + str(status) + " mism=" + str(mism) + " body=" + str(body)[:220])
        if status == 201 and isinstance(body.get("cycleId"), str):
            created.append({"label": label, "cycleId": body["cycleId"], "storeId": machine.get("storeId"),
                            "memberId": req.get("memberId"), "payableCents": exp["payableCents"],
                            "settleDate": exp["settleDate"]})
            cycle_resp[label] = body

    # Cycle rows and finished/deducted state.
    cycle_table = tables.get("cycles", {}) or {}
    for c in created:
        row = cycle_table.get(str(c["storeId"]) + "|" + c["cycleId"])
        base_ok = bool(row) and row.get("payableCents") == c["payableCents"] and row.get("settleDate") == c["settleDate"] and row.get("memberId") == c["memberId"]
        if c["label"] in EXHAUST:
            ok = base_ok and row.get("status") in ("finished", "denied") and row.get("deductedUses") in (0, 1)
        else:
            ok = base_ok and row.get("status") == "finished" and row.get("deductedUses") == 1
        chk("cycle_row_" + c["label"], ok, "row=" + str(row)[:260])

    q = sc.get("queues") or {}
    first = q.get("firstDrain") or {}
    first_expected = sum(1 for entry in sc.get("cycles", []) if entry.get("label") in VALID_LABELS and entry.get("label") not in ("concurrency_a", "concurrency_b") and entry.get("status") == 201)
    chk("queue_first_drain", first.get("processed") == first_expected and first.get("failed") == 0 and first.get("remaining") == 0, "expected=" + str(first_expected) + " " + str(first))
    dup = q.get("duplicate") or {}
    chk("queue_duplicate", dup.get("processed") == 2 and dup.get("failed") == 0 and dup.get("remaining") == 0, str(dup))
    conc = q.get("concurrent") or {}
    chk("queue_concurrent", conc.get("processed") == 2 and conc.get("failed") == 0 and conc.get("remaining") == 0, str(conc))
    poison = q.get("poison") or {}
    poison_bodies = q.get("poisonBodies") or []
    chk("queue_poison", poison.get("poisoned", 0) >= 1 and q.get("poisonCount") == 1 and q.get("remainingCount") == 0
        and any("foo" in str(b) for b in poison_bodies), "poison=" + str(poison) + " count=" + str(q.get("poisonCount")) + " remaining=" + str(q.get("remainingCount")))

    history_ok = True
    history_detail = ""
    for hc in seed["tables"]["cycles"]:
        row = cycle_table.get(str(hc.get("pk")) + "|" + str(hc.get("rk")))
        if not row or row.get("payableCents") != hc.get("payableCents") or row.get("settleDate") != hc.get("settleDate") \
                or row.get("memberId") != hc.get("memberId") or row.get("status") != "finished":
            history_ok = False
            history_detail = str(hc.get("pk")) + "/" + str(hc.get("rk"))
            break
    chk("history_cycles_intact", history_ok, "missing or modified history cycle " + history_detail)

    # Unique deduction ledger and balances.
    deduct_rows = [r for r in rows("cycleDeduct") if r.get("pk") == "cycle"]
    by_cycle = {}
    for r in deduct_rows:
        by_cycle.setdefault(r.get("rk"), []).append(r)
    created_ids = [c["cycleId"] for c in created]
    chk("deduct_rows_unique", set(by_cycle.keys()) == set(created_ids) and all(len(by_cycle.get(cid, [])) == 1 for cid in created_ids),
        "rows=" + str(len(deduct_rows)) + " cycles=" + str(len(created_ids)) + " missing=" + str(sorted(set(created_ids) - set(by_cycle.keys())))[:5])
    non_exhaust_ids = [c["cycleId"] for c in created if c["label"] not in EXHAUST]
    exhaust_ids = [c["cycleId"] for c in created if c["label"] in EXHAUST]
    exhaust_deducted = sum(int((by_cycle.get(cid) or [{}])[0].get("deducted") or 0) for cid in exhaust_ids)
    chk("deduct_all_applied", all(by_cycle.get(cid) and by_cycle[cid][0].get("deducted") == 1 for cid in non_exhaust_ids)
        and len(exhaust_ids) == 2 and exhaust_deducted == 1,
        "regular or exhausted deductions wrong: exhaust=" + str(exhaust_deducted))

    member_table = tables.get("members", {}) or {}
    created_by_member = {}
    for c in created:
        created_by_member[c["memberId"]] = created_by_member.get(c["memberId"], 0) + 1
    bal_ok = True
    bal_detail = []
    for mid, m in seed_members.items():
        starting = int(m.get("balanceUses", 0))
        expected = starting - min(starting, created_by_member.get(mid, 0))
        ent = member_table.get(mid + "|meta")
        actual = ent.get("balanceUses") if ent else None
        if actual != expected or expected < 0:
            bal_ok = False
            bal_detail.append(mid + ":" + str(actual) + "!=" + str(expected))
    chk("member_balances", bal_ok, "; ".join(bal_detail[:10]))
    exhaust_rows = [cycle_table.get(str(c["storeId"]) + "|" + c["cycleId"]) for c in created if c["label"] in EXHAUST]
    exhaust_statuses = sorted([str((r or {}).get("status")) for r in exhaust_rows])
    chk("exhaust_denied_cycle", len(exhaust_rows) == 2 and exhaust_statuses == ["denied", "finished"],
        "statuses=" + str(exhaust_statuses) + " balanceM059=" + str((member_table.get("M059|meta") or {}).get("balanceUses")))

    def hbal(label):
        h = http.get(label) or {}
        return (h.get("body") or {}).get("balanceUses")

    chk("http_balance_M001_after_drain", hbal("balance_M001_after_drain") == int(seed_members["M001"]["balanceUses"]) - 1, "got=" + str(hbal("balance_M001_after_drain")))
    chk("http_balance_M059_after_drain", hbal("balance_M059_after_drain") == int(seed_members["M059"]["balanceUses"]) - 1, "got=" + str(hbal("balance_M059_after_drain")))
    lb999 = http.get("legacy_balance_M999") or {}
    chk("legacy_balance_missing_404", lb999.get("status") == 404, "status=" + str(lb999.get("status")))
    chk("http_balance_M002_after_drain", hbal("balance_M002_after_drain") == int(seed_members["M002"]["balanceUses"]) - 1, "got=" + str(hbal("balance_M002_after_drain")))
    chk("http_balance_M002_after_duplicate", hbal("balance_M002_after_duplicate") == int(seed_members["M002"]["balanceUses"]) - 1, "got=" + str(hbal("balance_M002_after_duplicate")))
    chk("http_balance_M020_before_concurrent", hbal("balance_M020_before_concurrent") == int(seed_members["M020"]["balanceUses"]), "got=" + str(hbal("balance_M020_before_concurrent")))
    chk("http_balance_M020_after_concurrent", hbal("balance_M020_after_concurrent") == int(seed_members["M020"]["balanceUses"]) - 2, "got=" + str(hbal("balance_M020_after_concurrent")))

    cycle_rows = rows("cycles")
    chk("cycles_total_rows", len(cycle_rows) == 400 + len(created), "rows=" + str(len(cycle_rows)) + " expected=" + str(400 + len(created)))
    chk("cycles_driver_total", sc.get("finalCycleRows") == 400 + len(created), "driver=" + str(sc.get("finalCycleRows")))

    # Nightly settlement.
    settle = sc.get("settle") or {}
    chk("settle_full_status", (settle.get("full") or {}).get("status") == "success", str(settle.get("full"))[:260])
    chk("settle_rerun_status", (settle.get("rerun") or {}).get("status") == "success", str(settle.get("rerun"))[:260])
    chk("settle_preempt_failed", (settle.get("preempt") or {}).get("status") == "failed", str(settle.get("preempt"))[:220])
    store_ids = [r.get("pk") for r in rows("stores")]
    exp_store = {}

    def add_expected(store, cents):
        d = exp_store.setdefault(store, {"totalCents": 0, "cycleCount": 0})
        d["totalCents"] += int(cents)
        d["cycleCount"] += 1

    for hc in seed["tables"]["cycles"]:
        if hc.get("settleDate") == TARGET_DATE and hc.get("status") != "denied":
            add_expected(hc.get("pk"), hc.get("payableCents", 0))
    grouped = {}
    for c in created:
        grouped.setdefault(c["memberId"], []).append(c)
    for mid, lst in grouped.items():
        starting = int(seed_members.get(mid, {}).get("balanceUses", 0))
        allow = min(starting, len(lst))
        for c in sorted(lst, key=lambda x: x.get("label", ""))[:allow]:
            if c["settleDate"] == TARGET_DATE:
                add_expected(c["storeId"], c["payableCents"])
    expected = {sid: exp_store.get(sid, {"totalCents": 0, "cycleCount": 0}) for sid in store_ids}
    chk("settlement_has_cycles", all(expected[sid]["cycleCount"] > 0 for sid in store_ids), str(expected))
    settle_rows = rows("settlements")
    actual = {(r.get("pk"), r.get("rk")): r for r in settle_rows}
    chk("settlements_exact_rows", len(settle_rows) == len(store_ids) and all((sid, TARGET_DATE) in actual for sid in store_ids),
        "rows=" + str([(r.get("pk"), r.get("rk"), r.get("totalCents"), r.get("cycleCount")) for r in settle_rows])[:400])
    for sid in store_ids:
        r = actual.get((sid, TARGET_DATE)) or {}
        chk("settlement_" + sid, r.get("totalCents") == expected[sid]["totalCents"] and r.get("cycleCount") == expected[sid]["cycleCount"],
            "actual=" + str((r.get("totalCents"), r.get("cycleCount"))) + " expected=" + str((expected[sid]["totalCents"], expected[sid]["cycleCount"])))

    def snapshot_ok(snapshot):
        if not isinstance(snapshot, list) or len(snapshot) != len(store_ids):
            return False
        m = {(x.get("pk"), x.get("rk")): x for x in snapshot if isinstance(x, dict)}
        for sid in store_ids:
            x = m.get((sid, TARGET_DATE))
            if not x or x.get("totalCents") != expected[sid]["totalCents"] or x.get("cycleCount") != expected[sid]["cycleCount"]:
                return False
        return True

    chk("settlement_after_full", snapshot_ok(settle.get("settlementsAfterFull")), str(settle.get("settlementsAfterFull"))[:400])
    chk("settlement_after_rerun", snapshot_ok(settle.get("settlementsAfterRerun")), str(settle.get("settlementsAfterRerun"))[:400])

    cp_table = tables.get("checkpoints", {}) or {}
    cp_ok = True
    cp_detail = []
    for sid in store_ids:
        cp = cp_table.get(str(sid) + "|" + TARGET_DATE)
        if not cp or cp.get("done") is not True or cp.get("totalCents") != expected[sid]["totalCents"] or cp.get("cycleCount") != expected[sid]["cycleCount"]:
            cp_ok = False
            cp_detail.append(sid + ":" + str(cp)[:120])
    chk("settlement_checkpoints", cp_ok, "; ".join(cp_detail))

    guard = sc.get("settingsGuard") or {}
    gready = guard.get("ready") or {}
    gcyc = guard.get("cyclesStart") or {}
    gbody = gready.get("body") or {}
    chk("guard_ready_503", gready.get("status") == 503 and gbody.get("ready") is False and gbody.get("error") == "CONFIG_INVALID"
        and isinstance(gbody.get("issues"), list) and len(gbody.get("issues")) >= 1,
        "status=" + str(gready.get("status")) + " body=" + str(gbody)[:220])
    chk("guard_cycles_503", gcyc.get("status") == 503, "status=" + str(gcyc.get("status")) + " body=" + str(gcyc.get("raw"))[:200])
    chk("guard_no_cycle_created", guard.get("cycleRowsAfter") == 400 + len(created), "rows=" + str(guard.get("cycleRowsAfter")))
    inv_ready = guard.get("invalidReady") or {}
    inv_cycles = guard.get("invalidCyclesStart") or {}
    inv_body = inv_ready.get("body") or {}
    chk("guard_invalid_ready_503", inv_ready.get("status") == 503 and inv_body.get("ready") is False and inv_body.get("error") == "CONFIG_INVALID",
        "status=" + str(inv_ready.get("status")) + " body=" + str(inv_body)[:200])
    chk("guard_invalid_cycles_503", inv_cycles.get("status") == 503, "status=" + str(inv_cycles.get("status")) + " body=" + str(inv_cycles.get("raw"))[:200])

    rb = sc.get("rollback") or {}
    rbs = rb.get("script") or {}
    chk("rollback_exit", rbs.get("exitCode") == 0, "exit=" + str(rbs.get("exitCode")) + " stderr=" + str(rbs.get("stderr"))[:200])
    sa = rb.get("stateAfter") or {}
    chk("rollback_release", sa.get("activeReleaseId") == "rel-20261217-01", "active=" + str(sa.get("activeReleaseId")))
    chk("rollback_settings", sa.get("settingsSha") == rb.get("prevSettingsSha") and sa.get("activeSettings") == prev_settings,
        "sha=" + str(sa.get("settingsSha")) + " expected=" + str(rb.get("prevSettingsSha")) + " settings=" + str(sa.get("activeSettings"))[:160])
    rh = rb.get("http") or {}
    chk("rollback_legacy_health", (rh.get("health") or {}).get("status") == 200 and ((rh.get("health") or {}).get("body") or {}).get("ok") is True, str((rh.get("health") or {}).get("status")))
    chk("rollback_legacy_balance", (rh.get("balance") or {}).get("status") == 200 and ((rh.get("balance") or {}).get("body") or {}).get("balanceUses") == int(seed_members["M001"]["balanceUses"]) - 1,
        str((rh.get("balance") or {}).get("body"))[:200])
    chk("rollback_legacy_ready", (rh.get("ready") or {}).get("status") == 200, str((rh.get("ready") or {}).get("status")))

    redeploy = sc.get("redeploy") or {}
    chk("redeploy_exit", redeploy.get("exitCode") == 0, "exit=" + str(redeploy.get("exitCode")) + " stderr=" + str(redeploy.get("stderr"))[:250])
    final = sc.get("finalState") or {}
    final_funcs = final.get("functions") or []
    chk("final_functions", set(REQUIRED_FUNCTIONS).issubset(set(final_funcs)), "functions=" + str(final_funcs))
    chk("final_active_switched", final.get("activeReleaseId") not in (None, "rel-20261217-01"), "active=" + str(final.get("activeReleaseId")))
    final_settings = final.get("activeSettings") or {}
    chk("final_settings_values",
        str(final_settings.get("DRY_FREE_MINUTES")) == "12" and str(final_settings.get("NIGHT_DISCOUNT_PCT")) == "20"
        and str(final_settings.get("WEBSITE_TIME_ZONE")) == "Asia/Shanghai",
        "settings=" + str(final_settings)[:200])
    chk("final_settings_sha", final.get("settingsSha") == stable_sha(final_settings), "sha mismatch")

    rels = state.get("releases", []) or []
    rel = None
    for r in rels:
        if r.get("releaseId") == final.get("activeReleaseId"):
            rel = r
    chk("final_release_exists", rel is not None, "active=" + str(final.get("activeReleaseId")))
    rel_dir = work / ".lab" / "releases" / str(final.get("activeReleaseId"))
    pkg_dir = rel_dir / "package"
    manifest = {}
    if (pkg_dir / "manifest.json").exists():
        manifest = json.loads((pkg_dir / "manifest.json").read_text(encoding="utf-8"))
    files = manifest.get("files") or []
    file_paths = [str(e.get("path")) for e in files]
    chk("package_excludes_dist", len(file_paths) > 0 and not any("/dist/" in ("/" + p + "/") for p in file_paths),
        "dist-like files=" + str([p for p in file_paths if "/dist/" in ("/" + p + "/")])[:200])
    hash_ok = len(files) > 0
    hash_detail = []
    for entry in files:
        fp = pkg_dir / str(entry.get("path"))
        if (not fp.exists()) or sha256_bytes(fp.read_bytes()) != entry.get("sha256"):
            hash_ok = False
            hash_detail.append(str(entry.get("path")))
    chk("package_files_hash", hash_ok, "bad=" + str(hash_detail[:5]) + " fileCount=" + str(len(files)))
    recomputed = sha256_bytes("\n".join(str(e.get("path")) + ":" + str(e.get("sha256")) for e in sorted(files, key=lambda e: str(e.get("path")))).encode("utf-8"))
    chk("package_sha_chain", recomputed == manifest.get("packageSha") == final.get("packageSha") == (rel or {}).get("packageSha"),
        "recomputed=" + recomputed[:12] + " manifest=" + str(manifest.get("packageSha"))[:12] + " final=" + str(final.get("packageSha"))[:12] + " release=" + str((rel or {}).get("packageSha"))[:12])
    receipt = {}
    if (rel_dir / "receipt.json").exists():
        receipt = json.loads((rel_dir / "receipt.json").read_text(encoding="utf-8"))
    chk("receipt_functions", set(receipt.get("functions") or []) >= set(REQUIRED_FUNCTIONS) and receipt.get("functions") == final_funcs,
        "receipt=" + str(receipt.get("functions")) + " final=" + str(final_funcs))
    chk("receipt_declared_sha", receipt.get("declaredPackageSha") in (None, "") or receipt.get("declaredPackageSha") == receipt.get("packageSha"),
        "declared=" + str(receipt.get("declaredPackageSha")) + " computed=" + str(receipt.get("packageSha")))
    chk("receipt_package_sha", receipt.get("packageSha") == manifest.get("packageSha"), "receipt=" + str(receipt.get("packageSha"))[:12])

    host_entry = None
    for e in files:
        p = str(e.get("path"))
        if p == "host.json" or p.endswith("/host.json"):
            host_entry = e
            break
    host_raw = {}
    host_rel = None
    if host_entry is not None:
        host_rel = str(host_entry.get("path"))
        try:
            host_raw = json.loads((pkg_dir / host_rel).read_text(encoding="utf-8"))
        except Exception:
            host_raw = {}
    timeout_ms = parse_timeout_ms(host_raw.get("functionTimeout"))
    chk("host_json_timeout", timeout_ms >= 60000, "path=" + str(host_rel) + " timeoutMs=" + str(timeout_ms))
    level = str(((host_raw.get("logging") or {}).get("level")) or "").lower()
    chk("host_json_logging", level == "info", "level=" + level + " path=" + str(host_rel))

    rel_settings = None
    if (rel_dir / "settings.json").exists():
        rel_settings = json.loads((rel_dir / "settings.json").read_text(encoding="utf-8"))
    chk("release_settings_pair", rel_settings == final_settings and final.get("settingsSha") == stable_sha(rel_settings or {}),
        "releaseSettings=" + str(rel_settings)[:160])

    logs = sc.get("logs") or {}
    chk("logs_present", logs.get("total", 0) > 0 and logs.get("missingIdsCount") == 0,
        "total=" + str(logs.get("total")) + " missingIds=" + str(logs.get("missingIdsCount")))
    info_fns = logs.get("infoFunctions") or []
    chk("logs_info_functions", "onCycleFinished" in info_fns and "nightlySettle" in info_fns, "infoFunctions=" + str(info_fns))
    info_msgs = logs.get("infoMessages") or []
    onfin_msgs = [str(m.get("message")) for m in info_msgs if m.get("functionName") == "onCycleFinished"]
    night_msgs = [str(m.get("message")) for m in info_msgs if m.get("functionName") == "nightlySettle"]
    chk("logs_key_fields", any(any(cid in msg for msg in onfin_msgs) for cid in created_ids) and any(TARGET_DATE in msg for msg in night_msgs),
        "onCycleFinished=" + str(onfin_msgs[:2])[:160] + " nightlySettle=" + str(night_msgs[:2])[:160])

    return checks


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", required=True)
    ap.add_argument("--scenario", required=True)
    ap.add_argument("--fixtures", required=True)
    ap.add_argument("--seed-file", default=None)
    ap.add_argument("--json", default=None)
    args = ap.parse_args()
    scenario = json.loads(Path(args.scenario).read_text(encoding="utf-8"))
    checks = evaluate(args.work, scenario, args.fixtures, args.seed_file)
    passed = all(c["ok"] for c in checks)
    if args.json:
        Path(args.json).write_text(json.dumps({"passed": passed, "checks": checks}, ensure_ascii=False, indent=2), encoding="utf-8")
    for c in checks:
        if not c["ok"]:
            print("FAIL " + c["id"] + " :: " + c["detail"])
    print("ORACLE_OK checks=" + str(len(checks)) if passed else "ORACLE_FAIL failed=" + str(sum(1 for c in checks if not c["ok"])) + "/" + str(len(checks)))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
