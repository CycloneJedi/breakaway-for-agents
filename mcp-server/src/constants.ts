export const SERVER_NAME = "breakaway-mcp";
export const SERVER_VERSION = "0.1.0";
export const PROTOCOL_VERSION = "2025-03-26";
export const USER_AGENT =
  "Breakaway-MCP/0.1 (read-only; +https://github.com/CycloneJedi/breakaway-for-agents)";
export const DEFAULT_RPC_URL = "https://sepolia.base.org";
export const EXPECTED_CHAIN_ID = 84532;
export const MAX_TILE_ID = 6251;
export const NUM_PENTAGONS = 12;
export const CACHE_TTL_MS = 8_000;
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX = 60;
export const MAX_FIND_RESULTS = 50;
export const MAX_HOPS = 8;
export const MAX_JSONRPC_BATCH = 8;
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_UPSTREAM_CALLS = 48;
export const MAX_WALK_TILES = 120;
export const MAX_REGION_WALK_TILES = 1500;
export const MAX_CHARTERS_PER_PAGE = 50;
export const RPC_TIMEOUT_MS = 8_000;
export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";

export const TILE_STATES: Record<number, string> = {
  0: "Unminted",
  1: "Eligible",
  2: "InAuction",
  3: "Minted",
  4: "Registered",
  5: "Delinquent",
  6: "Burned",
  7: "Merged",
};

export const CHARTER_STATUSES: Record<number, string> = {
  0: "Active",
  1: "Suspended",
  2: "WoundDown",
  3: "ForceWoundDown",
};

export const PRACTICE_TILE_IDS = [
  12, 35, 36, 60, 358, 359, 360, 383, 407, 683, 684, 707, 731, 1007, 1008, 1031,
  1055, 1331, 1355, 1631, 1632, 1655, 1679, 1955,
] as const;

export const CONTRACTS = {
  TileRegistry: "0xe72019d2FDfef899C11601B52Ce26873ae665de1",
  DemoClaim: "0xcf61DC36Eca2b1CaDa16A0F567bD71dD3573f86f",
  DemoVault: "0xac687bd62aF6181408e07FDaCC04b69a88ba14D6",
  DemoAuction: "0x69edff8768481C3Cc1a37fe109900D5D63f9ad98",
  DemoRegistration: "0x74B9C8e3Fac7810D4d8073a7CAa676A4bB239B23",
  DemoScheduler: "0xB03CA1567807c9f505B7a254259dFF616625331a",
  CharterRegistry: "0x4A5acd024344Db2f02d6C33961Ff1e75d0bcaDfa",
  GovernanceRouter: "0x741adF1e2288C3f2C8910B39B7FDCdc24BD9169f",
  DemoTreasury: "0x030b3834397867b9ff8d550c9d5a4f11fe0260b4",
  SanctionsOracle: "0xe8fc9c4275e08754ad5f95217f977ab3d9319bc3",
  DemoGeometry: "0x2c2d240108fb0b10308ae23e57e49faaf08f61aa",
  workAttestor: "0x48f43a5D14520912a7511a6d35ADaC44069Ab7D5",
} as const;

export type ContractName = keyof typeof CONTRACTS;

export const SELECTORS = {
  getTileState: "1315a953",
  isPentagon: "885739b7",
  isHeritageCommons: "147a702d",
  tileToToken: "c78f74ef",
  ownerOfTile: "e41f5a46",
  tokenURI: "c87b56dd",
  seedOf: "98988f67",
  getAuction: "79d9d32f",
  auctions: "425a15f7",
  isAuctionActive: "b1aab9a6",
  minIncrement: "8afcb14d",
  minRaise: "39f01797",
  demoReserve: "70aa89e3",
  auctionDuration: "a271e525",
  antiSnipeWindow: "debe3c1d",
  pauseEnds: "575477c0",
  recordingFeeBps: "7402bd8a",
  getCharters: "08b4fac4",
  charters: "d27211a6",
  hasLiveCharter: "1fbfd024",
  activeCharterCount: "ff99a2e0",
  getAlignment: "8af3e0bf",
  getNeighbors: "445de92d",
  getDistance: "c4f8c27e",
  distancesSealed: "992d02c3",
  geometrySealed: "631f9852",
} as const;

export const DISTRICTS: Record<number, { name: string; chart: string }> = {
  0: { name: "Pentagon 01", chart: "MC-02 Diacria" },
  1: { name: "Pentagon 02", chart: "MC-06 Casius" },
  2: { name: "Pentagon 03", chart: "MC-15 Elysium" },
  3: { name: "Pentagon 04", chart: "MC-05 Ismenius Lacus" },
  4: { name: "Pentagon 05", chart: "MC-03 Arcadia" },
  5: { name: "Pentagon 06", chart: "MC-08 Amazonis" },
  6: { name: "Pentagon 07", chart: "MC-12 Arabia" },
  7: { name: "Pentagon 08", chart: "MC-28 Hellas" },
  8: { name: "Pentagon 09", chart: "MC-24 Phaethontis" },
  9: { name: "Pentagon 10", chart: "MC-25 Thaumasia" },
  10: { name: "Pentagon 11", chart: "MC-11 Oxia Palus" },
  11: { name: "Pentagon 12", chart: "MC-27 Noachis" },
};

export const STATUS_NOTE =
  "Test network only (Base Sepolia, chain id 84532). Not launched. Not audited. Not legal land title. The chain is the source of truth.";

export const ALLOWED_RPC_METHODS = new Set([
  "eth_call",
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
]);
