import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AdaptiveMicrostructureEngine,
  NO_TX_MODE,
  assertNoExecution,
} from './adaptive-engine';

test('NO_TX_MODE is permanently true and execution is hard-locked', () => {
  assert.equal(NO_TX_MODE, true);
  assert.equal(assertNoExecution(), true);
  const engine = new AdaptiveMicrostructureEngine('BTCUSDT');
  assert.equal(engine.noTxMode, true);
});

test('EWMA adaptive baseline adjusts continuously and triggers 3.2-sigma anomaly', () => {
  const engine = new AdaptiveMicrostructureEngine('BTCUSDT');
  const baseTime = 1700000000000;

  // Feed 40 quiet ticks so meanVol stabilizes around ~0.02
  for (let i = 0; i < 40; i++) {
    engine.updateTick({
      symbol: 'BTCUSDT',
      qty: 0.02 + (i % 3) * 0.002,
      price: 90000 + i * 0.5,
      isBuyerMaker: i % 2 === 0,
      exchangeTimeMs: baseTime + i * 250,
    });
  }

  const quietSnap = engine.getSnapshot();
  assert.equal(quietSnap.totalTicks, 40);
  assert.ok(quietSnap.meanVol < 0.05);

  // Feed a huge institutional buy aggressor surge
  const surgeSnap = engine.updateTick({
    symbol: 'BTCUSDT',
    qty: 4.5,
    price: 90120,
    isBuyerMaker: false,
    exchangeTimeMs: baseTime + 15000,
  });

  assert.ok(surgeSnap.zScore > 3.2, `Expected zScore > 3.2, got ${surgeSnap.zScore}`);
  assert.ok(surgeSnap.latestAnomaly?.triggered, 'Expected adaptive anomaly to trigger');
  assert.equal(surgeSnap.latestAnomaly?.side, 'BUY_AGGRESSOR');
  assert.equal(surgeSnap.ghostSignals.length, 1);
  assert.equal(surgeSnap.ghostSignals[0].outcome5s, 'PENDING');
});

test('Ghost outcomes evaluate at T0+5s and update feature weights without executing trades', () => {
  const engine = new AdaptiveMicrostructureEngine('BTCUSDT');
  const t0 = 1700000000000;

  for (let i = 0; i < 30; i++) {
    engine.updateTick({
      symbol: 'BTCUSDT',
      qty: 0.015,
      price: 90000,
      isBuyerMaker: false,
      exchangeTimeMs: t0 + i * 100,
    });
  }

  const beforeWeights = { ...engine.getSnapshot().weights };

  // Trigger BUY_AGGRESSOR anomaly at t0 + 5000
  engine.updateTick({
    symbol: 'BTCUSDT',
    qty: 3.5,
    price: 90000,
    isBuyerMaker: false,
    exchangeTimeMs: t0 + 5000,
  });

  // 6 seconds later, price moved up (+0.1%), confirming the buy aggressor signal
  const afterSnap = engine.updateTick({
    symbol: 'BTCUSDT',
    qty: 0.02,
    price: 90090,
    isBuyerMaker: false,
    exchangeTimeMs: t0 + 11500,
  });

  assert.equal(afterSnap.ghostSignals[0].outcome5s, 'CONFIRMED');
  assert.equal(afterSnap.ghostSignals[0].weightAdjustmentApplied, true);
  assert.equal(afterSnap.ghostAccuracyPct, 100);

  // Sum of normalized weights remains 1.0
  const weightSum =
    afterSnap.weights.volumeZ +
    afterSnap.weights.rvol +
    afterSnap.weights.bookImbalance +
    afterSnap.weights.tpsVelocity;
  assert.ok(Math.abs(weightSum - 1) < 1e-6);
  assert.notDeepEqual(afterSnap.weights, beforeWeights);
});

test('Order-book depth updates bookImbalance and liquidityVacuum', () => {
  const engine = new AdaptiveMicrostructureEngine('ETHUSDT');
  engine.updateDepth({ bidVolumeTop10: 100, askVolumeTop10: 100 });
  assert.equal(engine.getSnapshot().bookImbalance, 0);

  // Ask wall disappears (liquidity vacuum + strong bid imbalance)
  engine.updateDepth({ bidVolumeTop10: 85, askVolumeTop10: 15, canceledRatio: 0.7 });
  const snap = engine.getSnapshot();
  assert.ok(snap.bookImbalance > 0.6);
  assert.ok(snap.liquidityVacuum > 0.2);
});
