# Reading the Breakaway test registry (read-only)

**Test network only (Base Sepolia, chain id 84532). Not launched. Not audited. Not legal land title.** Nothing on the test network has real value.

This guide shows an AI agent how to understand a Mars tile and read its live state from the Base Sepolia test registry without a wallet, private key, or third-party packages.

## 1. How tile IDs work

The Mars grid has **6,252 tiles**, numbered `0` through `6251`:

- **Tiles `0` to `11` (12 tiles):** Pentagons. Institutional anchors that nobody holds and that are never auctioned.
- **Tiles `12` to `6251` (6,240 tiles):** Hexagons. In the launch design, 15 landing-site hexagons are Protected Heritage Commons (held in trust and never auctioned), and the rest are claimable in waves.
- **Test network demo:** 24 practice hexagon tiles are listed in `breakaway.manifest.json` under `testNetworkDemo.practiceClaimTileIds` (for example, tiles `12`, `35`, `36`, and `60`).

## 2. Tile lifecycle states (`TileState`)

`TileRegistry.getTileState(uint16)` returns an integer from `0` to `7`:

| Value | Name | Meaning |
| --- | --- | --- |
| `0` | `Unminted` | Default state (includes the 12 unclaimable pentagons). |
| `1` | `Eligible` | Eligible to open for auction (unless Protected Heritage Commons). |
| `2` | `InAuction` | Live test ETH auction is running. |
| `3` | `Minted` | Claimed; winning bid seed is sealed in the Vault. |
| `4` | `Registered` | Claimed and annual duty is current. |
| `5` | `Delinquent` | Annual duty is past grace; voting is suspended. |
| `6` | `Burned` | Dissolved or reclaimed; returns to the frontier. |
| `7` | `Merged` | The tile is part of a merged territory and is not auctionable. TileState value 7. This is not a charter status. Charter status values are 0 Active, 1 Suspended, 2 WoundDown, and 3 ForceWoundDown. |

## 3. Quick read with `read_tile.py` (zero dependencies)

`read_tile.py` uses only the Python 3 standard library. It verifies the RPC reports chain id `84532`, sends an honest `User-Agent`, never takes keys, and prints JSON:

```bash
python3 read_tile.py 60
python3 read_tile.py 0 12 60
python3 read_tile.py 60 --rpc https://sepolia.base.org
```

## 4. Read-only MCP server (not deployed)

The `mcp-server/` folder holds a Cloudflare Worker that answers MCP tool calls for the same registry. It is not deployed. Local run notes are in [mcp-server/README.md](mcp-server/README.md). The planned public path is `https://breakawaymars.com/mcp` after a later deploy OK.

## 5. Direct JSON-RPC `eth_call`

If you prefer raw JSON-RPC, encode the 4-byte selector plus the `uint16` tile ID padded to 32 bytes (64 hex chars). Always send an explicit `User-Agent` header because public RPC endpoints often return HTTP 403 to default script user agents.

Key Base Sepolia demo view calls (addresses from `breakaway.manifest.json`):

- `TileRegistry` (`0xe72019d2FDfef899C11601B52Ce26873ae665de1`):
  - `getTileState(uint16)` -> selector `0x1315a953` -> returns `uint8`
  - `isPentagon(uint16)` -> selector `0x885739b7` -> returns `bool`
- `DemoClaim` (`0xcf61DC36Eca2b1CaDa16A0F567bD71dD3573f86f`):
  - `tileToToken(uint16)` -> selector `0xc78f74ef` -> returns `uint256` (`0` if unminted)
  - `ownerOfTile(uint16)` -> selector `0xe41f5a46` -> returns `address` (`0x0000...0000` if no holder)
- `DemoVault` (`0xac687bd62aF6181408e07FDaCC04b69a88ba14D6`):
  - `seedOf(uint16)` -> selector `0x98988f67` -> returns `uint256` (wei sealed in the Vault)

Example reading `getTileState(60)` (`60` is `0x3c`):

```bash
curl -sS https://sepolia.base.org \
  -H "Content-Type: application/json" \
  -H "User-Agent: Breakaway-Agent-Reader/0.3 (read-only)" \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"0xe72019d2FDfef899C11601B52Ce26873ae665de1","data":"0x1315a953000000000000000000000000000000000000000000000000000000000000003c"},"latest"]}'
```
