import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { loadSelfBinaryVault, saveSelfBinaryVault } from '@/lib/binary-vault-server';
import type { PersistedNextMovesState } from '@/lib/reinforcement-binary';
import { pruneSnapshotsBounded, type MlSnapshotRecord } from '@/lib/swarm-warmup';

const MEMORY_DIR = path.join(process.cwd(), 'agent_memory');
const STATE_PATH = path.join(MEMORY_DIR, 'next_moves_state.json');
const SNAPSHOTS_PATH = path.join(MEMORY_DIR, 'ml_snapshots_history.json');
const MAX_SNAPSHOTS_RETENTION = 40;
const MAX_BIT_PENALTIES_RETENTION = 256;

function pruneBitPenaltiesMap(raw: Record<string, number> | undefined): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const entries = Object.entries(raw).filter(
    ([, v]) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) >= 0.005
  );
  if (entries.length <= MAX_BIT_PENALTIES_RETENTION) {
    return Object.fromEntries(entries);
  }
  entries.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  return Object.fromEntries(entries.slice(0, MAX_BIT_PENALTIES_RETENTION));
}

async function readSnapshotsLedger(): Promise<MlSnapshotRecord[]> {
  try {
    const raw = await fs.readFile(SNAPSHOTS_PATH, 'utf8');
    const parsed = JSON.parse(raw) as MlSnapshotRecord[];
    return Array.isArray(parsed) ? pruneSnapshotsBounded(parsed, MAX_SNAPSHOTS_RETENTION) : [];
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  try {
    const useBest = req.nextUrl.searchParams.get('best') === '1';
    const [rawJson, binFrame, snapshots] = await Promise.all([
      fs.readFile(STATE_PATH, 'utf8').catch(() => null),
      loadSelfBinaryVault(useBest, MEMORY_DIR),
      readSnapshotsLedger(),
    ]);

    const state = rawJson ? (JSON.parse(rawJson) as PersistedNextMovesState) : null;
    const binaryFrame = binFrame
      ? {
          version: binFrame.version,
          hex64: binFrame.hex64,
          bin64: binFrame.bin64,
          score: binFrame.score,
          punishmentTotal: binFrame.punishmentTotal,
          rollbacks: binFrame.rollbacks,
          weights: binFrame.weights,
          byteLength: binFrame.byteLength,
          format: binFrame.format ?? 'BINSNAP2',
          verified: binFrame.verified ?? true,
        }
      : null;

    return NextResponse.json({ state, binaryFrame, snapshots });
  } catch {
    return NextResponse.json({ state: null, binaryFrame: null, snapshots: [] });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      state?: PersistedNextMovesState;
      latestBin32?: string;
      horizonTier?: string;
      snapshotRecord?: MlSnapshotRecord;
      binarySave?: {
        version: number;
        word64Hex: string;
        score: number;
        punishmentTotal: number;
        rollbacks: number;
        weights: number[];
      };
    };

    if (!body.state) {
      return NextResponse.json({ saved: false, error: 'Missing state payload' }, { status: 400 });
    }

    await fs.mkdir(MEMORY_DIR, { recursive: true });
    const prunedState: PersistedNextMovesState = {
      ...body.state,
      bitPenalties: pruneBitPenaltiesMap(body.state.bitPenalties),
    };
    const tmpJson = `${STATE_PATH}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fs.writeFile(
      tmpJson,
      JSON.stringify(
        {
          ...prunedState,
          latestBin32: body.latestBin32 ?? null,
          horizonTier: body.horizonTier ?? null,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      'utf8'
    );
    await fs.rename(tmpJson, STATE_PATH);

    let vaultMeta = null;
    if (body.binarySave) {
      const cleanHex = body.binarySave.word64Hex.replace(/[^0-9a-fA-F]/g, '') || '0';
      const word64 = BigInt('0x' + cleanHex);
      vaultMeta = await saveSelfBinaryVault(
        {
          version: body.binarySave.version,
          word64,
          score: body.binarySave.score,
          punishmentTotal: body.binarySave.punishmentTotal,
          rollbacks: body.binarySave.rollbacks,
          weights: body.binarySave.weights,
        },
        MEMORY_DIR
      );
    }

    let snapshots: MlSnapshotRecord[] | undefined;
    if (body.snapshotRecord && typeof body.snapshotRecord.id === 'string') {
      const existing = await readSnapshotsLedger();
      const filtered = existing.filter((s) => s.id !== body.snapshotRecord?.id);
      snapshots = pruneSnapshotsBounded(
        [body.snapshotRecord, ...filtered],
        MAX_SNAPSHOTS_RETENTION
      );
      const tmpSnap = `${SNAPSHOTS_PATH}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
      await fs.writeFile(tmpSnap, JSON.stringify(snapshots, null, 2), 'utf8');
      await fs.rename(tmpSnap, SNAPSHOTS_PATH);
    }

    return NextResponse.json({ saved: true, vaultMeta, snapshots });
  } catch (err) {
    return NextResponse.json(
      { saved: false, error: err instanceof Error ? err.message : 'Save failed' },
      { status: 500 }
    );
  }
}
