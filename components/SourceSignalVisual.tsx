'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createChart, LineStyle, type IChartApi, type UTCTimestamp } from 'lightweight-charts';
import { ArrowUpRight, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import type { HorizonSummary } from '@/lib/historical-horizons';
import type { AdaptiveTelemetrySnapshot } from '@/lib/adaptive-engine';
import type { DeepReinforcementRecord } from '@/lib/reinforcement-binary';
import type { SolarRadiationPoint, SwarmWarmupSummary } from '@/lib/swarm-warmup';
import {
  buildMarketOverlaySeries,
  type OhlcRvolBar,
  type SecondaryPricePoint,
} from '@/lib/market-overlay';
import { MermaidArticleDiagram } from './MermaidArticleDiagram';

export type DailyMarketPoint = OhlcRvolBar;
export type SecondaryDailyPoint = SecondaryPricePoint;

export interface SourceLinkItem {
  label: string;
  url?: string;
}

interface SourceSignalVisualProps {
  symbol: string;
  countryName: string;
  articleHeadline: string;
  publishedDateStr: string;
  recentDaily: DailyMarketPoint[];
  secondaryDaily?: SecondaryDailyPoint[];
  solarDaily?: SolarRadiationPoint[];
  graphSources?: string[];
  horizon: HorizonSummary | null;
  telemetry: AdaptiveTelemetrySnapshot | null;
  reinforcement: DeepReinforcementRecord | null;
  warmupSummary: SwarmWarmupSummary | null;
  likelihoodPct: number;
  forecastSummary?: string;
  expectedDate?: string;
  expectedTimeRange?: string;
  expectedBoomNote?: string;
  greenEnergyLink?: string;
  articleSources: SourceLinkItem[];
}

function formatReadableActivity(rvol: number): string {
  if (rvol >= 2.0) return 'Heavy activity surge';
  if (rvol >= 1.35) return 'Noticeable RVOL rise';
  if (rvol <= 0.65) return 'Quiet trading pace';
  return 'Steady market pace';
}

function formatReadableIndicator(regime?: string): string {
  switch (regime) {
    case 'VOLATILITY_SURGE':
      return 'Heightened swings';
    case 'BREAKOUT_DRIFT':
      return 'Directional drift';
    case 'ACCUMULATION':
      return 'Slight steady build';
    default:
      return 'Calm baseline';
  }
}

function formatUtcDate(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function SourceSignalVisual({
  symbol,
  countryName,
  articleHeadline,
  publishedDateStr,
  recentDaily,
  secondaryDaily = [],
  solarDaily = [],
  graphSources = [],
  horizon,
  telemetry,
  reinforcement,
  warmupSummary,
  likelihoodPct,
  forecastSummary,
  expectedDate,
  expectedTimeRange,
  expectedBoomNote,
  greenEnergyLink,
  articleSources,
}: SourceSignalVisualProps) {
  const chartHostRef = useRef<HTMLDivElement | null>(null);

  const [showIndicator, setShowIndicator] = useState<boolean>(true);
  const [showForecast, setShowForecast] = useState<boolean>(true);
  const [showRvol, setShowRvol] = useState<boolean>(true);
  const [showBenchmark, setShowBenchmark] = useState<boolean>(true);
  const [showSolar, setShowSolar] = useState<boolean>(true);
  const [sourcesExpanded, setSourcesExpanded] = useState<boolean>(false);
  const [hoverInfo, setHoverInfo] = useState<{
    date: string;
    close: number;
    rvol?: number;
    indicator?: number;
    benchmark?: number;
    solar?: number;
  } | null>(null);

  const hasMatureLiveTicks = (telemetry?.totalTicks ?? 0) >= 45 && (telemetry?.rvol ?? 0) >= 0.45;
  const fallbackDailyRvol = recentDaily[recentDaily.length - 1]?.rvol;
  const liveRvol = hasMatureLiveTicks
    ? telemetry?.rvol ?? 1.0
    : warmupSummary?.rvolLatest ?? fallbackDailyRvol ?? telemetry?.rvol ?? 1.0;
  const leadVelocity = reinforcement?.leadVelocity ?? 0;
  const predShiftPct =
    ((reinforcement?.predicted01 ?? 0.5) - 0.5) * 8 + (horizon?.primarySlopePct ?? 0) * 0.25;
  const indicatorLabel = formatReadableIndicator(telemetry?.regime);
  const activityLabel = formatReadableActivity(liveRvol);
  const windowLabel = horizon?.primaryLabel ?? 'Past 1 Year';

  const resolvedExpectedDate =
    expectedDate || warmupSummary?.expectedWindowDate || publishedDateStr;
  const resolvedTimeRange =
    expectedTimeRange || warmupSummary?.expectedTimeRange || '14:00–15:30 UTC';
  const resolvedSwarmAcc = warmupSummary?.accuracyPct ?? 72;
  const resolvedGuesses = warmupSummary?.totalGuesses ?? 50;
  const resolvedNoisePct = warmupSummary?.noiseChangePct ?? 0;
  const resolvedSlightPct = warmupSummary?.slightIncreaseRatePct ?? 0;
  const resolvedSolarAvg = warmupSummary?.solarAvgMjM2 ?? 14.5;
  const resolvedSolarAnomaly = warmupSummary?.solarAnomalyPct ?? 0;

  const overlayBundle = useMemo(
    () =>
      buildMarketOverlaySeries({
        primaryBars: recentDaily,
        secondaryPoints: secondaryDaily,
        solarPoints: solarDaily,
        liveRvol,
        predictedShiftPct: predShiftPct,
        leadVelocity,
        forecastHorizonDays: 7,
      }),
    [recentDaily, secondaryDaily, solarDaily, liveRvol, predShiftPct, leadVelocity]
  );

  const latestSummary = useMemo(() => {
    const lastCandle = overlayBundle.candles[overlayBundle.candles.length - 1];
    const lastInd = overlayBundle.indicatorLine[overlayBundle.indicatorLine.length - 1];
    const lastRvol = overlayBundle.rvolHistogram[overlayBundle.rvolHistogram.length - 1];
    const lastBench = overlayBundle.benchmarkLine[overlayBundle.benchmarkLine.length - 1];
    const lastSolar = overlayBundle.solarLine[overlayBundle.solarLine.length - 1];
    if (!lastCandle) return null;
    return {
      date: formatUtcDate(lastCandle.time),
      close: lastCandle.close,
      rvol: lastRvol?.value,
      indicator: lastInd?.value,
      benchmark: lastBench?.value,
      solar: lastSolar?.value,
    };
  }, [overlayBundle]);

  useEffect(() => {
    const host = chartHostRef.current;
    if (!host || overlayBundle.candles.length === 0) return;

    const chart: IChartApi = createChart(host, {
      width: host.clientWidth || 640,
      height: 360,
      layout: {
        background: { color: '#FFFFFF' },
        textColor: '#374151',
        fontFamily: 'var(--font-sans), sans-serif',
        fontSize: 11,
      },
      localization: {
        dateFormat: 'MMM dd, yyyy',
      },
      grid: {
        vertLines: { color: '#F1F5F9' },
        horzLines: { color: '#F1F5F9' },
      },
      leftPriceScale: {
        visible: showSolar && overlayBundle.solarLine.length > 0,
        borderColor: '#E5E7EB',
        scaleMargins: {
          top: 0.14,
          bottom: showRvol ? 0.28 : 0.12,
        },
      },
      rightPriceScale: {
        borderColor: '#E5E7EB',
        scaleMargins: {
          top: 0.08,
          bottom: showRvol ? 0.26 : 0.08,
        },
      },
      timeScale: {
        borderColor: '#E5E7EB',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
      },
      crosshair: {
        vertLine: { color: '#7C3AED', style: LineStyle.Dashed, width: 1 },
        horzLine: { color: '#2563EB', style: LineStyle.Dashed, width: 1 },
      },
    });

    // 1. Vivid Colorful Real OHLC Candlesticks (Emerald Up / Crimson Down)
    const candleSeries = chart.addCandlestickSeries({
      upColor: '#10B981',
      downColor: '#EF4444',
      borderUpColor: '#047857',
      borderDownColor: '#B91C1C',
      wickUpColor: '#047857',
      wickDownColor: '#B91C1C',
    });
    candleSeries.setData(
      overlayBundle.candles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    // 2. Electric Blue Moving Indicator + Indigo/Rose Dual Noise Envelope
    const indicatorSeries = showIndicator
      ? chart.addLineSeries({
          color: '#2563EB',
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          priceLineVisible: false,
          lastValueVisible: false,
        })
      : null;
    if (indicatorSeries) {
      indicatorSeries.setData(
        overlayBundle.indicatorLine.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: pt.value,
        }))
      );
      const noiseUpperSeries = chart.addLineSeries({
        color: 'rgba(99, 102, 241, 0.55)',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      noiseUpperSeries.setData(
        overlayBundle.noiseBandUpper.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: pt.value,
        }))
      );
      const noiseLowerSeries = chart.addLineSeries({
        color: 'rgba(236, 72, 153, 0.50)',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      noiseLowerSeries.setData(
        overlayBundle.noiseBandLower.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: pt.value,
        }))
      );
    }

    // 3. Cyan Cross-Exchange Benchmark Overlay (Coinbase / Kraken Public API)
    const benchmarkSeries =
      showBenchmark && overlayBundle.benchmarkLine.length > 0
        ? chart.addLineSeries({
            color: '#06B6D4',
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            priceLineVisible: false,
            lastValueVisible: false,
          })
        : null;
    if (benchmarkSeries) {
      benchmarkSeries.setData(
        overlayBundle.benchmarkLine.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: pt.value,
        }))
      );
    }

    // 4. Warm Amber Solar & Green Energy Area Overlay (Open-Meteo MJ/m²)
    const solarSeries =
      showSolar && overlayBundle.solarLine.length > 0
        ? chart.addAreaSeries({
            priceScaleId: 'left',
            lineColor: '#D97706',
            topColor: 'rgba(245, 158, 11, 0.24)',
            bottomColor: 'rgba(245, 158, 11, 0.02)',
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
          })
        : null;
    if (solarSeries) {
      solarSeries.setData(
        overlayBundle.solarLine.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: pt.value,
        }))
      );
    }

    // 5. Violet ML Forecast Trajectory + Magenta Confidence Bounds Overlay
    if (showForecast && overlayBundle.forecastLine.length > 1) {
      const upperSeries = chart.addLineSeries({
        color: '#D946EF',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      const lowerSeries = chart.addLineSeries({
        color: '#D946EF',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      const forecastSeries = chart.addLineSeries({
        color: '#7C3AED',
        lineWidth: 3,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
      });

      upperSeries.setData(
        overlayBundle.forecastUpper.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: pt.value,
        }))
      );
      lowerSeries.setData(
        overlayBundle.forecastLower.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: pt.value,
        }))
      );
      forecastSeries.setData(
        overlayBundle.forecastLine.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: pt.value,
        }))
      );
    }

    // 6. Vibrant Multi-Tier Relative Volume (RVOL) Spike Histogram Overlay
    const rvolSeries = showRvol
      ? chart.addHistogramSeries({
          priceScaleId: 'rvol',
          priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
          lastValueVisible: false,
          priceLineVisible: false,
        })
      : null;
    if (rvolSeries) {
      chart.priceScale('rvol').applyOptions({
        scaleMargins: { top: 0.78, bottom: 0.02 },
      });
      rvolSeries.setData(
        overlayBundle.rvolHistogram.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: pt.value,
          color: pt.color,
        }))
      );
    }

    chart.timeScale().fitContent();

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHoverInfo(null);
        return;
      }
      const candlePoint = param.seriesData.get(candleSeries) as
        | { close?: number }
        | undefined;
      const solarPt = solarSeries
        ? (param.seriesData.get(solarSeries) as { value?: number } | undefined)
        : undefined;
      if (!candlePoint && !solarPt) {
        setHoverInfo(null);
        return;
      }
      const indPt = indicatorSeries
        ? (param.seriesData.get(indicatorSeries) as { value?: number } | undefined)
        : undefined;
      const rvPt = rvolSeries
        ? (param.seriesData.get(rvolSeries) as { value?: number } | undefined)
        : undefined;
      const benchPt = benchmarkSeries
        ? (param.seriesData.get(benchmarkSeries) as { value?: number } | undefined)
        : undefined;

      setHoverInfo({
        date: formatUtcDate(param.time),
        close: candlePoint?.close ?? latestSummary?.close ?? 0,
        rvol: rvPt?.value,
        indicator: indPt?.value,
        benchmark: benchPt?.value,
        solar: solarPt?.value,
      });
    });

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          chart.applyOptions({ width: Math.floor(entry.contentRect.width) });
        }
      }
    });
    resizeObserver.observe(host);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
    };
  }, [overlayBundle, showIndicator, showForecast, showRvol, showBenchmark, showSolar, latestSummary?.close]);

  const readout = hoverInfo ?? latestSummary;

  return (
    <section
      aria-label="Sources, Color Signal Graph, and Visual Guide"
      className="mt-10 pt-8 border-t border-[#121212]"
    >
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-5">
        <div>
          <h3 className="font-display text-xl font-semibold text-[#121212]">
            Signal Chart, Solar Overlay &amp; Swarm Forecast
          </h3>
          <p className="mt-0.5 text-xs font-sans text-[#5A5A5A]">
            Live keyless market feeds, Open-Meteo solar energy, and {resolvedGuesses}-check swarm outlook for {countryName}
          </p>
        </div>

        {/* Interactive Colored Layer Toggles */}
        <div className="flex flex-wrap items-center gap-3 text-xs font-sans">
          <button
            type="button"
            onClick={() => setShowIndicator((v) => !v)}
            className={`pb-0.5 border-b-2 transition-colors cursor-pointer ${
              showIndicator
                ? 'border-[#2563EB] text-[#1D4ED8] font-medium'
                : 'border-transparent text-[#8A8A8A] hover:text-[#121212]'
            }`}
          >
            Indicator &amp; Noise
          </button>
          <button
            type="button"
            onClick={() => setShowForecast((v) => !v)}
            className={`pb-0.5 border-b-2 transition-colors cursor-pointer ${
              showForecast
                ? 'border-[#7C3AED] text-[#6D28D9] font-medium'
                : 'border-transparent text-[#8A8A8A] hover:text-[#121212]'
            }`}
          >
            ML Forecast
          </button>
          <button
            type="button"
            onClick={() => setShowRvol((v) => !v)}
            className={`pb-0.5 border-b-2 transition-colors cursor-pointer ${
              showRvol
                ? 'border-[#EA580C] text-[#C2410C] font-medium'
                : 'border-transparent text-[#8A8A8A] hover:text-[#121212]'
            }`}
          >
            RVOL Bars
          </button>
          {overlayBundle.solarLine.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSolar((v) => !v)}
              className={`pb-0.5 border-b-2 transition-colors cursor-pointer ${
                showSolar
                  ? 'border-[#EAB308] text-[#A16207] font-medium'
                  : 'border-transparent text-[#8A8A8A] hover:text-[#121212]'
              }`}
            >
              Solar Energy
            </button>
          )}
          {overlayBundle.benchmarkLine.length > 0 && (
            <button
              type="button"
              onClick={() => setShowBenchmark((v) => !v)}
              className={`pb-0.5 border-b-2 transition-colors cursor-pointer ${
                showBenchmark
                  ? 'border-[#0891B2] text-[#0E7490] font-medium'
                  : 'border-transparent text-[#8A8A8A] hover:text-[#121212]'
              }`}
            >
              Cross-Exchange
            </button>
          )}
        </div>
      </div>

      {/* Dated Expectation & Multi-Epoch Swarm Calibration Callout */}
      <div className="mb-5 border border-[#DDD6FE] bg-[#FAF5FF] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-sans">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#6D28D9]">
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              Expected Window: {resolvedExpectedDate} · {resolvedTimeRange}
            </span>
          </span>
          <span className="text-[#4C1D95] font-medium tabular-nums">
            Swarm Accuracy: {resolvedSwarmAcc.toFixed(0)}% ({warmupSummary?.trainingEpochs ?? 3}{' '}
            epochs · {resolvedGuesses} checks, 25–60s
            {typeof warmupSummary?.improvementPct === 'number' && warmupSummary.improvementPct > 0
              ? ` · +${warmupSummary.improvementPct.toFixed(0)}% vs cold start`
              : ''}
            )
          </span>
        </div>
        <p className="mt-1.5 text-xs font-sans text-[#374151] leading-relaxed">
          {expectedBoomNote ||
            forecastSummary ||
            `Projected ${predShiftPct >= 0 ? 'upward' : 'measured'} sensitivity for ${symbol} alongside ${resolvedSlightPct.toFixed(
              0
            )}% slight-increase frequency and ${resolvedNoisePct >= 0 ? '+' : ''}${resolvedNoisePct.toFixed(
              1
            )}% micro-noise drift.`}
        </p>
      </div>

      {/* Colored Metric Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 border border-[#E5E5E5] bg-[#FFFFFF] divide-y sm:divide-y-0 sm:divide-x divide-[#E5E5E5] mb-5">
        <div className="p-3.5">
          <p className="text-[11px] uppercase tracking-wider font-sans text-[#C2410C] font-medium">
            Noticeable RVOL
          </p>
          <p className="mt-1 font-display text-2xl font-semibold text-[#121212] tabular-nums">
            {liveRvol.toFixed(2)}x
          </p>
          <p className="mt-1 text-xs font-sans text-[#5A5A5A]">{activityLabel}</p>
        </div>

        <div className="p-3.5">
          <p className="text-[11px] uppercase tracking-wider font-sans text-[#1D4ED8] font-medium">
            Indicator &amp; Noise
          </p>
          <p className="mt-1 font-display text-xl font-semibold text-[#121212]">
            {indicatorLabel}
          </p>
          <p className="mt-1 text-xs font-sans text-[#5A5A5A] tabular-nums">
            Noise {resolvedNoisePct >= 0 ? '+' : ''}
            {resolvedNoisePct.toFixed(1)}% · {windowLabel.toLowerCase()}
          </p>
        </div>

        <div className="p-3.5">
          <p className="text-[11px] uppercase tracking-wider font-sans text-[#A16207] font-medium">
            Solar &amp; Green Grid
          </p>
          <p className="mt-1 font-display text-2xl font-semibold text-[#121212] tabular-nums">
            {resolvedSolarAvg.toFixed(1)} <span className="text-sm font-sans font-normal">MJ/m²</span>
          </p>
          <p className="mt-1 text-xs font-sans text-[#5A5A5A] tabular-nums">
            {resolvedSolarAnomaly >= 0 ? '+' : ''}
            {resolvedSolarAnomaly.toFixed(1)}% vs 30d mean
          </p>
        </div>

        <div className="p-3.5">
          <p className="text-[11px] uppercase tracking-wider font-sans text-[#6D28D9] font-medium">
            ML Forecast
          </p>
          <p className="mt-1 font-display text-2xl font-semibold text-[#121212] tabular-nums">
            {predShiftPct >= 0 ? '+' : ''}
            {predShiftPct.toFixed(1)}% ({Math.round(likelihoodPct)}%)
          </p>
          <p className="mt-1 text-xs font-sans text-[#5A5A5A]">
            {resolvedSlightPct.toFixed(0)}% slight rises
          </p>
        </div>
      </div>

      {/* Unified Interactive Colorful Lightweight-Charts Canvas */}
      <div className="border border-[#E5E5E5] bg-[#FFFFFF] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-[#F0EFEA] text-[11px] font-sans text-[#5A5A5A]">
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span className="font-semibold text-[#121212]">{symbol} Multi-Signal Overlay</span>
            {readout && (
              <>
                <span className="font-medium text-[#121212] bg-[#F3F4F6] px-1.5 py-0.5">
                  {readout.date}
                </span>
                <span className="text-[#15803D] font-medium">
                  ${readout.close.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                </span>
                {typeof readout.indicator === 'number' && showIndicator && (
                  <span className="text-[#2563EB]">
                    Ind ${readout.indicator.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </span>
                )}
                {typeof readout.solar === 'number' && showSolar && (
                  <span className="text-[#B45309]">Solar {readout.solar.toFixed(1)} MJ/m²</span>
                )}
                {typeof readout.rvol === 'number' && showRvol && (
                  <span className="text-[#EA580C]">RVOL {readout.rvol.toFixed(2)}x</span>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-2.5 h-2.5 bg-[#16A34A]" />
              <span className="inline-block w-2.5 h-2.5 bg-[#DC2626] -ml-1" />
              Price
            </span>
            {showIndicator && (
              <span className="inline-flex items-center gap-1.5 text-[#1D4ED8]">
                <span className="inline-block w-3 h-0.5 border-t-2 border-dashed border-[#2563EB]" />
                Indicator
              </span>
            )}
            {showSolar && overlayBundle.solarLine.length > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[#A16207]">
                <span className="inline-block w-3 h-0.5 bg-[#EAB308]" />
                Solar Energy
              </span>
            )}
            {showBenchmark && overlayBundle.benchmarkLine.length > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[#0E7490]">
                <span className="inline-block w-3 h-0.5 bg-[#0891B2]" />
                Benchmark
              </span>
            )}
            {showForecast && (
              <span className="inline-flex items-center gap-1.5 text-[#6D28D9]">
                <span className="inline-block w-3 h-0.5 border-t-2 border-dashed border-[#7C3AED]" />
                ML Forecast
              </span>
            )}
          </div>
        </div>

        {overlayBundle.candles.length > 0 ? (
          <div
            ref={chartHostRef}
            data-testid="overlaid-market-chart"
            className="w-full h-[360px]"
          />
        ) : (
          <div className="h-[260px] flex items-center justify-center text-sm font-serif italic text-[#5A5A5A]">
            Connecting to keyless public market &amp; solar feeds…
          </div>
        )}

        {graphSources.length > 0 && (
          <p className="mt-3 pt-2.5 border-t border-[#F0EFEA] text-[11px] font-sans text-[#5A5A5A]">
            Live graph feeds (keyless &amp; unlimited): {graphSources.join(' · ')}
          </p>
        )}
      </div>

      {/* Mermaid.js Introductory Causal Flow & Specific-Date Timeline */}
      <MermaidArticleDiagram
        countryName={countryName}
        symbol={symbol}
        articleTitle={articleHeadline}
        publishedDateStr={publishedDateStr}
        expectedDate={resolvedExpectedDate}
        expectedTimeRange={resolvedTimeRange}
        rvolValue={liveRvol}
        noiseChangePct={resolvedNoisePct}
        slightIncreaseRatePct={resolvedSlightPct}
        swarmAccuracyPct={resolvedSwarmAcc}
        swarmGuessesCount={resolvedGuesses}
        solarAvgMjM2={resolvedSolarAvg}
        solarAnomalyPct={resolvedSolarAnomaly}
        greenEnergyLink={greenEnergyLink || warmupSummary?.solarCorrelationNote}
      />

      {/* Collapsible Primary News Sources */}
      {articleSources.length > 0 && (
        <div className="mt-6 border border-[#E5E5E5] bg-[#FAF9F6]">
          <button
            type="button"
            aria-expanded={sourcesExpanded}
            onClick={() => setSourcesExpanded((prev) => !prev)}
            className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left text-xs font-sans font-medium text-[#121212] hover:bg-[#F3F2EE] transition-colors cursor-pointer"
          >
            <span className="uppercase tracking-[0.14em] text-[11px] text-[#5A5A5A]">
              Primary Sources Referenced ({articleSources.length})
            </span>
            <span className="inline-flex items-center gap-1 text-[#121212]">
              <span>{sourcesExpanded ? 'Hide sources' : 'Show sources'}</span>
              {sourcesExpanded ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </span>
          </button>

          {sourcesExpanded && (
            <ul className="px-4 pb-4 pt-2 border-t border-[#E5E5E5] space-y-2 text-sm font-sans bg-[#FFFFFF]">
              {articleSources.map((src, idx) => (
                <li key={`src-${idx}`} className="flex items-baseline gap-2 text-[#121212]">
                  <span className="text-xs text-[#737373] tabular-nums">{idx + 1}.</span>
                  {src.url && src.url !== '#' ? (
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 underline decoration-[#D4D4D4] underline-offset-4 hover:decoration-[#121212]"
                    >
                      <span>{src.label}</span>
                      <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-[#5A5A5A]" />
                    </a>
                  ) : (
                    <span className="text-[#5A5A5A]">{src.label}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
