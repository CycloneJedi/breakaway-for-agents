import { ALLOWED_RPC_METHODS, DEFAULT_RPC_URL, EXPECTED_CHAIN_ID, USER_AGENT } from "./constants";
import { TtlCache } from "./cache";

export type RpcTransport = (url: string, body: unknown) => Promise<unknown>;

export type ChainHead = {
  chainId: number;
  blockNumber: number;
  blockTime: number;
};

type JsonRpcSuccess = { jsonrpc: string; id: number; result: unknown };
type JsonRpcError = { jsonrpc: string; id: number; error: { code: number; message: string; data?: unknown } };

export class ReadOnlyRpc {
  private nextId = 1;
  chainChecked = false;
  private active = 0;
  private waiters: Array<() => void> = [];

  constructor(
    readonly url: string,
    private cache: TtlCache,
    private transport?: RpcTransport,
    private maxConcurrent = 4,
  ) {}

  static defaultUrl(envUrl?: string): string {
    const url = (envUrl && envUrl.trim()) || DEFAULT_RPC_URL;
    if (!/^https:\/\//i.test(url)) {
      throw new Error("RPC URL must be https");
    }
    return url;
  }

  async request(method: string, params: unknown[]): Promise<unknown> {
    if (!ALLOWED_RPC_METHODS.has(method)) {
      throw new Error(`RPC method ${method} is not allowed on this read-only server`);
    }
    const cacheKey = `${method}:${JSON.stringify(params)}`;
    const cached = this.cache.get<unknown>(cacheKey);
    if (cached !== undefined) return cached;
    const id = this.nextId++;
    const payload = { jsonrpc: "2.0", id, method, params };
    const body = await this.post(payload);
    const parsed = body as JsonRpcSuccess | JsonRpcError;
    if (parsed && typeof parsed === "object" && "error" in parsed && parsed.error) {
      throw new Error(`RPC error on ${method}: ${parsed.error.message}`);
    }
    const result = (parsed as JsonRpcSuccess).result;
    this.cache.set(cacheKey, result);
    return result;
  }

  async batch(calls: Array<{ method: string; params: unknown[] }>): Promise<unknown[]> {
    for (const call of calls) {
      if (!ALLOWED_RPC_METHODS.has(call.method)) {
        throw new Error(`RPC method ${call.method} is not allowed on this read-only server`);
      }
    }
    const pending: Array<{ index: number; method: string; params: unknown[]; cacheKey: string }> = [];
    const results: unknown[] = new Array(calls.length);
    calls.forEach((call, index) => {
      const cacheKey = `${call.method}:${JSON.stringify(call.params)}`;
      const cached = this.cache.get<unknown>(cacheKey);
      if (cached !== undefined) results[index] = cached;
      else pending.push({ index, ...call, cacheKey });
    });
    if (pending.length === 0) return results;
    const payload = pending.map((call) => ({
      jsonrpc: "2.0",
      id: this.nextId++,
      method: call.method,
      params: call.params,
    }));
    const body = await this.post(payload.length === 1 ? payload[0] : payload);
    const rows = Array.isArray(body) ? body : [body];
    const byId = new Map<number, JsonRpcSuccess | JsonRpcError>();
    for (const row of rows as Array<JsonRpcSuccess | JsonRpcError>) {
      byId.set(row.id, row);
    }
    pending.forEach((call, i) => {
      const row = byId.get(payload[i].id) ?? (rows[i] as JsonRpcSuccess | JsonRpcError);
      if (row && typeof row === "object" && "error" in row && row.error) {
        throw new Error(`RPC error on ${call.method}: ${row.error.message}`);
      }
      const result = (row as JsonRpcSuccess).result;
      this.cache.set(call.cacheKey, result);
      results[call.index] = result;
    });
    return results;
  }

  async ethCall(to: string, data: string): Promise<string> {
    const result = await this.request("eth_call", [{ to, data }, "latest"]);
    return String(result ?? "0x");
  }

  async ethCallMany(calls: Array<{ to: string; data: string }>): Promise<string[]> {
    const results = await this.batch(calls.map((c) => ({ method: "eth_call", params: [{ to: c.to, data: c.data }, "latest"] })));
    return results.map((r) => String(r ?? "0x"));
  }

  async head(): Promise<ChainHead> {
    const cached = this.cache.get<ChainHead>("chain-head");
    if (cached) return cached;
    const [chainHex, block] = await this.batch([
      { method: "eth_chainId", params: [] },
      { method: "eth_getBlockByNumber", params: ["latest", false] },
    ]);
    const chainId = Number(BigInt(String(chainHex)));
    if (chainId !== EXPECTED_CHAIN_ID) {
      throw new Error(`RPC reported chain id ${chainId}, expected Base Sepolia (${EXPECTED_CHAIN_ID})`);
    }
    this.chainChecked = true;
    const blockObj = block as { number: string; timestamp: string };
    const head: ChainHead = {
      chainId,
      blockNumber: Number(BigInt(blockObj.number)),
      blockTime: Number(BigInt(blockObj.timestamp)),
    };
    this.cache.set("chain-head", head);
    return head;
  }

  private async post(payload: unknown): Promise<unknown> {
    await this.acquire();
    try {
      let lastError: Error | undefined;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const body = await this.postOnce(payload);
          const err = rpcErrorMessage(body);
          if (err && /limit|429|too many/i.test(err) && attempt < 4) {
            await sleep(250 * 2 ** attempt);
            continue;
          }
          return body;
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));
          if (attempt < 4 && /HTTP 429|HTTP 503|limit/i.test(lastError.message)) {
            await sleep(250 * 2 ** attempt);
            continue;
          }
          throw lastError;
        }
      }
      throw lastError ?? new Error("RPC retry failed");
    } finally {
      this.release();
    }
  }

  private async postOnce(payload: unknown): Promise<unknown> {
    if (this.transport) return this.transport(this.url, payload);
    const res = await fetch(this.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": USER_AGENT,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`RPC HTTP ${res.status}`);
    }
    return res.json();
  }

  private async acquire(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.active++;
  }

  private release(): void {
    this.active--;
    const next = this.waiters.shift();
    if (next) next();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function rpcErrorMessage(body: unknown): string | null {
  if (Array.isArray(body)) {
    for (const row of body) {
      const msg = rpcErrorMessage(row);
      if (msg) return msg;
    }
    return null;
  }
  if (body && typeof body === "object" && "error" in body) {
    const err = (body as { error?: { message?: string } }).error;
    return err?.message ?? "RPC error";
  }
  return null;
}
