import test from 'node:test';
import assert from 'node:assert/strict';
import { DeepReinforcedOnlineLearner } from './reinforcement-binary';
import {
  buildMlSnapshotRecord,
  runSwarmWarmup50,
  type IntradayBar,
  type SolarRadiationPoint,
} from './swarm-warmup';
import { mergeSnapshots, parseImportedSnapshotJson } from './snapshot-storage';

test('runSwarmWarmup50 evaluates >= 50 short-term (25-60s) guesses, noise/slight-increase shifts, solar ties, and produces dated expectations', () => {
  const learner = new DeepReinforcedOnlineLearner(42);
  const startMs = Date.UTC(2026, 11, 2, 10, 0, 0);

  const bars: IntradayBar[] = [];
  let price = 60000;
  for (let i = 0; i < 80; i++) {
    // Gentle upward drift with periodic slight increases and RVOL spikes
    const drift = i % 7 === 0 ? 55 : i % 3 === 0 ? 18 : -8;
    const nextPrice = price + drift;
    const spread = i > 40 ? 45 : 22; // Intentional micro-noise shift in second half
    bars.push({
      openTimeMs: startMs + i * 60_000,
      open: price,
      high: Math.max(price, nextPrice) + spread,
      low: Math.min(price, nextPrice) - spread,
      close: nextPrice,
      volume: i % 10 === 0 ? 28 : 10,
    });
    price = nextPrice;
  }

  const solarDaily: SolarRadiationPoint[] = [
    { openTimeMs: startMs - 86_400_000 * 2, radiationMjM2: 14.2, anomalyPct: 2.1 },
    { openTimeMs: startMs - 86_400_000, radiationMjM2: 17.8, anomalyPct: 11.4 },
    { openTimeMs: startMs, radiationMjM2: 19.1, anomalyPct: 16.5 },
  ];

  const warmup = runSwarmWarmup50({
    learner,
    intradayBars: bars,
    newsPressure: 0.62,
    solarDaily,
    countryName: 'United States',
    symbol: 'BTCUSDT',
    nowMs: startMs + 80 * 60_000,
    minGuesses: 60,
    trainingEpochs: 3,
  });

  assert.ok(warmup.totalGuesses >= 50, `Expected >= 50 guesses, got ${warmup.totalGuesses}`);
  assert.equal(warmup.trainingEpochs, 3);
  assert.equal(warmup.horizonWindowMinSec, 25);
  assert.equal(warmup.horizonWindowMaxSec, 60);
  assert.ok(warmup.audits.every((a) => a.horizonSec >= 25 && a.horizonSec <= 60));
  assert.ok(warmup.accuracyPct >= 0 && warmup.accuracyPct <= 100, `Expected valid honest walk-forward accuracy in [0,100], got ${warmup.accuracyPct}%`);
  assert.ok(typeof warmup.brierScore === 'number' && warmup.brierScore >= 0 && warmup.brierScore <= 1);
  assert.ok(typeof warmup.ece === 'number' && warmup.ece >= 0 && warmup.ece <= 1);
  assert.throws(
    () =>
      runSwarmWarmup50({
        learner,
        intradayBars: bars.slice(0, 5),
        newsPressure: 0.4,
        countryName: 'United States',
        symbol: 'BTCUSDT',
      }),
    /Insufficient real market bars/
  );
  assert.ok(warmup.rvolLatest > 0.3, `Expected stabilized rvolLatest > 0.3, got ${warmup.rvolLatest}`);
  assert.ok(warmup.noiseChangePct > 0, 'Expected measurable micro-noise expansion in second half');
  assert.ok(warmup.slightIncreaseCount > 0, 'Expected detected slight increases');
  assert.ok(warmup.rvolSpikeCount > 0, 'Expected detected RVOL spikes');
  assert.ok(warmup.expectedWindowDate.includes('2026'));
  assert.ok(warmup.expectedTimeRange.includes('UTC'));
  assert.ok(warmup.solarCorrelationNote.includes('MJ/m²'));

  const snap = buildMlSnapshotRecord({
    countryName: 'United States',
    symbol: 'BTCUSDT',
    learner,
    warmup,
    nowMs: startMs + 81 * 60_000,
  });

  assert.equal(snap.totalGuesses, warmup.totalGuesses);
  assert.equal(snap.swarmNodes.length, 9);
  assert.equal(snap.horizonRangeSec, '25–60s');

  const jsonText = JSON.stringify(snap);
  const parsed = parseImportedSnapshotJson(jsonText);
  assert.ok(parsed);
  assert.equal(parsed?.id, snap.id);

  const merged = mergeSnapshots([snap], [snap]);
  assert.equal(merged.length, 1);
});
