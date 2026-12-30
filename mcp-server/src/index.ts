import { CACHE_TTL_MS, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS, SERVER_NAME, SERVER_VERSION, STATUS_NOTE } from "./constants";
import { RateLimiter, TtlCache } from "./cache";
import { RegistryReader } from "./chain";
import { handleMcpBody } from "./mcp";
import { ReadOnlyRpc } from "./rpc";

export type Env = {
  BREAKAWAY_RPC_URL?: string;
};

const cache = new TtlCache(CACHE_TTL_MS);
const limiter = new RateLimiter(RATE_LIMIT_WINDOW_MS, RATE_LIMIT_MAX);
let sharedReader: RegistryReader | undefined;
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
  return req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "local";
}

function readerFromEnv(env: Env): RegistryReader {
  const url = ReadOnlyRpc.defaultUrl(env.BREAKAWAY_RPC_URL);
  if (!sharedReader || sharedRpcUrl !== url) {
    sharedRpcUrl = url;
    sharedReader = new RegistryReader(new ReadOnlyRpc(url, cache));
  }
  return sharedReader;
}

export async function handleRequest(req: Request, env: Env, injected?: RegistryReader): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (!limiter.allow(clientKey(req))) {
    return json({ ok: false, error: "Rate limit exceeded. Try again shortly." }, 429);
  }
  if (url.pathname === "/" || url.pathname === "/mcp" && req.method === "GET") {
    if (url.pathname === "/mcp" && req.method === "GET") {
      return json({
        name: SERVER_NAME,
        version: SERVER_VERSION,
        transport: "streamable-http",
        endpoint: "/mcp",
        readOnly: true,
        statusNote: STATUS_NOTE,
      }, 200);
    }
    return new Response(
      [
        "Breakaway MCP (read-only)",
        "",
        STATUS_NOTE,
        "POST JSON-RPC to /mcp.",
        "This server never prepares, signs, or sends transactions.",
        "Rate limiting keeps client IPs in memory only, briefly.",
      ].join("\n"),
      { status: 200, headers: { "content-type": "text/plain; charset=utf-8", ...corsHeaders() } },
    );
  }
  if (url.pathname !== "/mcp") {
    return json({ ok: false, error: "Not found" }, 404);
  }
  if (req.method !== "POST") {
    return json({ ok: false, error: "POST JSON-RPC to /mcp" }, 405);
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  try {
    const reader = injected ?? readerFromEnv(env);
    const result = await handleMcpBody(reader, body);
    if (result === null) return new Response(null, { status: 202, headers: corsHeaders() });
    return json(result, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return json({ ok: false, error: message }, 502);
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
