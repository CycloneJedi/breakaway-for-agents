export function pad32(hexNoPrefix: string): string {
  return hexNoPrefix.replace(/^0x/, "").padStart(64, "0");
}

export function encodeUint(value: number | bigint): string {
  return pad32(BigInt(value).toString(16));
}

export function encodeCall(selector: string, ...words: Array<number | bigint>): string {
  return "0x" + selector.replace(/^0x/, "") + words.map((w) => encodeUint(w)).join("");
}

export function strip0x(data: string): string {
  return data.startsWith("0x") ? data.slice(2) : data;
}

export function wordAt(data: string, index: number): string {
  const hex = strip0x(data);
  const start = index * 64;
  return hex.slice(start, start + 64).padStart(64, "0");
}

export function decodeUint(data: string, index = 0): bigint {
  const word = wordAt(data, index);
  if (!word) return 0n;
  return BigInt("0x" + word);
}

export function decodeNumber(data: string, index = 0): number {
  return Number(decodeUint(data, index));
}

export function decodeBool(data: string, index = 0): boolean {
  return decodeUint(data, index) !== 0n;
}

export function decodeAddress(data: string, index = 0): string {
  const word = wordAt(data, index);
  return "0x" + word.slice(24).toLowerCase();
}

export function decodeBytes32(data: string, index = 0): string {
  return "0x" + wordAt(data, index);
}

export function isZeroAddress(addr: string): boolean {
  return /^0x0{40}$/.test(addr.toLowerCase());
}

export function decodeUint16Array(data: string): number[] {
  const hex = strip0x(data);
  if (hex.length < 128) return [];
  const offset = Number(BigInt("0x" + hex.slice(0, 64)));
  const lenIndex = offset / 32;
  const len = Number(BigInt("0x" + hex.slice(lenIndex * 64, lenIndex * 64 + 64)));
  const out: number[] = [];
  for (let i = 0; i < len; i++) {
    const start = (lenIndex + 1 + i) * 64;
    out.push(Number(BigInt("0x" + hex.slice(start, start + 64))));
  }
  return out;
}

export function decodeUint256Array(data: string): bigint[] {
  const hex = strip0x(data);
  if (hex.length < 128) return [];
  const offset = Number(BigInt("0x" + hex.slice(0, 64)));
  const lenIndex = offset / 32;
  const len = Number(BigInt("0x" + hex.slice(lenIndex * 64, lenIndex * 64 + 64)));
  const out: bigint[] = [];
  for (let i = 0; i < len; i++) {
    const start = (lenIndex + 1 + i) * 64;
    out.push(BigInt("0x" + hex.slice(start, start + 64)));
  }
  return out;
}

export function decodeString(data: string): string {
  const hex = strip0x(data);
  if (hex.length < 128) return "";
  const offset = Number(BigInt("0x" + hex.slice(0, 64)));
  const lenIndex = offset / 32;
  const len = Number(BigInt("0x" + hex.slice(lenIndex * 64, lenIndex * 64 + 64)));
  const start = (lenIndex + 1) * 64;
  const bytes = hex.slice(start, start + len * 2);
  const chars: number[] = [];
  for (let i = 0; i < bytes.length; i += 2) {
    chars.push(parseInt(bytes.slice(i, i + 2), 16));
  }
  return new TextDecoder().decode(Uint8Array.from(chars));
}

export function weiToEthString(wei: bigint): string {
  const neg = wei < 0n;
  const v = neg ? -wei : wei;
  const whole = v / 10n ** 18n;
  const frac = (v % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, "");
  const body = frac ? `${whole}.${frac}` : `${whole}`;
  return neg ? `-${body}` : body;
}
