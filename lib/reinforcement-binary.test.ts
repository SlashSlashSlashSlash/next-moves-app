import test from 'node:test';
import assert from 'node:assert/strict';
import { packBinaryBlob, unpackBinaryBlob } from './binary-vault';
import {
  DeepReinforcedOnlineLearner,
  STANCE_MIN_HOLD_MS,
  TINY_ERROR_THRESHOLD,
  computeBinaryXorDiff,
  encode24BitAnticipatoryState,
  encode32BitState,
  encode64BitState,
  encodeBinaryState,
  hammingDistance64,
} from './reinforcement-binary';

test('encodeBinaryState, encode24Bit, encode32Bit, and encode64Bit encode exact bitstrings & Hamming distance', () => {
  const zero = encodeBinaryState(0, 12);
  assert.equal(zero.binary, '000000000000');
  assert.equal(zero.decimal, 0);

  const one = encodeBinaryState(1, 12);
  assert.equal(one.binary, '111111111111');
  assert.equal(one.decimal, 4095);

  const xor = computeBinaryXorDiff(zero.binary, one.binary);
  assert.equal(xor.bitMismatches, 12);

  const snap24 = encode24BitAnticipatoryState({
    level01: 0.72,
    leadVelocity: 0.35,
    leadAcceleration: 0.12,
    rvol: 2.5,
    newsPressure: 0.65,
    score01: 0.94,
  });
  assert.equal(snap24.binary24.length, 24);
  assert.equal(snap24.grouped24.split(' ').length, 6);

  const snap32 = encode32BitState({
    rvol: 2.5,
    zScore: 1.5,
    slopePct: 0.8,
    newsPressure: 0.65,
    priorPredPlusPenalty: 0.52,
    tierBitIndex: 0,
  });
  assert.equal(snap32.binary32.length, 32);
  assert.equal(snap32.segments.tier2, '00');

  const s64A = encode64BitState({
    tierIdx: 0,
    graphLevel01: 0.65,
    momentum: 0.2,
    rvol: 2.4,
    newsPressure: 0.55,
    version: 3,
    score100: 94.0,
    failStreak: 1,
    layerSummaryWeights: [0.5, 0.3, 0.15, 0.05],
    layerGains: [1.0, 1.0, 1.0, 1.0],
  });
  const s64B = encode64BitState({
    tierIdx: 0,
    graphLevel01: 0.65,
    momentum: -0.4,
    rvol: 3.8,
    newsPressure: 0.85,
    version: 4,
    score100: 78.0,
    failStreak: 4,
    layerSummaryWeights: [0.5, 0.3, 0.15, 0.05],
    layerGains: [1.0, 1.0, 1.0, 1.0],
  });

  assert.equal(s64A.bits64.length, 64);
  assert.equal(s64A.hex64.length, 16);
  assert.ok(hammingDistance64(s64A.u64, s64B.u64) > 0);
});

test('DeepReinforcedOnlineLearner runs 3-node multi-layer swarm, 8-task rollback, hysteresis, and .bin round-trip', () => {
  const learner = new DeepReinforcedOnlineLearner(7);

  const first = learner.step({
    rvolNorm: 0.9,
    rvolRaw: 3.6,
    zScoreRaw: 2.4,
    slopePctRaw: 1.2,
    tierBitIndex: 0,
    tickVelocityNorm: 0.85,
    bookVacuumNorm: 0.8,
    macroHorizonNorm: 0.75,
    newsIntensity: 0.7,
    momentumEnergy: 0.8,
    realizedTarget01: 0.92,
    selectedTemplateId: 'NM_SURGE_01',
    timestampMs: 1700000000000,
  });

  assert.equal(first.withinThreshold, false);
  assert.ok(first.punishmentSubtracted > 0);
  assert.equal(first.preBinary64.length, 64);
  assert.equal(first.postBinary64.length, 64);
  assert.equal(first.swarmNodes.length, 9);

  // Trigger shock mode + verify hysteresis hold
  const second = learner.step({
    rvolNorm: 0.92,
    rvolRaw: 3.7,
    zScoreRaw: 2.5,
    slopePctRaw: 1.3,
    tierBitIndex: 0,
    tickVelocityNorm: 0.88,
    bookVacuumNorm: 0.82,
    macroHorizonNorm: 0.76,
    newsIntensity: 0.72,
    momentumEnergy: 0.82,
    realizedTarget01: 0.05,
    selectedTemplateId: 'NM_SURGE_01',
    timestampMs: 1700000000000 + 1000,
  });

  assert.equal(second.shockMode, true);
  assert.equal(second.stance, first.stance, 'Stance stays locked inside 15s hold window');

  // Verify 8-task consecutive failure rollback triggers cleanly on the 8th consecutive miss
  learner.forceSwarmFailStreakForTest(7);
  const rollbackStep = learner.step({
    rvolNorm: 0.1,
    rvolRaw: 0.4,
    zScoreRaw: -2.0,
    slopePctRaw: -1.5,
    tierBitIndex: 1,
    tickVelocityNorm: 0.1,
    bookVacuumNorm: 0.1,
    macroHorizonNorm: 0.2,
    newsIntensity: 0.1,
    momentumEnergy: 0.1,
    realizedTarget01: 0.99,
    selectedTemplateId: 'NM_SURGE_01',
    timestampMs: 1700000000000 + 2000,
  });
  assert.ok(rollbackStep.rollbacks >= 1, 'Expected automatic checkpoint rollback after 8 straight failures');

  // Verify convergence back inside tolerance
  let latest = rollbackStep;
  for (let i = 1; i <= 10; i++) {
    latest = learner.step({
      rvolNorm: 0.9,
      rvolRaw: 3.6,
      zScoreRaw: 2.4,
      slopePctRaw: 1.2,
      tierBitIndex: 0,
      tickVelocityNorm: 0.85,
      bookVacuumNorm: 0.8,
      macroHorizonNorm: 0.75,
      newsIntensity: 0.7,
      momentumEnergy: 0.8,
      realizedTarget01: 0.92,
      selectedTemplateId: 'NM_SURGE_01',
      timestampMs: 1700000000000 + STANCE_MIN_HOLD_MS + i * 1000,
    });
  }

  assert.ok(
    latest.residualError <= TINY_ERROR_THRESHOLD,
    `Expected convergence <= ${TINY_ERROR_THRESHOLD}, got ${latest.residualError}`
  );

  // Round-trip through .bin frame
  const binExport = learner.exportBinarySaveParams();
  const frame = unpackBinaryBlob(packBinaryBlob(binExport));
  assert.ok(frame);
  const restored = new DeepReinforcedOnlineLearner(7);
  restored.hydrateState(learner.exportState());
  restored.hydrateFromBinaryFrame(frame);
  assert.equal(restored.getState().lastHex64, frame.hex64);
});
