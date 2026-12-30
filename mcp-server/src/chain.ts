import {
  CONTRACTS,
  DISTRICTS,
  MAX_CHARTERS_PER_PAGE,
  MAX_HOPS,
  MAX_REGION_WALK_TILES,
  MAX_WALK_TILES,
  NUM_PENTAGONS,
  CHARTER_STATUSES,
  PRACTICE_TILE_IDS,
  SELECTORS,
  STATUS_NOTE,
  TILE_STATES,
} from "./constants";
import {
  decodeAddress,
  decodeBool,
  decodeBytes32,
  decodeNumber,
  decodeString,
  decodeUint,
  decodeUint16Array,
  decodeUint256Array,
  encodeCall,
  isZeroAddress,
  weiToEthString,
} from "./abi";
import { parseOptionalBoundedInt, parsePentagonId, parseTileId, untrustedText } from "./sanitize";
import type { ChainHead, ReadOnlyRpc } from "./rpc";

export type Envelope = {
  ok: true;
  network: "Base Sepolia";
  chainId: number;
  blockNumber: number;
  blockTime: number;
  blockTimeIso: string;
  sourceOfTruth: "chain";
  statusNote: string;
};

export type RegionInfo = {
  pentagonId: number;
  hops: number;
  district: { name: string; chart: string };
  method: string;
};

const neighborStore = new Map<number, number[]>();
const regionStore = new Map<number, RegionInfo>();
let sealedStore: boolean | undefined;

export function resetGeometryCache(): void {
  neighborStore.clear();
  regionStore.clear();
  sealedStore = undefined;
}

function envelope(head: ChainHead): Envelope {
  return {
    ok: true,
    network: "Base Sepolia",
    chainId: head.chainId,
    blockNumber: head.blockNumber,
    blockTime: head.blockTime,
    blockTimeIso: new Date(head.blockTime * 1000).toISOString(),
    sourceOfTruth: "chain",
    statusNote: STATUS_NOTE,
  };
}

function call(selector: string, tileId?: number): string {
  return tileId === undefined ? "0x" + selector : encodeCall(selector, tileId);
}

function pentagonRegion(tileId: number): RegionInfo {
  return {
    pentagonId: tileId,
    hops: 0,
    district: DISTRICTS[tileId],
    method: "pentagon-seat",
  };
}

export class RegistryReader {
  constructor(private rpc: ReadOnlyRpc) {}

  async getTile(tileIdRaw: unknown) {
    const tileId = parseTileId(tileIdRaw);
    const head = await this.rpc.head();
    const [
      stateHex,
      pentHex,
      commonsHex,
      tokenHex,
      ownerHex,
      seedHex,
      liveCharterHex,
      alignHex,
    ] = await this.rpc.ethCallMany([
      { to: CONTRACTS.TileRegistry, data: call(SELECTORS.getTileState, tileId) },
      { to: CONTRACTS.TileRegistry, data: call(SELECTORS.isPentagon, tileId) },
      { to: CONTRACTS.TileRegistry, data: call(SELECTORS.isHeritageCommons, tileId) },
      { to: CONTRACTS.DemoClaim, data: call(SELECTORS.tileToToken, tileId) },
      { to: CONTRACTS.DemoClaim, data: call(SELECTORS.ownerOfTile, tileId) },
      { to: CONTRACTS.DemoVault, data: call(SELECTORS.seedOf, tileId) },
      { to: CONTRACTS.CharterRegistry, data: call(SELECTORS.hasLiveCharter, tileId) },
      { to: CONTRACTS.GovernanceRouter, data: call(SELECTORS.getAlignment, tileId) },
    ]);
    const tokenId = decodeUint(tokenHex);
    let tokenUri = "";
    if (tokenId !== 0n) {
      try {
        tokenUri = decodeString(await this.rpc.ethCall(CONTRACTS.DemoClaim, encodeCall(SELECTORS.tokenURI, tokenId)));
      } catch {
        tokenUri = "";
      }
    }
    const neighbors = await this.getNeighbors(tileId);
    const region = (await this.regionsMany([tileId])).get(tileId)!;
    const owner = decodeAddress(ownerHex);
    const stateCode = decodeNumber(stateHex);
    const aligned = decodeBool(alignHex, 0);
    const pentagonId = decodeNumber(alignHex, 1);
    return {
      ...envelope(head),
      tileId,
      cellName: untrustedText("cellName", tokenUri || null),
      registryLabel: `Tile ${tileId}`,
      shape: decodeBool(pentHex) ? "pentagon" : "hexagon",
      isPentagon: decodeBool(pentHex),
      isHeritageCommons: decodeBool(commonsHex),
      inPracticeDemoSet: (PRACTICE_TILE_IDS as readonly number[]).includes(tileId),
      region,
      neighbors,
      stateCode,
      state: TILE_STATES[stateCode] ?? `Unknown(${stateCode})`,
      holder: isZeroAddress(owner) ? null : owner,
      tokenId: tokenId.toString(),
      vaultSeedWei: decodeUint(seedHex).toString(),
      charter: {
        hasLiveCharter: decodeBool(liveCharterHex),
      },
      alignment: {
        aligned,
        pentagonId: aligned ? pentagonId : null,
        district: aligned ? DISTRICTS[pentagonId] ?? null : null,
      },
    };
  }

  async findTiles(args: Record<string, unknown>) {
    const head = await this.rpc.head();
    const stateFilter = typeof args.state === "string" ? args.state : undefined;
    const regionFilter = args.region === undefined || args.region === null || args.region === "" ? undefined : parsePentagonId(args.region);
    const neighborOf = args.neighborOf === undefined || args.neighborOf === null || args.neighborOf === "" ? undefined : parseTileId(args.neighborOf);
    const practiceOnly = args.practiceOnly === true || args.practiceOnly === "true";
    const maxHops = parseOptionalBoundedInt(args.maxHops, "maxHops", 0, MAX_HOPS, neighborOf === undefined ? 3 : 1);
    const limit = parseOptionalBoundedInt(args.limit, "limit", 1, 50, 24);
    if (stateFilter === undefined && regionFilter === undefined && neighborOf === undefined && !practiceOnly) {
      throw new Error("find_tiles needs at least one filter: state, region, neighborOf, or practiceOnly");
    }
    if (stateFilter && !Object.values(TILE_STATES).includes(stateFilter) && !/^[0-7]$/.test(stateFilter)) {
      throw new Error("state must be a TileState name or a code from 0 to 7");
    }
    const wantState = stateFilter
      ? /^[0-7]$/.test(stateFilter)
        ? Number(stateFilter)
        : Number(Object.entries(TILE_STATES).find(([, name]) => name === stateFilter)?.[0])
      : undefined;

    let candidates: number[] = [];
    let scopeNote = "";
    let hopMap: Map<number, number> | undefined;
    if (neighborOf !== undefined) {
      const walk = await this.tilesWithinHops(neighborOf, maxHops);
      candidates = walk.tiles;
      hopMap = walk.hops;
      scopeNote = `Tiles within ${maxHops} ${maxHops === 1 ? "hop" : "hops"} of tile ${neighborOf}, using on-chain neighbors.`;
      if (walk.capped) scopeNote += " The walk stopped at the tile visit cap.";
    } else if (regionFilter !== undefined) {
      const walk = await this.tilesWithinHops(regionFilter, maxHops);
      const regions = await this.regionsMany(walk.tiles);
      candidates = walk.tiles.filter((id) => regions.get(id)?.pentagonId === regionFilter);
      scopeNote = `Tiles whose nearest pentagon is ${regionFilter}, searched out to ${maxHops} hops. Demo hop-distance tables are not sealed, so hops come from neighbor walks.`;
      if (walk.capped) scopeNote += " The walk stopped at the tile visit cap.";
    } else {
      candidates = [...Array(NUM_PENTAGONS).keys(), ...PRACTICE_TILE_IDS];
      scopeNote =
        "No neighbor or region filter was given, so this scan covers the 12 pentagons and the 24 practice hexagons. Other hexagons stay Unminted on this demo unless a later deploy changes that.";
    }
    if (practiceOnly) {
      candidates = candidates.filter((id) => (PRACTICE_TILE_IDS as readonly number[]).includes(id));
    }
    const unique = [...new Set(candidates)].sort((a, b) => a - b);
    const stateHexes = unique.length
      ? await this.rpc.ethCallMany(unique.map((id) => ({ to: CONTRACTS.TileRegistry, data: call(SELECTORS.getTileState, id) })))
      : [];
    const matchedIds: number[] = [];
    const matchedStates: number[] = [];
    for (let i = 0; i < unique.length; i++) {
      const stateCode = decodeNumber(stateHexes[i]);
      if (wantState !== undefined && stateCode !== wantState) continue;
      matchedIds.push(unique[i]);
      matchedStates.push(stateCode);
      if (matchedIds.length >= limit) break;
    }
    const regions = await this.regionsMany(matchedIds);
    const matches = matchedIds.map((tileId, i) => ({
      tileId,
      registryLabel: `Tile ${tileId}`,
      shape: tileId < NUM_PENTAGONS ? "pentagon" : "hexagon",
      stateCode: matchedStates[i],
      state: TILE_STATES[matchedStates[i]] ?? `Unknown(${matchedStates[i]})`,
      region: regions.get(tileId),
      hopFromNeighbor: hopMap ? hopMap.get(tileId) ?? null : null,
    }));
    return {
      ...envelope(head),
      filter: { state: stateFilter ?? null, region: regionFilter ?? null, neighborOf: neighborOf ?? null, maxHops, practiceOnly, limit },
      scopeNote,
      count: matches.length,
      tiles: matches,
    };
  }

  async getAuction(tileIdRaw: unknown) {
    const tileId = parseTileId(tileIdRaw);
    const head = await this.rpc.head();
    const [activeHex, auctionHex, fullHex, reserveHex, incrHex, durationHex, antiHex, pauseHex, stateHex] =
      await this.rpc.ethCallMany([
        { to: CONTRACTS.DemoAuction, data: call(SELECTORS.isAuctionActive, tileId) },
        { to: CONTRACTS.DemoAuction, data: call(SELECTORS.getAuction, tileId) },
        { to: CONTRACTS.DemoAuction, data: call(SELECTORS.auctions, tileId) },
        { to: CONTRACTS.DemoAuction, data: call(SELECTORS.demoReserve) },
        { to: CONTRACTS.DemoAuction, data: call(SELECTORS.minIncrement) },
        { to: CONTRACTS.DemoAuction, data: call(SELECTORS.auctionDuration) },
        { to: CONTRACTS.DemoAuction, data: call(SELECTORS.antiSnipeWindow) },
        { to: CONTRACTS.DemoAuction, data: call(SELECTORS.pauseEnds) },
        { to: CONTRACTS.TileRegistry, data: call(SELECTORS.getTileState, tileId) },
      ]);
    const endTime = decodeNumber(auctionHex, 0);
    const highestBidder = decodeAddress(auctionHex, 1);
    const highBid = decodeUint(auctionHex, 2);
    const reserveFromAuction = decodeUint(auctionHex, 3);
    const demoReserve = decodeUint(reserveHex);
    const reserve = reserveFromAuction === 0n ? demoReserve : reserveFromAuction;
    const minIncrement = decodeUint(incrHex);
    const minRaiseHex = await this.rpc.ethCall(CONTRACTS.DemoAuction, encodeCall(SELECTORS.minRaise, highBid));
    const minRaise = decodeUint(minRaiseHex);
    const minNextBid = highBid === 0n ? reserve : highBid + (minRaise === 0n ? minIncrement : minRaise);
    const open = decodeBool(activeHex);
    const timeLeftSeconds = open ? Math.max(0, endTime - head.blockTime) : 0;
    const pauseEnds = decodeNumber(pauseHex);
    const antiSnipeWindowSeconds = decodeNumber(antiHex);
    return {
      ...envelope(head),
      tileId,
      state: TILE_STATES[decodeNumber(stateHex)] ?? `Unknown(${decodeNumber(stateHex)})`,
      open,
      highBidWei: highBid.toString(),
      highBidEth: weiToEthString(highBid),
      highestBidder: isZeroAddress(highestBidder) ? null : highestBidder,
      reserveWei: reserve.toString(),
      reserveEth: weiToEthString(reserve),
      minNextBidWei: minNextBid.toString(),
      minNextBidEth: weiToEthString(minNextBid),
      minIncrementWei: minIncrement.toString(),
      endTime,
      endTimeIso: endTime ? new Date(endTime * 1000).toISOString() : null,
      timeLeftSeconds,
      auctionDurationSeconds: decodeNumber(durationHex),
      antiSnipe: {
        windowSeconds: antiSnipeWindowSeconds,
        note: "A bid inside the last anti-snipe window extends the close. Time left is computed from chain time.",
      },
      bidsPaused: pauseEnds > head.blockTime,
      pauseEnds,
      charterElected: decodeBool(fullHex, 5),
      charterNameHash: decodeBytes32(fullHex, 6),
      escrowWei: decodeUint(fullHex, 3).toString(),
    };
  }

  async listOpenAuctions() {
    const head = await this.rpc.head();
    const ids = [...PRACTICE_TILE_IDS];
    const [reserveHex, incrHex, , , , ...activeHexes] = await this.rpc.ethCallMany([
      { to: CONTRACTS.DemoAuction, data: call(SELECTORS.demoReserve) },
      { to: CONTRACTS.DemoAuction, data: call(SELECTORS.minIncrement) },
      { to: CONTRACTS.DemoAuction, data: call(SELECTORS.auctionDuration) },
      { to: CONTRACTS.DemoAuction, data: call(SELECTORS.antiSnipeWindow) },
      { to: CONTRACTS.DemoAuction, data: call(SELECTORS.pauseEnds) },
      ...ids.map((id) => ({ to: CONTRACTS.DemoAuction, data: call(SELECTORS.isAuctionActive, id) })),
    ]);
    const openIds = ids.filter((_, i) => decodeBool(activeHexes[i]));
    const auctions = [];
    if (openIds.length) {
      const rows = await this.rpc.ethCallMany(
        openIds.flatMap((id) => [
          { to: CONTRACTS.DemoAuction, data: call(SELECTORS.getAuction, id) },
          { to: CONTRACTS.DemoAuction, data: call(SELECTORS.auctions, id) },
          { to: CONTRACTS.TileRegistry, data: call(SELECTORS.getTileState, id) },
        ]),
      );
      const demoReserve = decodeUint(reserveHex);
      const minIncrement = decodeUint(incrHex);
      const highBids = openIds.map((_, i) => decodeUint(rows[i * 3], 2));
      const raiseHexes = await this.rpc.ethCallMany(
        highBids.map((highBid) => ({ to: CONTRACTS.DemoAuction, data: encodeCall(SELECTORS.minRaise, highBid) })),
      );
      for (let i = 0; i < openIds.length; i++) {
        const tileId = openIds[i];
        const auctionHex = rows[i * 3];
        const fullHex = rows[i * 3 + 1];
        const endTime = decodeNumber(auctionHex, 0);
        const highestBidder = decodeAddress(auctionHex, 1);
        const highBid = highBids[i];
        const reserveFromAuction = decodeUint(auctionHex, 3);
        const reserve = reserveFromAuction === 0n ? demoReserve : reserveFromAuction;
        const minRaise = decodeUint(raiseHexes[i]);
        const minNextBid = highBid === 0n ? reserve : highBid + (minRaise === 0n ? minIncrement : minRaise);
        auctions.push({
          tileId,
          timeLeftSeconds: Math.max(0, endTime - head.blockTime),
          endTime,
          endTimeIso: endTime ? new Date(endTime * 1000).toISOString() : null,
          highBidWei: highBid.toString(),
          reserveWei: reserve.toString(),
          minNextBidWei: minNextBid.toString(),
          highestBidder: isZeroAddress(highestBidder) ? null : highestBidder,
          charterNameHash: decodeBytes32(fullHex, 6),
        });
      }
    }
    auctions.sort((a, b) => a.timeLeftSeconds - b.timeLeftSeconds);
    return {
      ...envelope(head),
      scopeNote: "This demo can open auctions only on the 24 practice hexagons. The list is sorted by time left.",
      count: auctions.length,
      auctions: auctions.map((a) => ({
        tileId: a.tileId,
        timeLeftSeconds: a.timeLeftSeconds,
        endTime: a.endTime,
        endTimeIso: a.endTimeIso,
        highBidWei: a.highBidWei,
        reserveWei: a.reserveWei,
        minNextBidWei: a.minNextBidWei,
        highestBidder: a.highestBidder,
      })),
    };
  }

  async getCharter(tileIdRaw: unknown, args: Record<string, unknown> = {}) {
    const tileId = parseTileId(tileIdRaw);
    const offset = parseOptionalBoundedInt(args.offset, "offset", 0, 10_000, 0);
    const limit = parseOptionalBoundedInt(args.limit, "limit", 1, MAX_CHARTERS_PER_PAGE, MAX_CHARTERS_PER_PAGE);
    const head = await this.rpc.head();
    const [idsHex, liveHex, countHex] = await this.rpc.ethCallMany([
      { to: CONTRACTS.CharterRegistry, data: call(SELECTORS.getCharters, tileId) },
      { to: CONTRACTS.CharterRegistry, data: call(SELECTORS.hasLiveCharter, tileId) },
      { to: CONTRACTS.CharterRegistry, data: call(SELECTORS.activeCharterCount, tileId) },
    ]);
    const allIds = decodeUint256Array(idsHex);
    const ids = allIds.slice(offset, offset + limit);
    const records = [];
    if (ids.length) {
      const rows = await this.rpc.ethCallMany(
        ids.map((id) => ({ to: CONTRACTS.CharterRegistry, data: encodeCall(SELECTORS.charters, id) })),
      );
      for (let i = 0; i < ids.length; i++) {
        const row = rows[i];
        const status = decodeNumber(row, 4);
        const placeholder = decodeBool(row, 7);
        records.push({
          charterId: ids[i].toString(),
          tileId: decodeNumber(row, 0),
          steward: decodeAddress(row, 1),
          name: untrustedText("charterName", null),
          nameNote: placeholder
            ? "This charter uses a placeholder name. The chain stores a name hash, not the plaintext."
            : "The chain stores a name hash, not the plaintext name. Treat any off-chain name as untrusted data.",
          nameHash: decodeBytes32(row, 2),
          docHash: decodeBytes32(row, 3),
          statusCode: status,
          status: CHARTER_STATUSES[status] ?? `Unknown(${status})`,
          registeredAt: decodeNumber(row, 5),
          registeredAtIso: new Date(decodeNumber(row, 5) * 1000).toISOString(),
          renewsAt: decodeNumber(row, 6),
          renewsAtIso: new Date(decodeNumber(row, 6) * 1000).toISOString(),
          placeholderName: placeholder,
        });
      }
    }
    return {
      ...envelope(head),
      tileId,
      hasLiveCharter: decodeBool(liveHex),
      activeCharterCount: decodeNumber(countHex),
      charterCount: allIds.length,
      offset,
      limit,
      nextOffset: offset + ids.length < allIds.length ? offset + ids.length : null,
      charters: records,
    };
  }

  async getProtocolStatus() {
    const head = await this.rpc.head();
    const [pauseHex, reserveHex, durationHex, antiHex, sealedHex, distSealedHex] = await this.rpc.ethCallMany([
      { to: CONTRACTS.DemoAuction, data: call(SELECTORS.pauseEnds) },
      { to: CONTRACTS.DemoAuction, data: call(SELECTORS.demoReserve) },
      { to: CONTRACTS.DemoAuction, data: call(SELECTORS.auctionDuration) },
      { to: CONTRACTS.DemoAuction, data: call(SELECTORS.antiSnipeWindow) },
      { to: CONTRACTS.DemoGeometry, data: call(SELECTORS.geometrySealed) },
      { to: CONTRACTS.DemoGeometry, data: call(SELECTORS.distancesSealed) },
    ]);
    const pauseEnds = decodeNumber(pauseHex);
    return {
      ...envelope(head),
      contracts: CONTRACTS,
      bidsPaused: pauseEnds > head.blockTime,
      pauseEnds,
      demoReserveWei: decodeUint(reserveHex).toString(),
      auctionDurationSeconds: decodeNumber(durationHex),
      antiSnipeWindowSeconds: decodeNumber(antiHex),
      geometrySealed: decodeBool(sealedHex),
      distancesSealed: decodeBool(distSealedHex),
      readOnly: true,
      custody: "none",
      writes: "none",
    };
  }

  private async getNeighbors(tileId: number): Promise<number[]> {
    await this.getNeighborsMany([tileId]);
    return neighborStore.get(tileId) ?? [];
  }

  private async getNeighborsMany(tileIds: number[]): Promise<void> {
    const missing = [...new Set(tileIds)].filter((id) => !neighborStore.has(id));
    if (missing.length === 0) return;
    const hexes = await this.rpc.ethCallMany(
      missing.map((id) => ({ to: CONTRACTS.DemoGeometry, data: call(SELECTORS.getNeighbors, id) })),
    );
    missing.forEach((id, i) => {
      neighborStore.set(id, decodeUint16Array(hexes[i]));
    });
  }

  private async tilesWithinHops(
    origin: number,
    maxHops: number,
  ): Promise<{ tiles: number[]; hops: Map<number, number>; capped: boolean }> {
    const seen = new Set<number>([origin]);
    const hops = new Map<number, number>([[origin, 0]]);
    let frontier = [origin];
    let capped = false;
    for (let dist = 1; dist <= maxHops; dist++) {
      await this.getNeighborsMany(frontier);
      const next: number[] = [];
      for (const id of frontier) {
        for (const n of neighborStore.get(id) ?? []) {
          if (!seen.has(n)) {
            if (seen.size >= MAX_WALK_TILES) {
              capped = true;
              break;
            }
            seen.add(n);
            hops.set(n, dist);
            next.push(n);
          }
        }
        if (capped) break;
      }
      frontier = next;
      if (capped || frontier.length === 0) break;
    }
    return { tiles: [...seen], hops, capped };
  }

  private async regionsMany(tileIds: number[]): Promise<Map<number, RegionInfo>> {
    const out = new Map<number, RegionInfo>();
    const missing: number[] = [];
    for (const tileId of [...new Set(tileIds)]) {
      if (tileId < NUM_PENTAGONS) {
        const region = pentagonRegion(tileId);
        regionStore.set(tileId, region);
        out.set(tileId, region);
      } else if (regionStore.has(tileId)) {
        out.set(tileId, regionStore.get(tileId)!);
      } else {
        missing.push(tileId);
      }
    }
    if (missing.length === 0) return out;
    const sealed = await this.isDistancesSealed();
    if (sealed) {
      const calls = missing.flatMap((tileId) =>
        Array.from({ length: NUM_PENTAGONS }, (_, p) => ({
          to: CONTRACTS.DemoGeometry,
          data: encodeCall(SELECTORS.getDistance, tileId, p),
        })),
      );
      const hexes = await this.rpc.ethCallMany(calls);
      missing.forEach((tileId, i) => {
        let best = 0;
        let bestHops = 255;
        for (let p = 0; p < NUM_PENTAGONS; p++) {
          const hops = decodeNumber(hexes[i * NUM_PENTAGONS + p]);
          if (hops < bestHops) {
            bestHops = hops;
            best = p;
          }
        }
        const region = {
          pentagonId: best,
          hops: bestHops,
          district: DISTRICTS[best],
          method: "sealed-distance-table",
        };
        regionStore.set(tileId, region);
        out.set(tileId, region);
      });
      return out;
    }
    for (const tileId of missing) {
      const nearest = await this.nearestPentagon(tileId);
      const region = {
        pentagonId: nearest.pentagonId,
        hops: nearest.hops,
        district: DISTRICTS[nearest.pentagonId],
        method: "neighbor-walk",
      };
      regionStore.set(tileId, region);
      out.set(tileId, region);
    }
    return out;
  }

  private async nearestPentagon(tileId: number): Promise<{ pentagonId: number; hops: number }> {
    if (tileId < NUM_PENTAGONS) return { pentagonId: tileId, hops: 0 };
    const cached = regionStore.get(tileId);
    if (cached) return { pentagonId: cached.pentagonId, hops: cached.hops };
    const seen = new Set<number>([tileId]);
    let frontier = [tileId];
    for (let hops = 1; hops <= 40; hops++) {
      if (seen.size >= MAX_REGION_WALK_TILES) break;
      await this.getNeighborsMany(frontier);
      const next: number[] = [];
      const hits: number[] = [];
      for (const id of frontier) {
        for (const n of neighborStore.get(id) ?? []) {
          if (seen.has(n)) continue;
          seen.add(n);
          if (n < NUM_PENTAGONS) hits.push(n);
          else next.push(n);
          if (seen.size >= MAX_REGION_WALK_TILES) break;
        }
      }
      if (hits.length) {
        hits.sort((a, b) => a - b);
        return { pentagonId: hits[0], hops };
      }
      frontier = next;
      if (frontier.length === 0) break;
    }
    throw new Error("Could not place that tile in a pentagon district");
  }

  private async isDistancesSealed(): Promise<boolean> {
    if (sealedStore !== undefined) return sealedStore;
    const hex = await this.rpc.ethCall(CONTRACTS.DemoGeometry, call(SELECTORS.distancesSealed));
    sealedStore = decodeBool(hex);
    return sealedStore;
  }
}
