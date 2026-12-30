import {
  CACHE_TTL_MS,
  MAX_BODY_BYTES,
  RATE_LIMIT_MAX,
  RATE_LIMIT_WINDOW_MS,
  SERVER_NAME,
  SERVER_VERSION,
  STATUS_NOTE,
} from "./constants";
import { RateLimiter, TtlCache } from "./cache";
import { RegistryReader } from "./chain";
import { handleMcpBody, mcpBatchSize } from "./mcp";
import { ReadOnlyRpc } from "./rpc";

export type Env = {
  BREAKAWAY_RPC_URL?: string;
};

const cache = new TtlCache(CACHE_TTL_MS);
const limiter = new RateLimiter(RATE_LIMIT_WINDOW_MS, RATE_LIMIT_MAX);
let sharedReader: RegistryReader | undefined;
let sharedRpc: ReadOnlyRpc | undefined;
let sharedRpcUrl: string | undefined;

function corsHeaders(): HeadersInit {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, accept, mcp-session-id, mcp-protocol-version",
    "access-control-expose-headers": "mcp-session-id",
  };
}

function clientKey(req: Request): string {
  return req.headers.get("cf-connecting-ip") || "local";
}

function readerFromEnv(env: Env): { reader: RegistryReader; rpc: ReadOnlyRpc } {
  const url = ReadOnlyRpc.defaultUrl(env.BREAKAWAY_RPC_URL);
  if (!sharedReader || !sharedRpc || sharedRpcUrl !== url) {
    sharedRpcUrl = url;
    sharedRpc = new ReadOnlyRpc(url, cache);
    sharedReader = new RegistryReader(sharedRpc);
  }
  return { reader: sharedReader, rpc: sharedRpc };
}

export async function handleRequest(req: Request, env: Env, injected?: RegistryReader): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (url.pathname === "/") {
    return new Response(
      [
        "Breakaway MCP (read-only)",
        "",
        STATUS_NOTE,
        "POST JSON-RPC to /mcp.",
        "This server never prepares, signs, or sends transactions.",
        "Rate limiting keys on the Cloudflare connecting IP. Entries stay in memory only. Idle entries are removed on later requests.",
      ].join("\n"),
      { status: 200, headers: { "content-type": "text/plain; charset=utf-8", ...corsHeaders() } },
    );
  }
  if (url.pathname !== "/mcp") {
    return json({ ok: false, error: "Not found" }, 404);
  }
  if (req.method !== "POST") {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "POST JSON-RPC to /mcp" } }, 405);
  }
  const raw = await req.arrayBuffer();
  if (raw.byteLength > MAX_BODY_BYTES) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, 413);
  }
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  const cost = mcpBatchSize(body);
  if (!limiter.allow(clientKey(req), cost)) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Rate limit exceeded. Try again shortly." } }, 429);
  }
  try {
    let reader = injected;
    if (!reader) {
      const shared = readerFromEnv(env);
      shared.rpc.beginRequest();
      reader = shared.reader;
    }
    const result = await handleMcpBody(reader, body);
    if (result === null) return new Response(null, { status: 202, headers: corsHeaders() });
    return json(result, 200);
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Request failed" } }, 200);
  }
}

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders() },
  });
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handleRequest(req, env);
  },
};
