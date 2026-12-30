# Deploy notes (do not run until the founder says so)

This Worker is meant to sit at `https://breakawaymars.com/mcp`. The plan is to host this Worker on Cloudflare under that name. Deploy, DNS, and any paid plan still need a separate OK at deploy time.

Expected running cost for phase 1 is about US$0 to US$5 a month. The free Workers tier covers early traffic. A paid Workers plan is the usual next step if traffic grows.

## Before deploy

1. The founder confirms the Worker may go live on breakawaymars.com.
2. The Cloudflare account that holds the breakawaymars.com zone is available.
3. `mcp-server/wrangler.toml` already names the route `breakawaymars.com/mcp*`.
4. Optional: set a private RPC URL as a Wrangler secret named `BREAKAWAY_RPC_URL`. Never commit a URL that contains a key.

```bash
cd mcp-server
npx wrangler secret put BREAKAWAY_RPC_URL
```

Leave the secret unset to use the public Base Sepolia RPC `https://sepolia.base.org`.

## Deploy command

```bash
cd mcp-server
npm install
npx wrangler deploy
```

Do not run that command from this pull request. After a later deploy, check:

```bash
curl -sS -i https://breakawaymars.com/mcp
```

A GET to `/mcp` returns 405 with `Allow: POST, OPTIONS`. That is expected. The MCP client must POST JSON-RPC.

Then connect an MCP client to `https://breakawaymars.com/mcp`.

## What this deploy does not do

- It does not point the tools at Base mainnet.
- It does not add bid, settle, or refund tools.
- It does not list the server in MCP directories.
