import { encodeUint, pad32, strip0x } from "./abi";

const AGGREGATE3 = "82ad56cb";

export type MulticallItem = { to: string; data: string };

function encodeBytes(data: string): string {
  const hex = strip0x(data);
  const len = hex.length / 2;
  const padded = hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
  return encodeUint(len) + padded;
}

export function encodeAggregate3(calls: MulticallItem[]): string {
  const tuples = calls.map((call) => {
    const bytes = encodeBytes(call.data);
    return pad32(call.to) + encodeUint(1) + encodeUint(96) + bytes;
  });
  let offset = calls.length * 32;
  const heads: string[] = [];
  for (const tuple of tuples) {
    heads.push(encodeUint(offset));
    offset += tuple.length / 2;
  }
  return "0x" + AGGREGATE3 + encodeUint(32) + encodeUint(calls.length) + heads.join("") + tuples.join("");
}

export function decodeAggregate3Calls(data: string): MulticallItem[] {
  const hex = strip0x(data);
  const arrOffset = Number(BigInt("0x" + hex.slice(8, 72))) * 2 + 8;
  const len = Number(BigInt("0x" + hex.slice(arrOffset, arrOffset + 64)));
  const out: MulticallItem[] = [];
  for (let i = 0; i < len; i++) {
    const head = arrOffset + 64 + i * 64;
    const tupleOffset = arrOffset + 64 + Number(BigInt("0x" + hex.slice(head, head + 64))) * 2;
    const to = "0x" + hex.slice(tupleOffset + 24, tupleOffset + 64);
    const bytesOffset = tupleOffset + Number(BigInt("0x" + hex.slice(tupleOffset + 128, tupleOffset + 192))) * 2;
    const bytesLen = Number(BigInt("0x" + hex.slice(bytesOffset, bytesOffset + 64)));
    const bytes = hex.slice(bytesOffset + 64, bytesOffset + 64 + bytesLen * 2);
    out.push({ to, data: "0x" + bytes });
  }
  return out;
}

export function encodeAggregate3Results(results: string[]): string {
  const tuples = results.map((data) => {
    const hex = strip0x(data);
    const len = hex.length / 2;
    const padded = hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
    return encodeUint(1) + encodeUint(64) + encodeUint(len) + padded;
  });
  let offset = results.length * 32;
  const heads: string[] = [];
  for (const tuple of tuples) {
    heads.push(encodeUint(offset));
    offset += tuple.length / 2;
  }
  return "0x" + encodeUint(32) + encodeUint(results.length) + heads.join("") + tuples.join("");
}

export function decodeAggregate3(data: string): string[] {
  const hex = strip0x(data);
  const arrOffset = Number(BigInt("0x" + hex.slice(0, 64))) * 2;
  const len = Number(BigInt("0x" + hex.slice(arrOffset, arrOffset + 64)));
  const out: string[] = [];
  for (let i = 0; i < len; i++) {
    const head = arrOffset + 64 + i * 64;
    const tupleOffset = arrOffset + 64 + Number(BigInt("0x" + hex.slice(head, head + 64))) * 2;
    const success = BigInt("0x" + hex.slice(tupleOffset, tupleOffset + 64)) !== 0n;
    const bytesOffset = tupleOffset + Number(BigInt("0x" + hex.slice(tupleOffset + 64, tupleOffset + 128))) * 2;
    const bytesLen = Number(BigInt("0x" + hex.slice(bytesOffset, bytesOffset + 64)));
    const bytes = hex.slice(bytesOffset + 64, bytesOffset + 64 + bytesLen * 2);
    if (!success) throw new Error("Upstream read failed");
    out.push("0x" + bytes);
  }
  return out;
}
