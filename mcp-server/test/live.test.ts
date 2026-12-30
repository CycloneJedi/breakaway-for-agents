import { describe, expect, it } from "vitest";
import { handleRequest } from "../src/index";

const live = process.env.LIVE_SMOKE === "1" || process.env.LIVE_SMOKE === "true";

async function rpcAvailable(): Promise<boolean> {
  try {
    const res = await fetch("https://sepolia.base.org", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "Breakaway-MCP/0.1 (read-only; +https://github.com/CycloneJedi/breakaway-for-agents)",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { result?: string };
    return body.result === "0x14a34";
  } catch {
    return false;
  }
}

async function callTool(name: string, args: Record<string, unknown> = {}) {
  const res = await handleRequest(
    new Request("https://breakawaymars.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "live-smoke" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
    { BREAKAWAY_RPC_URL: process.env.BREAKAWAY_RPC_URL || "https://sepolia.base.org" },
  );
  const body = (await res.json()) as {
    result?: { isError?: boolean; structuredContent?: Record<string, unknown> };
    error?: { message: string };
  };
  if (body.error) throw new Error(body.error.message);
  if (body.result?.isError) throw new Error(JSON.stringify(body.result.structuredContent));
  return body.result?.structuredContent ?? {};
}

describe.skipIf(!live)("live Base Sepolia smoke", () => {
  it("answers all seven tools", async () => {
    if (!(await rpcAvailable())) {
      console.warn("Skipping live smoke: Base Sepolia RPC is unreachable");
      return;
    }
    const tile0 = await callTool("get_tile", { tileId: 0 });
    expect(tile0.ok).toBe(true);
    expect(tile0.chainId).toBe(84532);
    expect(tile0.isPentagon).toBe(true);
    expect(tile0.state).toBe("Unminted");

    const tile60 = await callTool("get_tile", { tileId: 60 });
    expect(tile60.state).toBe("Registered");
    expect(tile60.holder).toBeTruthy();

    const far = await callTool("get_tile", { tileId: 6000 });
    expect(far.ok).toBe(true);
    expect(far.tileId).toBe(6000);

    const found = await callTool("find_tiles", { neighborOf: 60, maxHops: 8, limit: 10 });
    expect(found.ok).toBe(true);
    expect(Array.isArray(found.tiles)).toBe(true);

    const auction = await callTool("get_auction", { tileId: 12 });
    expect(auction.ok).toBe(true);
    expect(auction.reserveWei).toBeTruthy();

    const open = await callTool("list_open_auctions");
    expect(open.ok).toBe(true);
    expect(Array.isArray(open.auctions)).toBe(true);

    const charter = await callTool("get_charter", { tileId: 60 });
    expect(charter.ok).toBe(true);
    expect(charter.hasLiveCharter).toBe(true);

    const rules = await callTool("explain_rules", { topic: "bidding" });
    expect(String(rules.text)).toMatch(/auction/i);

    const status = await callTool("get_protocol_status");
    expect(status.chainId).toBe(84532);
    expect(status.readOnly).toBe(true);
    expect(status.distancesSealed).toBe(false);
    expect((status.contracts as { TileRegistry: string }).TileRegistry.toLowerCase()).toBe(
      "0xe72019d2fdfef899c11601b52ce26873ae665de1",
    );
  }, 120_000);
});
