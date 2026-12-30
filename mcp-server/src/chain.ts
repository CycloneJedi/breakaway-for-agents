import {
  CONTRACTS,
  DISTRICTS,
  MAX_HOPS,
  NUM_PENTAGONS,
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
import { parsePentagonId, parseTileId, untrustedText } from "./sanitize";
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

export class RegistryReader {
  private neighbors = new Map<number, number[]>();
  private distancesSealed: boolean | undefined;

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
    const region = await this.regionOf(tileId);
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
    let maxHops = args.maxHops === undefined || args.maxHops === null || args.maxHops === "" ? (neighborOf === undefined ? 3 : 1) : Number(args.maxHops);
    if (!Number.isInteger(maxHops) || maxHops < 0 || maxHops > MAX_HOPS) {
      throw new Error(`maxHops must be an integer from 0 to ${MAX_HOPS}`);
    }
    let limit = args.limit === undefined || args.limit === null || args.limit === "" ? 24 : Number(args.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new Error("limit must be an integer from 1 to 50");
    }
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
    if (neighborOf !== undefined) {
      candidates = await this.tilesWithinHops(neighborOf, maxHops);
      scopeNote = `Tiles within ${maxHops} ${maxHops === 1 ? "hop" : "hops"} of tile ${neighborOf}, using on-chain neighbors.`;
    } else if (regionFilter !== undefined) {
      candidates = await this.tilesWithinHops(regionFilter, maxHops);
      const kept: number[] = [];
      for (const id of candidates) {
        const region = await this.regionOf(id);
        if (region.pentagonId === regionFilter) kept.push(id);
      }
      candidates = kept;
      scopeNote = `Tiles whose nearest pentagon is ${regionFilter}, searched out to ${maxHops} hops. Demo hop-distance tables are not sealed, so hops come from neighbor walks.`;
    } else {
      candidates = [...Array(NUM_PENTAGONS).keys(), ...PRACTICE_TILE_IDS];
      scopeNote =
        "No neighbor or region filter was given, so this scan covers the 12 pentagons and the 24 practice hexagons. Other hexagons stay Unminted on this demo unless a later deploy changes that.";
    }
    if (practiceOnly) {
      candidates = candidates.filter((id) => (PRACTICE_TILE_IDS as readonly number[]).includes(id));
    }
    const unique = [...new Set(candidates)].sort((a, b) => a - b);
    const stateHexes = await this.rpc.ethCallMany(
      unique.map((id) => ({ to: CONTRACTS.TileRegistry, data: call(SELECTORS.getTileState, id) })),
    );
    const matches = [];
    for (let i = 0; i < unique.length; i++) {
      const tileId = unique[i];
      const stateCode = decodeNumber(stateHexes[i]);
      if (wantState !== undefined && stateCode !== wantState) continue;
      const region = await this.regionOf(tileId);
      matches.push({
        tileId,
        registryLabel: `Tile ${tileId}`,
        shape: tileId < NUM_PENTAGONS ? "pentagon" : "hexagon",
        stateCode,
        state: TILE_STATES[stateCode] ?? `Unknown(${stateCode})`,
        region,
        hopFromNeighbor: neighborOf === undefined ? null : await this.hopDistance(neighborOf, tileId),
      });
      if (matches.length >= limit) break;
    }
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
    const activeHexes = await this.rpc.ethCallMany(
      ids.map((id) => ({ to: CONTRACTS.DemoAuction, data: call(SELECTORS.isAuctionActive, id) })),
    );
    const openIds = ids.filter((_, i) => decodeBool(activeHexes[i]));
    const auctions = [];
    for (const tileId of openIds) {
      auctions.push(await this.getAuction(tileId));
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

  async getCharter(tileIdRaw: unknown) {
    const tileId = parseTileId(tileIdRaw);
    const head = await this.rpc.head();
    const [idsHex, liveHex, countHex] = await this.rpc.ethCallMany([
      { to: CONTRACTS.CharterRegistry, data: call(SELECTORS.getCharters, tileId) },
      { to: CONTRACTS.CharterRegistry, data: call(SELECTORS.hasLiveCharter, tileId) },
      { to: CONTRACTS.CharterRegistry, data: call(SELECTORS.activeCharterCount, tileId) },
    ]);
    const ids = decodeUint256Array(idsHex);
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
          status: status === 0 ? "Active" : status === 1 ? "Suspended" : `Unknown(${status})`,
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
    const cached = this.neighbors.get(tileId);
    if (cached) return cached;
    const hex = await this.rpc.ethCall(CONTRACTS.DemoGeometry, call(SELECTORS.getNeighbors, tileId));
    const ids = decodeUint16Array(hex);
    this.neighbors.set(tileId, ids);
    return ids;
  }

  private async hopDistance(from: number, to: number): Promise<number> {
    if (from === to) return 0;
    const sealed = await this.isDistancesSealed();
    if (sealed) {
      try {
        const hex = await this.rpc.ethCall(CONTRACTS.DemoGeometry, encodeCall(SELECTORS.getDistance, from, to));
        return decodeNumber(hex);
      } catch {
        // Fall through to neighbor walk.
      }
    }
    const seen = new Set<number>([from]);
    let frontier = [from];
    for (let hops = 1; hops <= 40; hops++) {
      const next: number[] = [];
      for (const id of frontier) {
        for (const n of await this.getNeighbors(id)) {
          if (n === to) return hops;
          if (!seen.has(n)) {
            seen.add(n);
            next.push(n);
          }
        }
      }
      frontier = next;
      if (frontier.length === 0) break;
    }
    throw new Error(`No path from tile ${from} to tile ${to}`);
  }

  private async tilesWithinHops(origin: number, maxHops: number): Promise<number[]> {
    const seen = new Set<number>([origin]);
    let frontier = [origin];
    for (let hops = 1; hops <= maxHops; hops++) {
      const next: number[] = [];
      for (const id of frontier) {
        for (const n of await this.getNeighbors(id)) {
          if (!seen.has(n)) {
            seen.add(n);
            next.push(n);
          }
        }
      }
      frontier = next;
    }
    return [...seen];
  }

  private async regionOf(tileId: number) {
    if (tileId < NUM_PENTAGONS) {
      return {
        pentagonId: tileId,
        hops: 0,
        district: DISTRICTS[tileId],
        method: "pentagon-seat",
      };
    }
    const sealed = await this.isDistancesSealed();
    if (sealed) {
      let best = 0;
      let bestHops = 255;
      for (let p = 0; p < NUM_PENTAGONS; p++) {
        const hex = await this.rpc.ethCall(CONTRACTS.DemoGeometry, encodeCall(SELECTORS.getDistance, tileId, p));
        const hops = decodeNumber(hex);
        if (hops < bestHops) {
          bestHops = hops;
          best = p;
        }
      }
      return { pentagonId: best, hops: bestHops, district: DISTRICTS[best], method: "sealed-distance-table" };
    }
    const nearest = await this.nearestPentagon(tileId);
    return {
      pentagonId: nearest.pentagonId,
      hops: nearest.hops,
      district: DISTRICTS[nearest.pentagonId],
      method: "neighbor-walk",
    };
  }

  private async nearestPentagon(tileId: number): Promise<{ pentagonId: number; hops: number }> {
    if (tileId < NUM_PENTAGONS) return { pentagonId: tileId, hops: 0 };
    const seen = new Set<number>([tileId]);
    let frontier = [tileId];
    for (let hops = 1; hops <= 40; hops++) {
      const next: number[] = [];
      const neighLists: number[][] = [];
      for (const id of frontier) {
        neighLists.push(await this.getNeighbors(id));
      }
      const hits: number[] = [];
      for (const neigh of neighLists) {
        for (const n of neigh) {
          if (seen.has(n)) continue;
          seen.add(n);
          if (n < NUM_PENTAGONS) hits.push(n);
          else next.push(n);
        }
      }
      if (hits.length) {
        hits.sort((a, b) => a - b);
        return { pentagonId: hits[0], hops };
      }
      frontier = next;
      if (frontier.length === 0) break;
    }
    throw new Error(`Could not place tile ${tileId} in a pentagon district`);
  }

  private async isDistancesSealed(): Promise<boolean> {
    if (this.distancesSealed !== undefined) return this.distancesSealed;
    const hex = await this.rpc.ethCall(CONTRACTS.DemoGeometry, call(SELECTORS.distancesSealed));
    this.distancesSealed = decodeBool(hex);
    return this.distancesSealed;
  }
}
