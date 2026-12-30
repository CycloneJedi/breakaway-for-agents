import { explainRules } from "./rules";
import type { RegistryReader } from "./chain";

export const TOOL_NAMES = [
  "get_tile",
  "find_tiles",
  "get_auction",
  "list_open_auctions",
  "get_charter",
  "explain_rules",
  "get_protocol_status",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export const TOOL_DEFS = [
  {
    name: "get_tile",
    description:
      "Read one Mars tile from the Base Sepolia registry: shape, region, state, holder, charter flag, and alignment. Read-only.",
    inputSchema: {
      type: "object",
      properties: { tileId: { type: "integer", minimum: 0, maximum: 6251, description: "Tile id. 0 to 11 are pentagon seats. 12 to 6251 are hexagons." } },
      required: ["tileId"],
    },
  },
  {
    name: "find_tiles",
    description:
      "Find tiles by state, pentagon region, or neighbor hops on the 6,252-cell geometry. Read-only. Needs at least one filter.",
    inputSchema: {
      type: "object",
      properties: {
        state: { type: "string", description: "TileState name or code 0 to 7." },
        region: { type: "integer", minimum: 0, maximum: 11, description: "Pentagon district id 0 to 11." },
        neighborOf: { type: "integer", minimum: 0, maximum: 6251 },
        maxHops: { type: "integer", minimum: 0, maximum: 8 },
        practiceOnly: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "get_auction",
    description:
      "Read the auction for one tile: open flag, high bid, reserve, minimum next bid, end time, time left, and anti-snipe window. Read-only.",
    inputSchema: {
      type: "object",
      properties: { tileId: { type: "integer", minimum: 0, maximum: 6251 } },
      required: ["tileId"],
    },
  },
  {
    name: "list_open_auctions",
    description: "List open practice-tile auctions sorted by time left. Read-only.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_charter",
    description:
      "Read charter records for a tile: steward, name hash, term, renewal time, and status. Plaintext names are not stored on chain. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        tileId: { type: "integer", minimum: 0, maximum: 6251 },
        offset: { type: "integer", minimum: 0, maximum: 10000 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["tileId"],
    },
  },
  {
    name: "explain_rules",
    description:
      "Read-only. Not audited. Return fixed plain-language rule text on bidding, refunds, release, charters, dissolution, royalties, the not-audited disclosure, and no protocol token.",
    inputSchema: {
      type: "object",
      properties: { topic: { type: "string", description: "overview, bidding, refunds, release, charters, dissolution, royalties, audit, or token." } },
    },
  },
  {
    name: "get_protocol_status",
    description: "Read chain id, pinned contract addresses, bid pause state, and the latest block. Read-only.",
    inputSchema: { type: "object", properties: {} },
  },
];

export async function callTool(reader: RegistryReader, name: string, args: Record<string, unknown> | undefined) {
  const a = args ?? {};
  switch (name) {
    case "get_tile":
      return reader.getTile(a.tileId);
    case "find_tiles":
      return reader.findTiles(a);
    case "get_auction":
      return reader.getAuction(a.tileId);
    case "list_open_auctions":
      return reader.listOpenAuctions();
    case "get_charter":
      return reader.getCharter(a.tileId, a);
    case "explain_rules":
      return { ok: true, ...explainRules(a.topic), statusNote: "Rule text only. Not investment advice. Not audited." };
    case "get_protocol_status":
      return reader.getProtocolStatus();
    default:
      throw new Error("Unknown tool. This server is read-only and has no write tools.");
  }
}
