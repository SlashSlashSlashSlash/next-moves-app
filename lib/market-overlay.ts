import type { SolarRadiationPoint } from './swarm-warmup';

export interface OhlcRvolBar {
  openTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  rvol: number;
}

export interface SecondaryPricePoint {
  openTimeMs: number;
  close: number;
}

export interface ChartCandlePoint {
  time: number; // UTC unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface ChartValuePoint {
  time: number; // UTC unix seconds
  value: number;
}

export interface ChartHistogramPoint {
  time: number; // UTC unix seconds
  value: number;
  color: string;
}

export interface MarketOverlayBundle {
  candles: ChartCandlePoint[];
  indicatorLine: ChartValuePoint[];
  benchmarkLine: ChartValuePoint[];
  solarLine: ChartValuePoint[];
  noiseBandUpper: ChartValuePoint[];
  noiseBandLower: ChartValuePoint[];
  forecastLine: ChartValuePoint[];
  forecastUpper: ChartValuePoint[];
  forecastLower: ChartValuePoint[];
  rvolHistogram: ChartHistogramPoint[];
}

export const RVOL_SPIKE_COLOR = '#F97316';
export const RVOL_LIFT_COLOR = '#8B5CF6';
export const RVOL_STEADY_COLOR = '#14B8A6';
export const RVOL_CALM_COLOR = '#94A3B8';

const DAY_SEC = 86400;

function toUtcDaySec(ms: number): number {
  const rawSec = Math.floor(ms / 1000);
  return Math.floor(rawSec / DAY_SEC) * DAY_SEC;
}

/**
 * Transforms real multi-source keyless OHLCV bars, green-energy solar irradiance points,
 * and ML predictions into strictly ascending, deduplicated series ready for colorful
 * interactive lightweight-charts overlays.
 */
export function buildMarketOverlaySeries(params: {
  primaryBars: OhlcRvolBar[];
  secondaryPoints?: SecondaryPricePoint[];
  solarPoints?: SolarRadiationPoint[];
  liveRvol?: number;
  predictedShiftPct?: number;
  leadVelocity?: number;
  forecastHorizonDays?: number;
}): MarketOverlayBundle {
  const {
    primaryBars,
    secondaryPoints = [],
    solarPoints = [],
    liveRvol = 1.0,
    predictedShiftPct = 0,
    leadVelocity = 0,
    forecastHorizonDays = 7,
  } = params;

  // Deduplicate & sort strictly ascending by day timestamp
  const byDay = new Map<number, OhlcRvolBar>();
  for (const bar of primaryBars) {
    if (
      !Number.isFinite(bar.openTimeMs) ||
      !Number.isFinite(bar.open) ||
      !Number.isFinite(bar.high) ||
      !Number.isFinite(bar.low) ||
      !Number.isFinite(bar.close)
    ) {
      continue;
    }
    const daySec = toUtcDaySec(bar.openTimeMs);
    byDay.set(daySec, bar);
  }

  const sortedDays = Array.from(byDay.entries()).sort((a, b) => a[0] - b[0]);

  const candles: ChartCandlePoint[] = [];
  const indicatorLine: ChartValuePoint[] = [];
  const noiseBandUpper: ChartValuePoint[] = [];
  const noiseBandLower: ChartValuePoint[] = [];
  const rvolHistogram: ChartHistogramPoint[] = [];

  for (let i = 0; i < sortedDays.length; i++) {
    const [daySec, bar] = sortedDays[i];
    candles.push({
      time: daySec,
      open: Number(bar.open.toFixed(2)),
      high: Number(bar.high.toFixed(2)),
      low: Number(bar.low.toFixed(2)),
      close: Number(bar.close.toFixed(2)),
    });

    // 5-day moving indicator baseline
    const startIdx = Math.max(0, i - 4);
    let sumClose = 0;
    let sumRange = 0;
    for (let j = startIdx; j <= i; j++) {
      sumClose += sortedDays[j][1].close;
      sumRange += Math.max(0, sortedDays[j][1].high - sortedDays[j][1].low);
    }
    const count = i - startIdx + 1;
    const indicatorVal = sumClose / count;
    const avgNoise = sumRange / count;
    indicatorLine.push({
      time: daySec,
      value: Number(indicatorVal.toFixed(2)),
    });
    noiseBandUpper.push({
      time: daySec,
      value: Number((indicatorVal + avgNoise * 0.45).toFixed(2)),
    });
    noiseBandLower.push({
      time: daySec,
      value: Number((indicatorVal - avgNoise * 0.45).toFixed(2)),
    });

    const isLatest = i === sortedDays.length - 1;
    const effectiveRvol = isLatest && Number.isFinite(liveRvol) && liveRvol > 0 ? liveRvol : bar.rvol;
    const color =
      effectiveRvol >= 1.35 || isLatest
        ? RVOL_SPIKE_COLOR
        : effectiveRvol >= 1.1
        ? RVOL_LIFT_COLOR
        : effectiveRvol >= 0.85
        ? RVOL_STEADY_COLOR
        : RVOL_CALM_COLOR;
    rvolHistogram.push({
      time: daySec,
      value: Number(Math.max(0.05, effectiveRvol).toFixed(2)),
      color,
    });
  }

  // Secondary cross-exchange benchmark overlay aligned strictly ascending
  const secByDay = new Map<number, number>();
  for (const pt of secondaryPoints) {
    if (!Number.isFinite(pt.openTimeMs) || !Number.isFinite(pt.close)) continue;
    secByDay.set(toUtcDaySec(pt.openTimeMs), Number(pt.close.toFixed(2)));
  }
  const benchmarkLine: ChartValuePoint[] = [];
  for (const [daySec] of sortedDays) {
    const val = secByDay.get(daySec);
    if (typeof val === 'number') {
      benchmarkLine.push({ time: daySec, value: val });
    }
  }

  // Solar / Green Energy irradiance series (MJ/m²) aligned ascending (supports future 7-day solar forecast too!)
  const solarByDay = new Map<number, number>();
  for (const sp of solarPoints) {
    if (!Number.isFinite(sp.openTimeMs) || !Number.isFinite(sp.radiationMjM2)) continue;
    solarByDay.set(toUtcDaySec(sp.openTimeMs), Number(sp.radiationMjM2.toFixed(2)));
  }
  const solarLine: ChartValuePoint[] = Array.from(solarByDay.entries())
    .sort((a, b) => a[0] - b[0])
    .filter(([daySec]) => sortedDays.length === 0 || daySec >= sortedDays[0][0])
    .map(([time, value]) => ({ time, value }));

  // ML Forecast projection cone extending from the last real candle
  const forecastLine: ChartValuePoint[] = [];
  const forecastUpper: ChartValuePoint[] = [];
  const forecastLower: ChartValuePoint[] = [];

  if (candles.length > 0) {
    const lastCandle = candles[candles.length - 1];
    const lastClose = lastCandle.close;
    const stepMove = predictedShiftPct / 100 / Math.max(1, forecastHorizonDays);

    // Anchor at last realized close so forecast connects seamlessly
    forecastLine.push({ time: lastCandle.time, value: lastClose });
    forecastUpper.push({ time: lastCandle.time, value: lastClose });
    forecastLower.push({ time: lastCandle.time, value: lastClose });

    for (let s = 1; s <= forecastHorizonDays; s++) {
      const futureSec = lastCandle.time + s * DAY_SEC;
      const center = lastClose * (1 + stepMove * s + leadVelocity * 0.0035 * s);
      const spread = lastClose * (0.006 + (s / forecastHorizonDays) * 0.018);

      forecastLine.push({ time: futureSec, value: Number(center.toFixed(2)) });
      forecastUpper.push({ time: futureSec, value: Number((center + spread).toFixed(2)) });
      forecastLower.push({ time: futureSec, value: Number((center - spread).toFixed(2)) });
    }
  }

  return {
    candles,
    indicatorLine,
    benchmarkLine,
    solarLine,
    noiseBandUpper,
    noiseBandLower,
    forecastLine,
    forecastUpper,
    forecastLower,
    rvolHistogram,
  };
}
