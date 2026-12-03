import type { MlSnapshotRecord } from './swarm-warmup';

const LOCAL_SNAPSHOTS_KEY = 'next_moves_ml_snapshots_v1';
const MAX_LOCAL_SNAPSHOTS = 40;

export function mergeSnapshots(
  primaryList: MlSnapshotRecord[],
  secondaryList: MlSnapshotRecord[]
): MlSnapshotRecord[] {
  const byId = new Map<string, MlSnapshotRecord>();
  for (const item of [...secondaryList, ...primaryList]) {
    if (!item || typeof item.id !== 'string' || !item.persistedState) continue;
    const existing = byId.get(item.id);
    if (!existing || item.savedAtMs >= existing.savedAtMs) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => b.savedAtMs - a.savedAtMs)
    .slice(0, MAX_LOCAL_SNAPSHOTS);
}

export function loadLocalSnapshots(): MlSnapshotRecord[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MlSnapshotRecord[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s) => s && typeof s.id === 'string' && Boolean(s.persistedState));
  } catch {
    return [];
  }
}

export function saveLocalSnapshotList(list: MlSnapshotRecord[]): MlSnapshotRecord[] {
  const trimmed = mergeSnapshots(list, []);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(LOCAL_SNAPSHOTS_KEY, JSON.stringify(trimmed));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
  return trimmed;
}

export function saveLocalSnapshot(record: MlSnapshotRecord): MlSnapshotRecord[] {
  const existing = loadLocalSnapshots();
  return saveLocalSnapshotList([record, ...existing]);
}

export function downloadSnapshotJsonFile(record: MlSnapshotRecord): void {
  if (typeof window === 'undefined') return;
  const blob = new Blob([JSON.stringify(record, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeCountry = record.countryName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  link.href = url;
  link.download = `next-moves-ml-snapshot-${safeCountry}-v${record.version}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseImportedSnapshotJson(rawText: string): MlSnapshotRecord | null {
  try {
    const parsed = JSON.parse(rawText) as MlSnapshotRecord;
    if (
      parsed &&
      typeof parsed.id === 'string' &&
      parsed.persistedState &&
      typeof parsed.persistedState.version === 'number'
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}
