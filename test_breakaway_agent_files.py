"""Regression tests for Breakaway agent-facing files and read-only Base Sepolia tile reader."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
READER = os.path.join(HERE, "read_tile.py")
DOC_FILES = [
    "README.md",
    "llms.txt",
    "about-breakaway.md",
    "read-registry.md",
    "breakaway.manifest.json",
    "mcp-server/README.md",
    "mcp-server/DEPLOY.md",
]


def test_manifest_valid_and_has_read_only_interface():
    with open(os.path.join(HERE, "breakaway.manifest.json"), encoding="utf-8") as f:
        m = json.load(f)
    assert m["status"]["launched"] is False
    assert "launchTarget" not in m["status"]
    assert m["status"]["launchDatePublished"] is False
    assert m["updated"] == "2026-12-30"
    roi = m["readOnlyInterface"]
    assert roi["chainId"] == 84532
    assert roi["tileStates"]["0"] == "Unminted"
    assert roi["tileStates"]["4"] == "Registered"
    sigs = {v["signature"] for v in roi["views"]}
    assert {"getTileState(uint16)", "isPentagon(uint16)", "tileToToken(uint16)", "ownerOfTile(uint16)", "seedOf(uint16)"} <= sigs
    mcp = m["mcpServer"]
    assert mcp["readOnly"] is True
    assert mcp["chainId"] == 84532
    assert mcp["tools"] == [
        "get_tile",
        "find_tiles",
        "get_auction",
        "list_open_auctions",
        "get_charter",
        "explain_rules",
        "get_protocol_status",
    ]


def test_no_em_dashes_or_stale_launch_date():
    for name in DOC_FILES:
        text = open(os.path.join(HERE, name), encoding="utf-8").read()
        assert "\u2014" not in text, f"em dash found in {name}"
        assert "December 24, 2026" not in text, f"stale date in {name}"
        assert "2026-12-24" not in text, f"stale ISO date in {name}"


def test_honesty_facts_preserved():
    for name in ("README.md", "llms.txt", "about-breakaway.md", "read-registry.md", "mcp-server/README.md"):
        low = open(os.path.join(HERE, name), encoding="utf-8").read().lower()
        assert "not legal land title" in low, name
        assert "not audited" in low, name
        assert "test network" in low, name


def test_read_tile_rejects_out_of_range_ids():
    for bad in ("-1", "6252"):
        res = subprocess.run([sys.executable, READER, bad], capture_output=True, text=True, check=False)
        assert res.returncode == 1, res.stdout + res.stderr
        out = json.loads(res.stdout)
        assert out["ok"] is False and "6251" in out["error"], out


def _rpc_available() -> bool:
    req = urllib.request.Request(
        "https://sepolia.base.org",
        data=b'{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}',
        headers={"Content-Type": "application/json", "User-Agent": "Breakaway-Agent-Reader/0.3 (read-only)"},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        return body.get("result") == "0x14a34"
    except Exception:
        return False


def test_read_tile_live_base_sepolia():
    if os.environ.get("LIVE_SMOKE") not in ("1", "true"):
        print("skip live read_tile: LIVE_SMOKE is not set")
        return
    if not _rpc_available():
        print("skip live read_tile: Base Sepolia RPC unreachable")
        return
    res = subprocess.run([sys.executable, READER, "0", "12", "60"], capture_output=True, text=True, check=False)
    assert res.returncode == 0, res.stdout + res.stderr
    out = json.loads(res.stdout)
    assert out["ok"] is True and out["chain_id"] == 84532, out
    by_id = {t["tile_id"]: t for t in out["tiles"]}
    assert by_id[0]["is_pentagon"] is True and by_id[0]["state"] == "Unminted"
    assert by_id[12]["is_pentagon"] is False and by_id[12]["state"] == "Eligible"
    assert by_id[60]["is_pentagon"] is False and by_id[60]["state"] == "Registered"
    assert by_id[60]["token_id"] == 1 and by_id[60]["holder"] is not None


if __name__ == "__main__":
    test_manifest_valid_and_has_read_only_interface()
    test_no_em_dashes_or_stale_launch_date()
    test_honesty_facts_preserved()
    test_read_tile_rejects_out_of_range_ids()
    test_read_tile_live_base_sepolia()
    print("ok")
