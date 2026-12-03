import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { TRADE_EXECUTION_ENABLED, packBinaryBlob, unpackBinaryBlob } from './binary-vault';
import { loadSelfBinaryVault, saveSelfBinaryVault } from './binary-vault-server';

test('Self-saving 64-bit binary vault packs, writes atomically, preserves best backup, and restores cleanly', async () => {
  assert.equal(TRADE_EXECUTION_ENABLED, false);

  const word64 = BigInt('0xf0a55a0f12345678');
  const blob = packBinaryBlob({
    version: 14,
    word64,
    score: 96.4,
    punishmentTotal: 12.25,
    rollbacks: 2,
    weights: [0.55, 0.3, 0.1, 0.45, 0.35, 0.1, 0.5, 0.3, 0.15, 0.05, 1.1, 1.0, 0.95],
  });

  const unpacked = unpackBinaryBlob(blob);
  assert.ok(unpacked);
  assert.equal(unpacked.version, 14);
  assert.equal(unpacked.word64, word64);
  assert.equal(unpacked.hex64, 'f0a55a0f12345678');
  assert.equal(unpacked.bin64.length, 64);
  assert.equal(unpacked.rollbacks, 2);
  assert.equal(unpacked.weights.length, 13);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nm-binvault-'));
  try {
    // Save high score (98.5) -> updates both agent_state.bin and agent_best.bin
    const saveHigh = await saveSelfBinaryVault(
      {
        version: 15,
        word64,
        score: 98.5,
        punishmentTotal: 10.0,
        rollbacks: 0,
        weights: [0.6, 0.3, 0.1],
      },
      tmpDir
    );
    assert.equal(saveHigh.updatedBestBackup, true);
    assert.ok(saveHigh.bytesWritten > 44);

    // Save degraded score (61.0) -> updates agent_state.bin only, keeps agent_best.bin at 98.5
    const degradedWord = BigInt('0x0000111122223333');
    const saveLow = await saveSelfBinaryVault(
      {
        version: 16,
        word64: degradedWord,
        score: 61.0,
        punishmentTotal: 49.0,
        rollbacks: 1,
        weights: [0.2, 0.1, 0.05],
      },
      tmpDir
    );
    assert.equal(saveLow.updatedBestBackup, false);

    const restoredBest = await loadSelfBinaryVault(true, tmpDir);
    assert.ok(restoredBest);
    assert.equal(restoredBest.score, 98.5);
    assert.equal(restoredBest.word64, word64);

    const restoredCurrent = await loadSelfBinaryVault(false, tmpDir);
    assert.ok(restoredCurrent);
    assert.equal(restoredCurrent.score, 61.0);
    assert.equal(restoredCurrent.word64, degradedWord);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
