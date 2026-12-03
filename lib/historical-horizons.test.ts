import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCascadingHorizon, summarizeHorizonBaselines } from './historical-horizons';
import { composeMlNewsFeed } from './news-ml-composer';
import { AdaptiveMicrostructureEngine } from './adaptive-engine';
import { computeCombinedAlertScore } from './geopolitics';
import { DeepReinforcedOnlineLearner } from './reinforcement-binary';

const DAY_MS = 24 * 60 * 60 * 1000;

test('resolveCascadingHorizon cascades 8Y -> 4Y -> 2Y -> 1Y -> 6M -> 90D -> 30D -> 7D based on asset age', () => {
  const now = 1700000000000;

  assert.equal(resolveCascadingHorizon(now - 3000 * DAY_MS, now).primary.shortLabel, '8y');
  assert.equal(resolveCascadingHorizon(now - 1800 * DAY_MS, now).primary.shortLabel, '4y');
  assert.equal(resolveCascadingHorizon(now - 900 * DAY_MS, now).primary.shortLabel, '2y');
  assert.equal(resolveCascadingHorizon(now - 450 * DAY_MS, now).primary.shortLabel, '1y');
  assert.equal(resolveCascadingHorizon(now - 200 * DAY_MS, now).primary.shortLabel, '6m');
  assert.equal(resolveCascadingHorizon(now - 100 * DAY_MS, now).primary.shortLabel, '90d');
  assert.equal(resolveCascadingHorizon(now - 45 * DAY_MS, now).primary.shortLabel, '30d');
  assert.equal(resolveCascadingHorizon(now - 10 * DAY_MS, now).primary.shortLabel, '7d');
});

test('composeMlNewsFeed generates Next Moves news and spoken broadcast scripts without directional rise/fall claims', () => {
  const now = 1700000000000;
  const monthly = Array.from({ length: 60 }, (_, idx) => ({
    openTimeMs: now - (60 - idx) * 30 * DAY_MS,
    open: 30000 + idx * 500,
    high: 31000 + idx * 500,
    low: 29500 + idx * 500,
    close: 30500 + idx * 500,
    volume: 100000 + idx * 1000,
  }));

  const horizon = summarizeHorizonBaselines('BTCUSDT', monthly, [], now);
  assert.equal(horizon.primaryTier, '4Y');
  assert.equal(horizon.primaryShortLabel, '4y');

  const engine = new AdaptiveMicrostructureEngine('BTCUSDT');
  const snap = engine.getSnapshot();
  const combined = computeCombinedAlertScore(snap.marketScore, 0.4, 0.7);
  const learner = new DeepReinforcedOnlineLearner(42);
  const reinforcement = learner.step({
    rvolNorm: 0.45,
    rvolRaw: snap.rvol,
    zScoreRaw: snap.zScore,
    slopePctRaw: horizon.primarySlopePct,
    tierBitIndex: horizon.primaryTierBitIndex,
    tickVelocityNorm: 0.25,
    bookVacuumNorm: 0.15,
    macroHorizonNorm: horizon.macroBaselineNorm,
    newsIntensity: 0.4,
    momentumEnergy: 0.2,
    realizedTarget01: snap.marketScore,
    selectedTemplateId: 'NM_DRIFT_01',
    timestampMs: now,
  });

  const articles = composeMlNewsFeed({
    symbol: 'BTCUSDT',
    telemetry: snap,
    horizon,
    reinforcement,
    geopolitics: null,
    combinedAlert: combined,
    nowMs: now,
  });

  assert.ok(articles.length >= 3);
  assert.ok(articles[0].talkScript && articles[0].talkScript.length > 20);
  const fullText = articles
    .map((a) => `${a.headline} ${a.deck} ${a.bodyParagraphs.join(' ')} ${a.talkScript ?? ''}`)
    .join(' ')
    .toLowerCase();
  assert.equal(fullText.includes('will rise'), false);
  assert.ok(articles.some((a) => a.sources.some((s) => s.includes('32-Bit') || s.includes('64-Bit'))));
});
