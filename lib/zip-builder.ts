import { deflateRawSync, inflateRawSync } from 'node:zlib';

export interface ZipEntryInput {
  name: string;
  content: Buffer | string;
  executable?: boolean;
}

const CRC_TABLE = (() => {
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

export function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getUTCFullYear());
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

interface NormalizedZipRecord {
  name: string;
  isDir: boolean;
  executable: boolean;
  rawBuf: Buffer;
}

function normalizeZipName(rawName: string): string {
  return rawName.replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '').replace(/\/{2,}/g, '/');
}

function buildArchiveRecords(entries: ZipEntryInput[]): NormalizedZipRecord[] {
  const seenDirs = new Set<string>();
  const dirRecords: NormalizedZipRecord[] = [];
  const fileRecords: NormalizedZipRecord[] = [];

  const ensureParentDirs = (cleanName: string) => {
    const parts = cleanName.split('/').filter(Boolean);
    const limit = cleanName.endsWith('/') ? parts.length : Math.max(0, parts.length - 1);
    let prefix = '';
    for (let i = 0; i < limit; i++) {
      prefix += `${parts[i]}/`;
      if (!seenDirs.has(prefix)) {
        seenDirs.add(prefix);
        dirRecords.push({
          name: prefix,
          isDir: true,
          executable: true,
          rawBuf: Buffer.alloc(0),
        });
      }
    }
  };

  for (const entry of entries) {
    const cleanName = normalizeZipName(entry.name);
    if (!cleanName) continue;

    ensureParentDirs(cleanName);
    if (cleanName.endsWith('/')) {
      continue;
    }

    let rawBuf: Buffer;
    if (cleanName.toLowerCase().endsWith('.bat')) {
      const text = Buffer.isBuffer(entry.content)
        ? entry.content.toString('utf8')
        : entry.content;
      rawBuf = Buffer.from(text.replace(/\r?\n/g, '\r\n'), 'utf8');
    } else {
      rawBuf = Buffer.isBuffer(entry.content)
        ? entry.content
        : Buffer.from(entry.content, 'utf8');
    }

    fileRecords.push({
      name: cleanName,
      isDir: false,
      executable: Boolean(entry.executable) || cleanName.toLowerCase().endsWith('.sh'),
      rawBuf,
    });
  }

  return [...dirRecords, ...fileRecords];
}

/**
 * Pure TypeScript + node:zlib PKZIP archive builder (Zero external ZIP binaries required).
 * Emits explicit directory entries with DOS attributes, Windows-compatible CRLF for .bat,
 * Unix permissions for .sh, and strict CRC32/size validation.
 */
export function buildZipArchive(entries: ZipEntryInput[]): Buffer {
  const records = buildArchiveRecords(entries);
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const { dosTime, dosDate } = getDosDateTime();

  for (const rec of records) {
    const nameBuf = Buffer.from(rec.name, 'utf8');
    const rawBuf = rec.rawBuf;
    const crc = crc32(rawBuf);

    let payload = rawBuf;
    let method = 0;

    if (!rec.isDir && rawBuf.length > 0) {
      const compressedBuf = deflateRawSync(rawBuf, { level: 6 });
      if (compressedBuf.length < rawBuf.length) {
        const roundTrip = inflateRawSync(compressedBuf);
        if (roundTrip.length !== rawBuf.length || crc32(roundTrip) !== crc) {
          throw new Error(`ZIP deflate CRC32/size verification failed for ${rec.name}`);
        }
        payload = compressedBuf;
        method = 8;
      }
    }

    if (rawBuf.length > 0xffffffff || payload.length > 0xffffffff) {
      throw new Error(`ZIP entry exceeds 4GiB limit without ZIP64: ${rec.name}`);
    }

    const versionNeeded = 20; // PKZIP 2.0
    const flags = 0x0800; // UTF-8 filename flag
    const versionMadeBy = rec.isDir || rec.executable ? (3 << 8) | 20 : (0 << 8) | 20;
    const dosAttr = rec.isDir ? 0x10 : 0x20; // DOS directory bit vs archive bit
    const unixMode = rec.isDir ? 0o040755 : rec.executable ? 0o100755 : 0o100644;
    const externalAttrs = (((unixMode & 0xffff) << 16) | (dosAttr & 0xff)) >>> 0;

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(versionNeeded, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8); // 8 = Deflate, 0 = Store
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length >>> 0, 18); // Compressed size
    localHeader.writeUInt32LE(rawBuf.length >>> 0, 22); // Uncompressed size
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localParts.push(localHeader, nameBuf, payload);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central file header signature
    centralHeader.writeUInt16LE(versionMadeBy, 4);
    centralHeader.writeUInt16LE(versionNeeded, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length >>> 0, 20);
    centralHeader.writeUInt32LE(rawBuf.length >>> 0, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra length
    centralHeader.writeUInt16LE(0, 32); // Comment length
    centralHeader.writeUInt16LE(0, 34); // Disk start
    centralHeader.writeUInt16LE(0, 36); // Internal attrs
    centralHeader.writeUInt32LE(externalAttrs, 38); // External attrs (Unix mode + DOS bits)
    centralHeader.writeUInt32LE(offset >>> 0, 42); // Relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuffer = Buffer.concat(centralParts);

  // End of Central Directory Record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // Disk number
  eocd.writeUInt16LE(0, 6); // Central dir start disk
  eocd.writeUInt16LE(records.length, 8);
  eocd.writeUInt16LE(records.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length >>> 0, 12);
  eocd.writeUInt32LE(offset >>> 0, 16);
  eocd.writeUInt16LE(0, 20); // Comment length

  return Buffer.concat([...localParts, centralDirBuffer, eocd]);
}
