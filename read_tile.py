#!/usr/bin/env python3
"""Read-only tile inspector for the Breakaway Base Sepolia test registry.

Uses only the Python 3 standard library. Never accepts private keys and never signs
or sends transactions. Sends an honest User-Agent header and verifies chain id 84532.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.request

USER_AGENT = "Breakaway-Agent-Reader/0.3 (read-only)"
DEFAULT_RPC = "https://sepolia.base.org"
EXPECTED_CHAIN_ID = 84532
MAX_TILE_ID = 6251

TILE_STATES = {
    0: "Unminted",
    1: "Eligible",
    2: "InAuction",
    3: "Minted",
    4: "Registered",
    5: "Delinquent",
    6: "Burned",
    7: "Merged",
}

SELECTORS = {
    "getTileState": "1315a953",
    "isPentagon": "885739b7",
    "tileToToken": "c78f74ef",
    "ownerOfTile": "e41f5a46",
    "seedOf": "98988f67",
}


def _load_manifest() -> dict:
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "breakaway.manifest.json"), encoding="utf-8") as f:
        return json.load(f)


def _rpc(url: str, method: str, params: list) -> str:
    payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    if "error" in body:
        raise RuntimeError(f"RPC error on {method}: {body['error']}")
    return str(body["result"])


def _call_u16(url: str, to: str, selector: str, tile_id: int) -> str:
    data = "0x" + selector + int(tile_id).to_bytes(32, "big").hex()
    return _rpc(url, "eth_call", [{"to": to, "data": data}, "latest"])


def _u256(hex_word: str) -> int:
    if not hex_word or hex_word == "0x":
        return 0
    return int(hex_word, 16)


def _addr(hex_word: str) -> str:
    if not hex_word or len(hex_word) < 42:
        return "0x" + "0" * 40
    return "0x" + hex_word[-40:].lower()


def read_tile(url: str, contracts: dict, practice_ids: set[int], tile_id: int) -> dict:
    if tile_id < 0 or tile_id > MAX_TILE_ID:
        raise ValueError(f"tile_id must be between 0 and {MAX_TILE_ID}, got {tile_id}")
    state_num = _u256(_call_u16(url, contracts["TileRegistry"], SELECTORS["getTileState"], tile_id))
    is_pentagon = _u256(_call_u16(url, contracts["TileRegistry"], SELECTORS["isPentagon"], tile_id)) != 0
    token_id = _u256(_call_u16(url, contracts["DemoClaim"], SELECTORS["tileToToken"], tile_id))
    owner = _addr(_call_u16(url, contracts["DemoClaim"], SELECTORS["ownerOfTile"], tile_id))
    seed_wei = _u256(_call_u16(url, contracts["DemoVault"], SELECTORS["seedOf"], tile_id))
    return {
        "tile_id": tile_id,
        "shape": "pentagon" if is_pentagon else "hexagon",
        "is_pentagon": is_pentagon,
        "in_practice_demo_set": tile_id in practice_ids,
        "state_code": state_num,
        "state": TILE_STATES.get(state_num, f"Unknown({state_num})"),
        "token_id": token_id,
        "holder": None if int(owner, 16) == 0 else owner,
        "vault_seed_wei": seed_wei,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Read-only Breakaway Base Sepolia tile reader (prints JSON).")
    ap.add_argument("tile_ids", nargs="+", type=int, help="One or more tile IDs (0 to 6251).")
    ap.add_argument("--rpc", default=os.environ.get("BREAKAWAY_RPC_URL", DEFAULT_RPC),
                    help="Base Sepolia JSON-RPC URL (default: https://sepolia.base.org).")
    args = ap.parse_args(argv)
    try:
        for tid in args.tile_ids:
            if tid < 0 or tid > MAX_TILE_ID:
                raise ValueError(f"tile_id must be between 0 and {MAX_TILE_ID}, got {tid}")
        cid = int(_rpc(args.rpc, "eth_chainId", []), 16)
        if cid != EXPECTED_CHAIN_ID:
            raise ValueError(f"RPC reported chain id {cid}, expected Base Sepolia ({EXPECTED_CHAIN_ID})")
        manifest = _load_manifest()
        contracts = manifest["testNetworkDemo"]["contracts"]
        practice_ids = set(int(x) for x in manifest["testNetworkDemo"]["practiceClaimTileIds"])
        tiles = [read_tile(args.rpc, contracts, practice_ids, tid) for tid in args.tile_ids]
        out = {
            "ok": True,
            "network": "Base Sepolia",
            "chain_id": cid,
            "status_note": "Test network demo only. Not launched. Not audited. Not legal land title.",
            "tiles": tiles,
        }
        print(json.dumps(out, indent=2))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
