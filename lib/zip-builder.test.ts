import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { buildZipArchive, crc32 } from './zip-builder.ts';

test('crc32 produces standard IEEE 802.3 checksum', () => {
  const digest = crc32(Buffer.from('123456789', 'utf8'));
  assert.equal(digest, 0xcbf43926);
});

test('buildZipArchive emits directory entries, DOS/Unix attrs, CRLF .bat, valid EOCD, and round-trips payload', () => {
  const sampleText = 'Next Moves Electron Desktop Bundle — Non-Trading Lock Verified.\n'.repeat(4);
  const archive = buildZipArchive([
    { name: 'next-moves/README.md', content: sampleText },
    { name: 'next-moves/launch.bat', content: '@echo off\nsetlocal\necho hi\n' },
    { name: 'next-moves/run.sh', content: '#!/usr/bin/env bash\necho ok\n', executable: true },
  ]);

  // Verify local header magic PK\x03\x04
  assert.equal(archive.readUInt32LE(0), 0x04034b50);

  // First local entry must be the explicit directory entry 'next-moves/'
  const dirNameLen = archive.readUInt16LE(26);
  const dirName = archive.subarray(30, 30 + dirNameLen).toString('utf8');
  assert.equal(dirName, 'next-moves/');

  // Verify EOCD magic PK\x05\x06 at tail and 4 total records (1 dir + 3 files)
  const eocdOffset = archive.length - 22;
  assert.equal(archive.readUInt32LE(eocdOffset), 0x06054b50);
  assert.equal(archive.readUInt16LE(eocdOffset + 8), 4);
  assert.equal(archive.readUInt16LE(eocdOffset + 10), 4);

  // Verify central directory starts with PK\x01\x02 and has DOS dir attribute 0x10 on first entry
  const cdOffset = archive.readUInt32LE(eocdOffset + 16);
  assert.equal(archive.readUInt32LE(cdOffset), 0x02014b50);
  const dirExtAttr = archive.readUInt32LE(cdOffset + 38);
  assert.equal(dirExtAttr & 0x10, 0x10);

  // Walk central directory to verify file attributes and extract entries
  let cursor = cdOffset;
  const extractedMap: Record<string, string> = {};
  const extAttrMap: Record<string, number> = {};
  const madeByMap: Record<string, number> = {};

  for (let i = 0; i < 4; i++) {
    assert.equal(archive.readUInt32LE(cursor), 0x02014b50);
    const madeBy = archive.readUInt16LE(cursor + 4);
    const method = archive.readUInt16LE(cursor + 10);
    const crc = archive.readUInt32LE(cursor + 16);
    const compSize = archive.readUInt32LE(cursor + 20);
    const uncompSize = archive.readUInt32LE(cursor + 24);
    const nameLen = archive.readUInt16LE(cursor + 28);
    const extraLen = archive.readUInt16LE(cursor + 30);
    const commentLen = archive.readUInt16LE(cursor + 32);
    const extAttr = archive.readUInt32LE(cursor + 38);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const entryName = archive.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');

    extAttrMap[entryName] = extAttr;
    madeByMap[entryName] = madeBy;

    const lNameLen = archive.readUInt16LE(localOffset + 26);
    const lExtraLen = archive.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const payload = archive.subarray(dataStart, dataStart + compSize);
    const raw = method === 8 ? inflateRawSync(payload) : payload;
    assert.equal(raw.length, uncompSize);
    assert.equal(crc32(raw), crc);
    extractedMap[entryName] = raw.toString('utf8');

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  assert.equal(extractedMap['next-moves/README.md'], sampleText);
  assert.equal(extractedMap['next-moves/launch.bat'], '@echo off\r\nsetlocal\r\necho hi\r\n');
  assert.equal(extAttrMap['next-moves/README.md'] & 0x20, 0x20);
  assert.equal(extAttrMap['next-moves/run.sh'] & 0x20, 0x20);
  assert.equal((extAttrMap['next-moves/run.sh'] >>> 16) & 0o777, 0o755);
  assert.equal(madeByMap['next-moves/run.sh'] >> 8, 3);
});
