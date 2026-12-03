'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import { CalendarClock, Cpu, GitFork } from 'lucide-react';

interface MermaidArticleDiagramProps {
  countryName: string;
  symbol: string;
  articleTitle: string;
  publishedDateStr: string;
  expectedDate: string;
  expectedTimeRange: string;
  rvolValue: number;
  noiseChangePct: number;
  slightIncreaseRatePct: number;
  swarmAccuracyPct: number;
  swarmGuessesCount: number;
  solarAvgMjM2: number;
  solarAnomalyPct: number;
  greenEnergyLink?: string;
}

function cleanLabel(raw: string, maxLen = 42): string {
  const cleaned = raw
    .replace(/["'`{}[\]()<>;&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen - 1).trim() + '…';
}

export function MermaidArticleDiagram({
  countryName,
  symbol,
  articleTitle,
  publishedDateStr,
  expectedDate,
  expectedTimeRange,
  rvolValue,
  noiseChangePct,
  slightIncreaseRatePct,
  swarmAccuracyPct,
  swarmGuessesCount,
  solarAvgMjM2,
  solarAnomalyPct,
  greenEnergyLink,
}: MermaidArticleDiagramProps) {
  const rawId = useId();
  const safeDomId = useMemo(() => `nm-mermaid-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`, [rawId]);
  const [activeTab, setActiveTab] = useState<'flow' | 'timeline' | 'swarm'>('flow');
  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [renderFailed, setRenderFailed] = useState<boolean>(false);

  const flowDefinition = useMemo(() => {
    const cName = cleanLabel(countryName, 22);
    const shortTitle = cleanLabel(articleTitle, 32);
    const solarSign = solarAnomalyPct >= 0 ? '+' : '';
    const noiseSign = noiseChangePct >= 0 ? '+' : '';
    const expDateSafe = cleanLabel(expectedDate, 24);
    const expTimeSafe = cleanLabel(expectedTimeRange, 24);

    return `flowchart LR
  N["${cName} News Catalyst<br/>${shortTitle}"] --> S["5-Node Swarm Warm-Up<br/>${swarmGuessesCount} checks at 25-60s<br/>${swarmAccuracyPct.toFixed(0)}% verified accuracy"]
  G["Solar & Clean Grid<br/>${solarAvgMjM2.toFixed(1)} MJ/m2 · ${solarSign}${solarAnomalyPct.toFixed(1)}%"] --> S
  M["${cleanLabel(symbol, 12)} RVOL ${rvolValue.toFixed(2)}x<br/>Noise ${noiseSign}${noiseChangePct.toFixed(1)}% · Slight Up ${slightIncreaseRatePct.toFixed(0)}%"] --> S
  S --> O["Expected Window<br/>${expDateSafe}<br/>${expTimeSafe}"]

  style N fill:#FEF3C7,stroke:#D97706,color:#121212,stroke-width:1.5px
  style G fill:#D1FAE5,stroke:#059669,color:#121212,stroke-width:1.5px
  style M fill:#DBEAFE,stroke:#2563EB,color:#121212,stroke-width:1.5px
  style S fill:#EDE9FE,stroke:#7C3AED,color:#121212,stroke-width:2px
  style O fill:#FCE7F3,stroke:#DB2777,color:#121212,stroke-width:2px`;
  }, [
    countryName,
    articleTitle,
    solarAnomalyPct,
    noiseChangePct,
    expectedDate,
    expectedTimeRange,
    swarmGuessesCount,
    swarmAccuracyPct,
    solarAvgMjM2,
    symbol,
    rvolValue,
    slightIncreaseRatePct,
  ]);

  const timelineDefinition = useMemo(() => {
    const pubSafe = cleanLabel(publishedDateStr, 20);
    const expDateSafe = cleanLabel(expectedDate, 20);
    const expTimeSafe = cleanLabel(expectedTimeRange, 22);
    const cName = cleanLabel(countryName, 18);

    return `timeline
  title ${cName} Dated Signals & Expected Window
  ${pubSafe} : News Published & Solar Readout (${solarAvgMjM2.toFixed(1)} MJ/m2)
  Today Warm-Up : ${swarmGuessesCount} Checks in 25-60s Windows : ${swarmAccuracyPct.toFixed(0)}% Accuracy Verified
  ${expDateSafe} : Expected Window ${expTimeSafe} : RVOL ${rvolValue.toFixed(2)}x & Clean Grid Watch`;
  }, [
    publishedDateStr,
    expectedDate,
    expectedTimeRange,
    countryName,
    solarAvgMjM2,
    swarmGuessesCount,
    swarmAccuracyPct,
    rvolValue,
  ]);

  const swarmDefinition = useMemo(() => {
    const expDateSafe = cleanLabel(expectedDate, 22);
    const expTimeSafe = cleanLabel(expectedTimeRange, 22);
    return `flowchart TB
  A["Node 1: RVOL Burst Tracker<br/>${rvolValue.toFixed(2)}x pace"] --> C["3-Epoch Swarm Consensus<br/>${swarmGuessesCount} Checks (25-60s)<br/>${swarmAccuracyPct.toFixed(0)}% Accuracy"]
  B["Node 2: Multi-Horizon Macro<br/>Trend & Slight Up ${slightIncreaseRatePct.toFixed(0)}%"] --> C
  D["Node 3: ${cleanLabel(countryName, 16)} News<br/>Headline Corroboration"] --> C
  E["Node 4: Noise Variance Filter<br/>Shift ${noiseChangePct >= 0 ? '+' : ''}${noiseChangePct.toFixed(1)}%"] --> C
  F["Node 5: Solar & Green Energy<br/>${solarAvgMjM2.toFixed(1)} MJ/m2"] --> C
  C --> G["Expected Activity & Boom Window<br/>${expDateSafe} · ${expTimeSafe}"]

  style A fill:#FFEDD5,stroke:#EA580C,color:#121212
  style B fill:#DBEAFE,stroke:#2563EB,color:#121212
  style D fill:#FEF3C7,stroke:#D97706,color:#121212
  style E fill:#FCE7F3,stroke:#EC4899,color:#121212
  style F fill:#D1FAE5,stroke:#059669,color:#121212
  style C fill:#EDE9FE,stroke:#7C3AED,color:#121212,stroke-width:2px
  style G fill:#F3E8FF,stroke:#9333EA,color:#121212,stroke-width:2px`;
  }, [
    countryName,
    expectedDate,
    expectedTimeRange,
    noiseChangePct,
    rvolValue,
    slightIncreaseRatePct,
    solarAvgMjM2,
    swarmAccuracyPct,
    swarmGuessesCount,
  ]);

  useEffect(() => {
    let active = true;
    const renderDiagram = async () => {
      try {
        const mermaidMod = await import('mermaid');
        const mermaid = mermaidMod.default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'base',
          themeVariables: {
            background: '#FFFFFF',
            primaryColor: '#EDE9FE',
            primaryTextColor: '#121212',
            primaryBorderColor: '#7C3AED',
            lineColor: '#4B5563',
            secondaryColor: '#D1FAE5',
            tertiaryColor: '#FEF3C7',
            fontFamily: 'Plus Jakarta Sans, sans-serif',
            fontSize: '12px',
          },
        });
        const def =
          activeTab === 'flow'
            ? flowDefinition
            : activeTab === 'timeline'
            ? timelineDefinition
            : swarmDefinition;
        const { svg } = await mermaid.render(`${safeDomId}-${activeTab}`, def);
        if (active) {
          setSvgMarkup(svg);
          setRenderFailed(false);
        }
      } catch {
        if (active) {
          setRenderFailed(true);
        }
      }
    };

    void renderDiagram();
    return () => {
      active = false;
    };
  }, [activeTab, flowDefinition, timelineDefinition, swarmDefinition, safeDomId]);

  return (
    <div className="mt-6 border border-[#E5E5E5] bg-[#FFFFFF] p-4 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-[#F0EFEA]">
        <div>
          <p className="text-[11px] uppercase tracking-[0.14em] font-sans text-[#7C3AED] font-semibold">
            Visual Guide · Mermaid Charts
          </p>
          <h4 className="mt-0.5 font-display text-lg font-semibold text-[#121212]">
            How to Read These Signals, Dates &amp; Swarm Checks
          </h4>
        </div>

        <div className="inline-flex flex-wrap items-center border border-[#E5E5E5] bg-[#FAF9F6] p-0.5 text-xs font-sans">
          <button
            type="button"
            onClick={() => setActiveTab('flow')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 transition-colors cursor-pointer ${
              activeTab === 'flow'
                ? 'bg-[#121212] text-[#FFFFFF] font-medium'
                : 'text-[#5A5A5A] hover:text-[#121212]'
            }`}
          >
            <GitFork className="w-3.5 h-3.5" />
            <span>Signal Flow</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('timeline')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 transition-colors cursor-pointer ${
              activeTab === 'timeline'
                ? 'bg-[#121212] text-[#FFFFFF] font-medium'
                : 'text-[#5A5A5A] hover:text-[#121212]'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" />
            <span>Date Timeline</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('swarm')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 transition-colors cursor-pointer ${
              activeTab === 'swarm'
                ? 'bg-[#121212] text-[#FFFFFF] font-medium'
                : 'text-[#5A5A5A] hover:text-[#121212]'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Swarm Nodes</span>
          </button>
        </div>
      </div>

      <p className="mt-3 text-xs font-sans text-[#5A5A5A] leading-relaxed">
        New to these charts? In the price graph above, green/red bars track real daily closes, amber tracks regional solar power, blue tracks moving pace, and violet projects the AI forecast. Below, follow left to right to see how news, solar panels, RVOL, and {swarmGuessesCount} short 25–60s swarm tests point to{' '}
        <strong className="text-[#121212]">{expectedDate}</strong> ({expectedTimeRange}).
      </p>

      <div
        data-testid="mermaid-article-diagram"
        className="mt-4 overflow-x-auto bg-[#FAF9F6] border border-[#E5E5E5] p-3 min-h-[160px] flex items-center justify-center"
      >
        {!renderFailed && svgMarkup ? (
          <div
            className="w-full flex justify-center [&_svg]:max-w-full [&_svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />
        ) : (
          <div className="text-xs font-sans text-[#5A5A5A] py-6 text-center">
            {renderFailed
              ? `${countryName} Signal Flow: News + Solar (${solarAvgMjM2.toFixed(
                  1
                )} MJ/m²) + RVOL (${rvolValue.toFixed(2)}x) → ${swarmGuessesCount} Swarm Checks (${swarmAccuracyPct.toFixed(
                  0
                )}%) → Expected ${expectedDate} (${expectedTimeRange})`
              : 'Rendering Mermaid visual guide…'}
          </div>
        )}
      </div>

      {(() => {
        const trimmed = (greenEnergyLink ?? '').trim();
        const isUrl =
          /^https?:\/\//i.test(trimmed) ||
          trimmed.includes('://') ||
          (trimmed.length > 0 && !/\s/.test(trimmed));
        const safeSolarText =
          trimmed && !isUrl
            ? trimmed
            : `${countryName} solar irradiance averaged ${solarAvgMjM2.toFixed(
                1
              )} MJ/m² (${solarAnomalyPct >= 0 ? '+' : ''}${solarAnomalyPct.toFixed(
                1
              )}% vs 30-day grid mean), connecting clean-energy output and solar panel load shifts to regional news momentum.`;
        return (
          <p className="mt-3 text-xs font-sans text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 leading-relaxed">
            <strong className="font-semibold">Green Energy &amp; Solar Context:</strong>{' '}
            {safeSolarText}
          </p>
        );
      })()}
    </div>
  );
}
