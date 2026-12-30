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

function readerFromEnv(env: Env): RegistryReader {
  const url = ReadOnlyRpc.defaultUrl(env.BREAKAWAY_RPC_URL);
  const rpc = new ReadOnlyRpc(url, cache);
  rpc.beginRequest();
  return new RegistryReader(rpc);
}

async function readBody(req: Request): Promise<ArrayBuffer | null> {
  const declared = req.headers.get("content-length");
  if (declared && Number(declared) > MAX_BODY_BYTES) return null;
  if (!req.body) return new ArrayBuffer(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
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
    return json(
      { jsonrpc: "2.0", id: null, error: { code: -32000, message: "POST JSON-RPC to /mcp" } },
      405,
      { Allow: "POST, OPTIONS" },
    );
  }
  const raw = await readBody(req);
  if (raw === null) {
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
    const reader = injected ?? readerFromEnv(env);
    const result = await handleMcpBody(reader, body);
    if (result === null) return new Response(null, { status: 202, headers: corsHeaders() });
    return json(result, 200);
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Request failed" } }, 200);
  }
}

function json(data: unknown, status: number, extra: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders(), ...extra },
  });
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handleRequest(req, env);
  },
};
