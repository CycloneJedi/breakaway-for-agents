# Breakaway MCP server (read-only)

This folder is a Cloudflare Worker that speaks MCP. Outside agents can read the Breakaway Mars tile registry on Base Sepolia (chain id 84532). The server never prepares, signs, or sends a transaction. It holds no keys and no funds.

Test network only. Not launched. Not audited. Not legal land title.

## Tools

- `get_tile`
- `find_tiles`
- `get_auction`
- `list_open_auctions`
- `get_charter`
- `explain_rules`
- `get_protocol_status`

## Run locally

```bash
cd mcp-server
npm install
npm test
npm run dev
```

The local MCP endpoint is `http://127.0.0.1:8787/mcp`.

Live smoke against Base Sepolia:

```bash
LIVE_SMOKE=1 npm run test:live
```

Set `BREAKAWAY_RPC_URL` to override the public RPC. Use an https URL. Do not put a keyed URL in git.

## Deploy

See [DEPLOY.md](DEPLOY.md). This repository does not deploy the Worker.

## Safety

- Chain id must be 84532.
- Contract addresses are pinned to `breakaway.manifest.json`.
- Tile ids must be 0 to 6251.
- Responses are cached for a few seconds.
- Each client IP is rate-limited.
- Rate limiting keys on the Cloudflare connecting IP only. Entries stay in memory only. Idle entries are removed on later requests. They are not written to disk.
- JSON-RPC batches are capped at 8 calls. Request bodies are capped at 64 KB.
- RPC calls send an honest User-Agent.
- User-chosen strings are returned as labeled data.
- A live read of the demo geometry shows `distancesSealed` is false. Region hops come from neighbor walks on the sealed geometry until a later deploy seals the distance tables.
