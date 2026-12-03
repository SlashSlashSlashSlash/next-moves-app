import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  BINARY_MAGIC,
  TRADE_EXECUTION_ENABLED,
  packBinaryBlob,
  unpackBinaryBlob,
  type BinaryVaultFrame,
} from './binary-vault.ts';

export interface SavedBinaryVaultResult {
  bytesWritten: number;
  updatedBestBackup: boolean;
  currentPath: string;
  bestPath: string;
  hex64: string;
  bestScore: number;
  format?: 'BINSNAP1' | 'BINSNAP2';
  crc32?: number;
}

const DEFAULT_MEMORY_DIR = path.join(process.cwd(), 'agent_memory');
const vaultQueues = new Map<string, Promise<unknown>>();

function serializeVaultWrite<T>(dirPath: string, task: () => Promise<T>): Promise<T> {
  const prev = vaultQueues.get(dirPath) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  vaultQueues.set(dirPath, next);
  return next;
}

export async function saveSelfBinaryVault(
  params: {
    version: number;
    word64: bigint;
    score: number;
    punishmentTotal: number;
    rollbacks: number;
    weights: number[];
  },
  dirPath = DEFAULT_MEMORY_DIR
): Promise<SavedBinaryVaultResult> {
  if (TRADE_EXECUTION_ENABLED) {
    throw new Error('Trading is permanently disabled.');
  }

  return serializeVaultWrite(dirPath, async () => {
    await fs.mkdir(dirPath, { recursive: true });
    const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    const currentPath = path.join(dirPath, 'agent_state.bin');
    const bestPath = path.join(dirPath, 'agent_best.bin');
    const tmpCurrent = path.join(dirPath, `agent_state.bin.${suffix}`);
    const tmpBest = path.join(dirPath, `agent_best.bin.${suffix}`);

    const blob = packBinaryBlob(params);
    const verifiedFrame = unpackBinaryBlob(blob);
    await fs.writeFile(tmpCurrent, blob);
    await fs.rename(tmpCurrent, currentPath);

    // Maintain agent_best.bin whenever score matches or exceeds prior best saved binary
    let prevBestScore = -1;
    const existingBest = await fs.readFile(bestPath).catch(() => null);
    if (existingBest) {
      const parsedBest = unpackBinaryBlob(new Uint8Array(existingBest));
      if (parsedBest) {
        prevBestScore = parsedBest.score;
      }
    }

    let updatedBestBackup = false;
    let bestScore = prevBestScore;
    if (params.score >= prevBestScore) {
      await fs.writeFile(tmpBest, blob);
      await fs.rename(tmpBest, bestPath);
      updatedBestBackup = true;
      bestScore = params.score;
    }

    return {
      bytesWritten: blob.byteLength,
      updatedBestBackup,
      currentPath: 'agent_memory/agent_state.bin',
      bestPath: 'agent_memory/agent_best.bin',
      hex64: BigInt.asUintN(64, params.word64).toString(16).padStart(16, '0'),
      bestScore: bestScore < 0 ? params.score : bestScore,
      format: verifiedFrame?.format ?? BINARY_MAGIC,
      crc32: verifiedFrame?.crc32,
    };
  });
}

export async function loadSelfBinaryVault(
  useBestBackup = false,
  dirPath = DEFAULT_MEMORY_DIR
): Promise<BinaryVaultFrame | null> {
  const currentPath = path.join(dirPath, 'agent_state.bin');
  const bestPath = path.join(dirPath, 'agent_best.bin');
  const target = useBestBackup ? bestPath : currentPath;

  const raw = await fs.readFile(target).catch(() => null);
  if (!raw) {
    if (useBestBackup) {
      const fallback = await fs.readFile(currentPath).catch(() => null);
      return fallback ? unpackBinaryBlob(new Uint8Array(fallback)) : null;
    }
    return null;
  }
  return unpackBinaryBlob(new Uint8Array(raw));
}
