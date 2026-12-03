import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMarketOverlaySeries,
  RVOL_SPIKE_COLOR,
  RVOL_STEADY_COLOR,
  type OhlcRvolBar,
} from './market-overlay';

describe('buildMarketOverlaySeries (Real Multi-Source Keyless Graph Overlays)', () => {
  it('deduplicates, sorts strictly ascending, aligns cross-exchange benchmark & solar energy, and builds ML forecast cone', () => {
    const baseMs = Date.UTC(2026, 5, 1, 0, 0, 0);
    const dayMs = 86_400_000;

    // Deliberately unsorted + duplicate day to verify deterministic sorting & deduplication
    const bars: OhlcRvolBar[] = [
      {
        openTimeMs: baseMs + 2 * dayMs,
        open: 61000,
        high: 62200,
        low: 60500,
        close: 61800,
        volume: 1500,
        rvol: 1.52,
      },
      {
        openTimeMs: baseMs,
        open: 60000,
        high: 60800,
        low: 59500,
        close: 60400,
        volume: 900,
        rvol: 0.9,
      },
      {
        openTimeMs: baseMs + dayMs,
        open: 60400,
        high: 61200,
        low: 60100,
        close: 61000,
        volume: 1000,
        rvol: 1.0,
      },
      {
        openTimeMs: baseMs + dayMs + 3600_000,
        open: 60400,
        high: 61300,
        low: 60100,
        close: 61100,
        volume: 1050,
        rvol: 1.05,
      },
    ];

    const secondary = [
      { openTimeMs: baseMs, close: 60390 },
      { openTimeMs: baseMs + 2 * dayMs, close: 61780 },
    ];

    const solarPoints = [
      { openTimeMs: baseMs, radiationMjM2: 18.4, anomalyPct: 5.0 },
      { openTimeMs: baseMs + dayMs, radiationMjM2: 21.1, anomalyPct: 12.2 },
    ];

    const overlay = buildMarketOverlaySeries({
      primaryBars: bars,
      secondaryPoints: secondary,
      solarPoints,
      liveRvol: 2.1,
      predictedShiftPct: 3.5,
      leadVelocity: 0.2,
      forecastHorizonDays: 5,
    });

    assert.equal(overlay.candles.length, 3);
    assert.ok(overlay.candles[0].time < overlay.candles[1].time);
    assert.ok(overlay.candles[1].time < overlay.candles[2].time);

    assert.equal(overlay.indicatorLine.length, 3);
    assert.equal(overlay.noiseBandUpper.length, 3);
    assert.equal(overlay.noiseBandLower.length, 3);
    assert.equal(overlay.benchmarkLine.length, 2);
    assert.equal(overlay.solarLine.length, 2);

    // Anchor + 5 future daily points
    assert.equal(overlay.forecastLine.length, 6);
    assert.equal(overlay.forecastUpper.length, 6);
    assert.equal(overlay.forecastLower.length, 6);
    assert.ok(overlay.forecastLine[5].time > overlay.candles[2].time);
    assert.ok(overlay.forecastUpper[5].value > overlay.forecastLine[5].value);
    assert.ok(overlay.forecastLower[5].value < overlay.forecastLine[5].value);

    // Latest bar reflects vibrant RVOL spike color
    assert.equal(overlay.rvolHistogram[2].value, 2.1);
    assert.equal(overlay.rvolHistogram[2].color, RVOL_SPIKE_COLOR);
    assert.equal(overlay.rvolHistogram[0].color, RVOL_STEADY_COLOR);
  });
});
