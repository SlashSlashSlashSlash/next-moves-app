export type HorizonTier = '8Y' | '4Y' | '2Y' | '1Y' | '6M' | '90D' | '30D' | '7D';

export interface HorizonWindowSpec {
  tier: HorizonTier;
  shortLabel: '8y' | '4y' | '2y' | '1y' | '6m' | '90d' | '30d' | '7d';
  label: string;
  days: number;
  tierBitIndex: 0 | 1 | 2 | 3;
}

export const HORIZON_CASCADE: HorizonWindowSpec[] = [
  { tier: '8Y', shortLabel: '8y', label: 'Past 8 Years', days: 2920, tierBitIndex: 0 },
  { tier: '4Y', shortLabel: '4y', label: 'Past 4 Years', days: 1460, tierBitIndex: 0 },
  { tier: '2Y', shortLabel: '2y', label: 'Past 2 Years', days: 730, tierBitIndex: 1 },
  { tier: '1Y', shortLabel: '1y', label: 'Past 1 Year', days: 365, tierBitIndex: 2 },
  { tier: '6M', shortLabel: '6m', label: 'Past 6 Months', days: 182, tierBitIndex: 3 },
  { tier: '90D', shortLabel: '90d', label: 'Past 90 Days', days: 90, tierBitIndex: 3 },
  { tier: '30D', shortLabel: '30d', label: 'Past 30 Days', days: 30, tierBitIndex: 3 },
  { tier: '7D', shortLabel: '7d', label: 'Past 7 Days', days: 7, tierBitIndex: 3 },
];

export interface HistoricalKline {
  openTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface HorizonCascadeMetric {
  tier: HorizonTier;
  shortLabel: HorizonWindowSpec['shortLabel'];
  label: string;
  avgDailyVolume: number;
  realizedDispersionPct: number;
  slopePct: number;
  volumePercentile: number;
  sampleBars: number;
}

export interface HorizonSummary {
  symbol: string;
  primaryTier: HorizonTier;
  primaryShortLabel: HorizonWindowSpec['shortLabel'];
  primaryLabel: string;
  primaryTierBitIndex: 0 | 1 | 2 | 3;
  availableYears: number;
  cascadeTiers: HorizonCascadeMetric[];
  macroBaselineNorm: number; // 0..1 normalized context for ML learner
  primarySlopePct: number;
  computedAtMs: number;
}

/**
 * Cascading historical horizon selector:
 * 8y -> if younger than 8y, 4y -> 2y -> 1y -> 6m -> 90d -> 30d -> 7d.
 */
export function resolveCascadingHorizon(
  oldestTimestampMs: number,
  nowMs = Date.now()
): { primary: HorizonWindowSpec; availableYears: number; validTiers: HorizonWindowSpec[] } {
  const ageDays = Math.max(0, (nowMs - oldestTimestampMs) / (1000 * 60 * 60 * 24));
  const availableYears = Number((ageDays / 365.25).toFixed(2));

  // Small 15-day tolerance on multi-year spans so 7.97y counts as 8y cleanly
  const validTiers = HORIZON_CASCADE.filter((spec) => {
    const tolerance = spec.days >= 365 ? 15 : 2;
    return ageDays >= spec.days - tolerance;
  });

  if (validTiers.length === 0) {
    const fallback = HORIZON_CASCADE[HORIZON_CASCADE.length - 1];
    return {
      primary: fallback,
      availableYears,
      validTiers: [fallback],
    };
  }

  return {
    primary: validTiers[0],
    availableYears,
    validTiers,
  };
}

export function summarizeHorizonBaselines(
  symbol: string,
  monthlyKlines: HistoricalKline[],
  dailyKlines: HistoricalKline[],
  nowMs = Date.now()
): HorizonSummary {
  const oldestMs =
    monthlyKlines.length > 0
      ? monthlyKlines[0].openTimeMs
      : dailyKlines.length > 0
        ? dailyKlines[0].openTimeMs
        : nowMs - 180 * 24 * 60 * 60 * 1000;

  const { primary, availableYears, validTiers } = resolveCascadingHorizon(oldestMs, nowMs);

  const combinedSource = dailyKlines.length > 0 ? dailyKlines : monthlyKlines;
  const latestBar = combinedSource[combinedSource.length - 1];
  const latestVol = latestBar?.volume ?? 0;

  const cascadeTiers: HorizonCascadeMetric[] = validTiers.map((spec) => {
    const cutoffMs = nowMs - spec.days * 24 * 60 * 60 * 1000;
    const useMonthly = spec.days > 365 && monthlyKlines.length >= 12;
    const subset = (useMonthly ? monthlyKlines : dailyKlines).filter(
      (k) => k.openTimeMs >= cutoffMs
    );

    const bars = subset.length > 0 ? subset : combinedSource;
    const avgVolRaw =
      bars.reduce((acc, k) => acc + k.volume, 0) / Math.max(1, bars.length);
    const avgDailyVolume = useMonthly ? avgVolRaw / 30 : avgVolRaw;

    const dispersions = bars.map((k) =>
      k.open > 0 ? ((k.high - k.low) / k.open) * 100 : 0
    );
    const realizedDispersionPct =
      dispersions.reduce((a, b) => a + b, 0) / Math.max(1, dispersions.length);

    const firstClose = bars[0]?.close ?? 0;
    const lastClose = bars[bars.length - 1]?.close ?? firstClose;
    const rawSlopePct =
      firstClose > 0 ? ((lastClose - firstClose) / (firstClose * Math.max(1, bars.length - 1))) * 100 : 0;

    const belowCount = bars.filter((k) => {
      const comparable = useMonthly ? k.volume / 30 : k.volume;
      return comparable <= latestVol;
    }).length;
    const volumePercentile =
      bars.length > 0 ? Math.round((belowCount / bars.length) * 100) : 50;

    return {
      tier: spec.tier,
      shortLabel: spec.shortLabel,
      label: spec.label,
      avgDailyVolume: Number(avgDailyVolume.toFixed(2)),
      realizedDispersionPct: Number(realizedDispersionPct.toFixed(2)),
      slopePct: Number(rawSlopePct.toFixed(3)),
      volumePercentile,
      sampleBars: bars.length,
    };
  });

  const primaryMetrics = cascadeTiers[0];
  const macroBaselineNorm = Math.max(
    0,
    Math.min(1, (primaryMetrics?.volumePercentile ?? 50) / 100)
  );

  return {
    symbol,
    primaryTier: primary.tier,
    primaryShortLabel: primary.shortLabel,
    primaryLabel: primary.label,
    primaryTierBitIndex: primary.tierBitIndex,
    availableYears,
    cascadeTiers,
    macroBaselineNorm,
    primarySlopePct: primaryMetrics?.slopePct ?? 0,
    computedAtMs: nowMs,
  };
}
