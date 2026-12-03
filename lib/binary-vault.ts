export const TRADE_EXECUTION_ENABLED = false as const;

export const BINARY_MAGIC_V1 = 'BINSNAP1';
export const BINARY_MAGIC_V2 = 'BINSNAP2';
export const BINARY_MAGIC = BINARY_MAGIC_V2;

export const BINARY_HEADER_BYTES_V1 = 44;
export const BINARY_HEADER_BYTES_V2 = 24;
export const BINARY_PAYLOAD_FIXED_BYTES_V2 = 32;
export const BINARY_HEADER_BYTES = BINARY_HEADER_BYTES_V2;

// BINSNAP1 Legacy Header (44 bytes little-endian):
// - 0..7   (8B): Magic "BINSNAP1"
// - 8..11  (4B): version (uint32)
// - 12..19 (8B): word64 (uint64 BigInt)
// - 20..27 (8B): score (float64)
// - 28..35 (8B): punishmentTotal (float64)
// - 36..39 (4B): rollbacks (uint32)
// - 40..43 (4B): weightCount (uint32)
// Followed by weightCount * 8 bytes of plaintext float64 weights.
//
// BINSNAP2 Authenticated & Encrypted Frame:
// Header (24 bytes little-endian, plaintext):
// - 0..7   (8B): Magic "BINSNAP2"
// - 8..11  (4B): version (uint32)
// - 12..15 (4B): deterministic CTR nonce (uint32)
// - 16..19 (4B): weightCount (uint32)
// - 20..23 (4B): IEEE CRC32 over [header[0..19] || plaintextPayload] (uint32)
// Encrypted Payload (32 + weightCount * 8 bytes, XTEA-CTR):
// - 0..7   (8B): word64 (uint64 BigInt)
// - 8..15  (8B): score (float64)
// - 16..23 (8B): punishmentTotal (float64)
// - 24..27 (4B): rollbacks (uint32)
// - 28..31 (4B): flags / reserved (uint32)
// - 32..   (8B * weightCount): float64 weights & neuron gains

export interface BinaryVaultFrame {
  version: number;
  word64: bigint;
  hex64: string;
  bin64: string;
  score: number;
  punishmentTotal: number;
  rollbacks: number;
  weights: number[];
  byteLength: number;
  format?: 'BINSNAP1' | 'BINSNAP2';
  crc32?: number;
  verified?: boolean;
}

const VAULT_ROOT_KEY: readonly [number, number, number, number] = [
  0x4e455854, // "NEXT"
  0x4d4f5645, // "MOVE"
  0x53564155, // "SVAU"
  0x4c543032, // "LT02"
];

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** Computes standard IEEE 802.3 CRC32 across one or more byte slices. */
export function computeCrc32(...chunks: Uint8Array[]): number {
  let crc = 0xffffffff;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      crc = CRC32_TABLE[(crc ^ chunk[i]) & 0xff] ^ (crc >>> 8);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function xteaEncryptBlock(
  v0In: number,
  v1In: number,
  key: readonly [number, number, number, number]
): [number, number] {
  let v0 = v0In >>> 0;
  let v1 = v1In >>> 0;
  let sum = 0;
  const delta = 0x9e3779b9;
  for (let i = 0; i < 32; i++) {
    v0 = (v0 + ((((v1 << 4) ^ (v1 >>> 5)) + v1) ^ (sum + key[sum & 3]))) >>> 0;
    sum = (sum + delta) >>> 0;
    v1 = (v1 + ((((v0 << 4) ^ (v0 >>> 5)) + v0) ^ (sum + key[(sum >>> 11) & 3]))) >>> 0;
  }
  return [v0 >>> 0, v1 >>> 0];
}

function deriveVaultSubkey(
  version: number,
  nonce: number
): [number, number, number, number] {
  const v = version >>> 0;
  const n = nonce >>> 0;
  return [
    (VAULT_ROOT_KEY[0] ^ Math.imul(v ^ 0x9e3779b9, 0x85ebca6b)) >>> 0,
    (VAULT_ROOT_KEY[1] ^ Math.imul(n ^ 0xc2b2ae35, 0x27d4eb2f)) >>> 0,
    (VAULT_ROOT_KEY[2] ^ ((v << 13) | (v >>> 19)) ^ n) >>> 0,
    (VAULT_ROOT_KEY[3] ^ ((n << 7) | (n >>> 25)) ^ v) >>> 0,
  ];
}

function deriveDeterministicNonce(version: number, word64: bigint, weightCount: number): number {
  const u64 = BigInt.asUintN(64, word64);
  const lo = Number(u64 & BigInt(0xffffffff)) >>> 0;
  const hi = Number((u64 >> BigInt(32)) & BigInt(0xffffffff)) >>> 0;
  const mixed =
    Math.imul((version >>> 0) ^ 0x4e4d5632, 0x9e3779b1) ^
    Math.imul(lo ^ hi, 0x85ebca6b) ^
    Math.imul(weightCount >>> 0, 0xc2b2ae35);
  return mixed >>> 0;
}

/** Deterministic XTEA-CTR stream cipher (symmetric encrypt/decrypt). */
function applyXteaCtr(
  input: Uint8Array,
  version: number,
  nonce: number
): Uint8Array {
  const out = new Uint8Array(input.length);
  const subkey = deriveVaultSubkey(version, nonce);
  const blockBuf = new ArrayBuffer(8);
  const blockView = new DataView(blockBuf);
  const blockBytes = new Uint8Array(blockBuf);

  let counter = 0;
  for (let offset = 0; offset < input.length; offset += 8) {
    const [k0, k1] = xteaEncryptBlock(nonce, counter >>> 0, subkey);
    blockView.setUint32(0, k0, true);
    blockView.setUint32(4, k1, true);
    const limit = Math.min(8, input.length - offset);
    for (let j = 0; j < limit; j++) {
      out[offset + j] = input[offset + j] ^ blockBytes[j];
    }
    counter += 1;
  }
  return out;
}

function matchesMagic(raw: Uint8Array, magic: string): boolean {
  if (raw.byteLength < magic.length) return false;
  for (let i = 0; i < magic.length; i++) {
    if (raw[i] !== magic.charCodeAt(i)) return false;
  }
  return true;
}

export function packBinaryBlob(params: {
  version: number;
  word64: bigint;
  score: number;
  punishmentTotal: number;
  rollbacks: number;
  weights: number[];
}): Uint8Array {
  if (TRADE_EXECUTION_ENABLED) {
    throw new Error('Trading is permanently disabled.');
  }

  const version = Math.max(0, params.version >>> 0);
  const word64 = BigInt.asUintN(64, params.word64);
  const score = Number.isFinite(params.score) ? params.score : 0;
  const punishmentTotal = Number.isFinite(params.punishmentTotal) ? params.punishmentTotal : 0;
  const rollbacks = Math.max(0, params.rollbacks >>> 0);
  const weights = params.weights.map((w) => (Number.isFinite(w) ? w : 0));

  const nonce = deriveDeterministicNonce(version, word64, weights.length);
  const payloadBytesLen = BINARY_PAYLOAD_FIXED_BYTES_V2 + weights.length * 8;
  const payloadBuf = new ArrayBuffer(payloadBytesLen);
  const payloadView = new DataView(payloadBuf);
  const plaintextPayload = new Uint8Array(payloadBuf);

  payloadView.setBigUint64(0, word64, true);
  payloadView.setFloat64(8, score, true);
  payloadView.setFloat64(16, punishmentTotal, true);
  payloadView.setUint32(24, rollbacks, true);
  payloadView.setUint32(28, 0, true);
  for (let i = 0; i < weights.length; i++) {
    payloadView.setFloat64(BINARY_PAYLOAD_FIXED_BYTES_V2 + i * 8, weights[i], true);
  }

  const totalBytes = BINARY_HEADER_BYTES_V2 + payloadBytesLen;
  const outBuf = new ArrayBuffer(totalBytes);
  const outView = new DataView(outBuf);
  const outBytes = new Uint8Array(outBuf);

  for (let i = 0; i < BINARY_MAGIC_V2.length; i++) {
    outBytes[i] = BINARY_MAGIC_V2.charCodeAt(i);
  }
  outView.setUint32(8, version, true);
  outView.setUint32(12, nonce, true);
  outView.setUint32(16, weights.length >>> 0, true);

  const crc = computeCrc32(outBytes.subarray(0, 20), plaintextPayload);
  outView.setUint32(20, crc, true);

  const cipherPayload = applyXteaCtr(plaintextPayload, version, nonce);
  outBytes.set(cipherPayload, BINARY_HEADER_BYTES_V2);

  return outBytes;
}

/** Packs a legacy BINSNAP1 frame (kept for interoperability & backward-compatibility testing). */
export function packLegacyBinaryBlobV1(params: {
  version: number;
  word64: bigint;
  score: number;
  punishmentTotal: number;
  rollbacks: number;
  weights: number[];
}): Uint8Array {
  if (TRADE_EXECUTION_ENABLED) {
    throw new Error('Trading is permanently disabled.');
  }

  const weights = params.weights.map((w) => (Number.isFinite(w) ? w : 0));
  const totalBytes = BINARY_HEADER_BYTES_V1 + weights.length * 8;
  const buf = new ArrayBuffer(totalBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  for (let i = 0; i < BINARY_MAGIC_V1.length; i++) {
    bytes[i] = BINARY_MAGIC_V1.charCodeAt(i);
  }

  view.setUint32(8, Math.max(0, params.version >>> 0), true);
  view.setBigUint64(12, BigInt.asUintN(64, params.word64), true);
  view.setFloat64(20, Number.isFinite(params.score) ? params.score : 0, true);
  view.setFloat64(28, Number.isFinite(params.punishmentTotal) ? params.punishmentTotal : 0, true);
  view.setUint32(36, Math.max(0, params.rollbacks >>> 0), true);
  view.setUint32(40, weights.length >>> 0, true);

  for (let i = 0; i < weights.length; i++) {
    view.setFloat64(BINARY_HEADER_BYTES_V1 + i * 8, weights[i], true);
  }

  return bytes;
}

function unpackBinaryBlobV1(raw: Uint8Array): BinaryVaultFrame | null {
  if (raw.byteLength < BINARY_HEADER_BYTES_V1) return null;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const version = view.getUint32(8, true);
  const word64 = view.getBigUint64(12, true);
  const score = view.getFloat64(20, true);
  const punishmentTotal = view.getFloat64(28, true);
  const rollbacks = view.getUint32(36, true);
  const weightCount = view.getUint32(40, true);

  const expectedLen = BINARY_HEADER_BYTES_V1 + weightCount * 8;
  if (raw.byteLength !== expectedLen) return null;

  const weights: number[] = [];
  for (let i = 0; i < weightCount; i++) {
    weights.push(view.getFloat64(BINARY_HEADER_BYTES_V1 + i * 8, true));
  }

  return {
    version,
    word64,
    hex64: word64.toString(16).padStart(16, '0'),
    bin64: word64.toString(2).padStart(64, '0'),
    score,
    punishmentTotal,
    rollbacks,
    weights,
    byteLength: raw.byteLength,
    format: 'BINSNAP1',
    verified: true,
  };
}

function unpackBinaryBlobV2(raw: Uint8Array): BinaryVaultFrame | null {
  const minBytes = BINARY_HEADER_BYTES_V2 + BINARY_PAYLOAD_FIXED_BYTES_V2;
  if (raw.byteLength < minBytes) return null;

  const headerView = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const version = headerView.getUint32(8, true);
  const nonce = headerView.getUint32(12, true);
  const weightCount = headerView.getUint32(16, true);
  const expectedCrc = headerView.getUint32(20, true);

  if (weightCount > 1_000_000) return null;
  const expectedLen = minBytes + weightCount * 8;
  if (raw.byteLength !== expectedLen) return null;

  const cipherPayload = raw.subarray(BINARY_HEADER_BYTES_V2);
  const plaintextPayload = applyXteaCtr(cipherPayload, version, nonce);
  const computedCrc = computeCrc32(raw.subarray(0, 20), plaintextPayload);
  if (computedCrc !== expectedCrc) {
    return null;
  }

  const pView = new DataView(
    plaintextPayload.buffer,
    plaintextPayload.byteOffset,
    plaintextPayload.byteLength
  );
  const word64 = pView.getBigUint64(0, true);
  const score = pView.getFloat64(8, true);
  const punishmentTotal = pView.getFloat64(16, true);
  const rollbacks = pView.getUint32(24, true);

  const weights: number[] = [];
  for (let i = 0; i < weightCount; i++) {
    weights.push(pView.getFloat64(BINARY_PAYLOAD_FIXED_BYTES_V2 + i * 8, true));
  }

  return {
    version,
    word64,
    hex64: word64.toString(16).padStart(16, '0'),
    bin64: word64.toString(2).padStart(64, '0'),
    score,
    punishmentTotal,
    rollbacks,
    weights,
    byteLength: raw.byteLength,
    format: 'BINSNAP2',
    crc32: expectedCrc,
    verified: true,
  };
}

/**
 * Self-decoding vault reader: automatically detects BINSNAP2 (XTEA-CTR + CRC32)
 * as well as legacy BINSNAP1 frames. Returns null on format mismatch or CRC failure.
 */
export function unpackBinaryBlob(raw: Uint8Array): BinaryVaultFrame | null {
  if (matchesMagic(raw, BINARY_MAGIC_V2)) {
    return unpackBinaryBlobV2(raw);
  }
  if (matchesMagic(raw, BINARY_MAGIC_V1)) {
    return unpackBinaryBlobV1(raw);
  }
  return null;
}
