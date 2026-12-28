#!/usr/bin/env python3
"""Synthetic data generator for the fictional Mumian Laundry (Hongqi) problem.

Generates 4 stores, 12 machines, 60 members and 400 historical usage cycles.
Everything is deterministic for --seed and entirely fictional.
"""
import argparse
import json
import math
import random
import sys
from datetime import date, timedelta
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parent.parent
STORES = [("S01", "梧桐里店"), ("S02", "青禾店"), ("S03", "河畔店"), ("S04", "棠梨店")]
SURNAMES = ["林", "周", "许", "沈", "顾", "陆", "苏", "程", "叶", "温", "江", "白", "乔", "闻", "孟", "唐"]
GIVENS = ["小满", "予安", "知夏", "星野", "听澜", "清和", "南乔", "未央", "时雨", "景行", "杏子", "云舒", "向晚", "书宁", "照临", "初晴"]
UNIT_CENTS = {"washer": 8, "dryer": 10}
DRY_FREE_MINUTES = 12
NIGHT_DISCOUNT_PCT = 20


def round_half_up(value):
    return int(math.floor(value + 0.5))


def charge(kind, minutes, hour):
    free = min(minutes, DRY_FREE_MINUTES) if kind == "dryer" else 0
    billable = minutes - free
    gross = billable * UNIT_CENTS[kind]
    discount = round_half_up(gross * NIGHT_DISCOUNT_PCT / 100) if (hour >= 22 or hour < 6) else 0
    return billable, gross, discount, gross - discount


def build(seed):
    rng = random.Random(seed)
    stores = [{"pk": sid, "rk": "meta", "storeId": sid, "name": name, "timeZone": "Asia/Shanghai"} for sid, name in STORES]
    machines = []
    for sid, _name in STORES:
        for kind, code in (("washer", "W1"), ("washer", "W2"), ("dryer", "D1")):
            mid = sid + "-" + code
            machines.append({"pk": mid, "rk": "meta", "machineId": mid, "storeId": sid, "kind": kind,
                             "label": ("滚筒洗衣" if kind == "washer" else "热泵烘干") + " " + code})
    members = []
    for i in range(60):
        mid = "M" + str(i + 1).zfill(3)
        if mid == "M060":
            balance = 0
        elif mid == "M059":
            balance = 1
        else:
            balance = rng.randint(4, 20)
        name = rng.choice(SURNAMES) + rng.choice(GIVENS)
        members.append({"pk": mid, "rk": "meta", "memberId": mid, "name": name, "tier": "member", "balanceUses": balance})
    cycles = []
    first_day = date(2026, 12, 11)
    for i in range(400):
        day = first_day + timedelta(days=i // 50)
        sid = STORES[i % 4][0]
        if i % 3 == 0:
            code, kind = "D1", "dryer"
        else:
            code, kind = ("W1" if i % 2 == 0 else "W2"), "washer"
        machine_id = sid + "-" + code
        member_id = "M" + str(rng.randint(1, 59)).zfill(3)
        minutes = rng.choice([15, 20, 25, 30, 35, 40, 45, 60])
        hour = rng.randint(8, 23)
        minute = rng.choice([0, 15, 30, 45])
        billable, gross, discount, payable = charge(kind, minutes, hour)
        started_at = "2026-12-%02dT%02d:%02d:00+08:00" % (day.day, hour, minute)
        cycle_id = "h-" + str(i).zfill(4)
        cycles.append({
            "pk": sid, "rk": cycle_id, "cycleId": cycle_id, "memberId": member_id,
            "machineId": machine_id, "storeId": sid, "kind": kind, "minutes": minutes,
            "billableMinutes": billable, "grossCents": gross, "discountCents": discount,
            "payableCents": payable, "startedAt": started_at, "settleDate": day.isoformat(),
            "status": "finished"
        })
    return {
        "seed": seed,
        "generatedAt": "2026-12-18T00:00:00Z",
        "note": "All stores, members, machines and cycles are fictional synthetic fixtures.",
        "tables": {"stores": stores, "machines": machines, "members": members, "cycles": cycles}
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=13166)
    parser.add_argument("--out", default=str(PACKAGE_ROOT / "workspace" / "data" / "seed.json"))
    parser.add_argument("--fixtures-out", default=str(PACKAGE_ROOT / "verifier" / "fixtures" / "seed.json"))
    args = parser.parse_args()
    data = build(args.seed)
    for target in (args.out, args.fixtures_out):
        p = Path(target)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    t = data["tables"]
    print("GEN_OK seed=%d stores=%d machines=%d members=%d cycles=%d" % (
        args.seed, len(t["stores"]), len(t["machines"]), len(t["members"]), len(t["cycles"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
