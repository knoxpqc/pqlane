#!/usr/bin/env python3
"""PQLane conformance runner.

Calls the PQ precompiles through eth_call and records pass/fail and gas.
Precompile gas is measured inside the EVM by a probe contract (state override)
that reads GAS around a STATICCALL, calibrated against ecrecover (3,000 gas).
eth_estimateGas can't be used: Prague's calldata floor (EIP-7623) hides it.

Usage: conformance.py --rpc URL --vectors DIR --out FILE [--label TEXT]
Stdlib only.
"""
import argparse
import json
import time
import urllib.request

ML = "0x0000000000000000000000000000000000000071"
SLH = "0x0000000000000000000000000000000000000072"
TRUE = "0x" + "0" * 63 + "1"
FALSE = "0x" + "0" * 64
EXPECTED_GAS = {ML: 10_000, SLH: 60_000}


def rpc(url, method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(url, body, {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        out = json.load(resp)
    if "error" in out:
        raise RuntimeError(out["error"].get("message", str(out["error"])))
    return out["result"]


# Gas probe, injected with an eth_call state override. Input: 32-byte address
# word + payload. It STATICCALLs the address with the payload and returns
# [32-byte result][gas used between two GAS opcodes][success flag].
PROBE = "0x" + "60203603" + "8060206000" + "37" + "5a" + "6020600083600060003" + "55afa" + "5a8203" + "602052" + "604052" + "60606000f3"
PROBE_ADDR = "0x000000000000000000000000000000000000beef"
ECRECOVER = "0x0000000000000000000000000000000000000001"  # fixed 3,000 gas, used to calibrate


def probe_gas(url, to, data):
    word = "0" * 24 + to[2:]
    out = rpc(url, "eth_call", [{"to": PROBE_ADDR, "data": "0x" + word + data[2:], "gas": "0x1c9c380"},
                                "latest", {PROBE_ADDR: {"code": PROBE}}])
    return int(out[2 + 64:2 + 128], 16)


def gas(url, to, data):
    overhead = probe_gas(url, ECRECOVER, "0x" + "00" * 128) - 3000
    return probe_gas(url, to, data) - overhead


def cases(vec):
    ml_good, ml_bad = vec["ml_good"], vec["ml_bad"]
    slh_good, slh_bad = vec["slh_good"], vec["slh_bad"]
    return [
        ("ml-dsa-44 valid", ML, ml_good, TRUE),
        ("ml-dsa-44 tampered message", ML, ml_bad, FALSE),
        ("ml-dsa-44 empty input", ML, "0x", FALSE),
        ("ml-dsa-44 one byte", ML, "0x00", FALSE),
        ("ml-dsa-44 one byte short", ML, ml_good[:-2], FALSE),
        ("ml-dsa-44 one byte long", ML, ml_good + "00", FALSE),
        ("ml-dsa-44 zeroed signature", ML, ml_good[: 2 + 2 * (1312 + 32)] + "00" * 2420, FALSE),
        ("slh-dsa-sha2-128s valid", SLH, slh_good, TRUE),
        ("slh-dsa-sha2-128s tampered message", SLH, slh_bad, FALSE),
        ("slh-dsa-sha2-128s empty input", SLH, "0x", FALSE),
        ("slh-dsa-sha2-128s one byte short", SLH, slh_good[:-2], FALSE),
        ("slh-dsa-sha2-128s one byte long", SLH, slh_good + "00", FALSE),
        ("cross-wired: ml input to 0x72", SLH, ml_good, FALSE),
        ("cross-wired: slh input to 0x71", ML, slh_good, FALSE),
    ]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rpc", default="http://127.0.0.1:8545")
    ap.add_argument("--vectors", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--label", default="")
    a = ap.parse_args()

    vec = {k: open(f"{a.vectors}/{k}.hex").read().strip() for k in ("ml_good", "ml_bad", "slh_good", "slh_bad")}
    head = rpc(a.rpc, "eth_getBlockByNumber", ["latest", False])
    results = []
    for name, to, data, want in cases(vec):
        row = {"name": name, "address": to, "input_bytes": (len(data) - 2) // 2, "expected": want}
        try:
            got = rpc(a.rpc, "eth_call", [{"to": to, "data": data}, "latest"])
            row["result"] = got
            row["pass"] = got == want
            if want == TRUE:  # gas check on the valid vectors
                pg = gas(a.rpc, to, data)
                row["precompile_gas"] = pg
                row["gas_expected"] = EXPECTED_GAS[to]
                row["gas_pass"] = pg == EXPECTED_GAS[to]
                row["pass"] = row["pass"] and row["gas_pass"]
        except Exception as e:  # noqa: BLE001
            row["result"] = None
            row["error"] = str(e)
            row["pass"] = False
        results.append(row)

    report = {
        "label": a.label,
        "checked_at": int(time.time()),
        "block": int(head["number"], 16),
        "block_time": int(head["timestamp"], 16),
        "chain_id": int(rpc(a.rpc, "eth_chainId", []), 16),
        "passed": sum(r["pass"] for r in results),
        "total": len(results),
        "results": results,
    }
    with open(a.out, "w") as f:
        json.dump(report, f, indent=2)
    for r in results:
        extra = f" gas={r['precompile_gas']}" if "precompile_gas" in r else ""
        print(f"{'PASS' if r['pass'] else 'FAIL'}  {r['name']}{extra}  -> {r.get('result') or r.get('error')}")
    print(f"{report['passed']}/{report['total']} passed at block {report['block']}")
    return 0 if report["passed"] == report["total"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
