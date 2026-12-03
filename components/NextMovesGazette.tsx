'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Database,
  ExternalLink,
  Filter,
  RotateCw,
  Search,
  Settings,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SUPPORTED_COUNTRIES } from '@/lib/geopolitics';
import type { JournalisticArticle } from '@/lib/news-ml-composer';
import type { HorizonSummary } from '@/lib/historical-horizons';
import type { DeepReinforcementRecord } from '@/lib/reinforcement-binary';
import type { AdaptiveTelemetrySnapshot } from '@/lib/adaptive-engine';
import type {
  MlSnapshotRecord,
  SolarRadiationPoint,
  SwarmWarmupSummary,
} from '@/lib/swarm-warmup';
import { SettingsDownloadModal } from './SettingsDownloadModal';
import {
  SourceSignalVisual,
  type DailyMarketPoint,
  type SecondaryDailyPoint,
} from './SourceSignalVisual';

import type { RvolScanAsset, TickerRelationEdge } from './WorldPredictorApp';

export interface WarmupProgressState {
  active: boolean;
  guessesCompleted: number;
  targetGuesses: number;
  accuracyPct: number;
  stageLabel: string;
}

interface NextMovesGazetteProps {
  articles: JournalisticArticle[];
  openArticleId: string | null;
  onOpenArticle: (articleId: string | null) => void;
  onVoteArticle: (articleId: string, templateId: string, delta: 1 | -1) => void;
  editionDateStr: string;
  countryName: string;
  onChangeCountry: (countryName: string) => void;
  symbol: string;
  onChangeSymbol: (symbol: string) => void;
  rvolAssets?: RvolScanAsset[];
  subSubSwarmRelations?: TickerRelationEdge[];
  isScanningRvol?: boolean;
  rvolScanError?: string | null;
  onSearchRvol?: (query: string, minRvol?: number) => void;
  recentDaily: DailyMarketPoint[];
  secondaryDaily?: SecondaryDailyPoint[];
  solarDaily?: SolarRadiationPoint[];
  graphSources?: string[];
  horizon: HorizonSummary | null;
  telemetry: AdaptiveTelemetrySnapshot | null;
  reinforcement: DeepReinforcementRecord | null;
  warmupSummary: SwarmWarmupSummary | null;
  warmupProgress: WarmupProgressState;
  pretrainComplete: boolean;
  pretrainError: string | null;
  onRetryPretrain: () => void;
  isOfflineMode?: boolean;
  onToggleOfflineMode?: () => void;
  savedSnapshots: MlSnapshotRecord[];
  onSaveSnapshotNow: () => void;
  onRestoreSnapshot: (snap: MlSnapshotRecord) => void;
  onImportSnapshot: (snap: MlSnapshotRecord) => void;
  isLoadingFeed: boolean;
  isComposingAi: boolean;
  aiComposeError: string | null;
  onRetryAiCompose: () => void;
}

export function NextMovesGazette({
  articles,
  openArticleId,
  onOpenArticle,
  onVoteArticle,
  editionDateStr,
  countryName,
  onChangeCountry,
  symbol,
  onChangeSymbol,
  rvolAssets = [],
  subSubSwarmRelations = [],
  isScanningRvol = false,
  rvolScanError = null,
  onSearchRvol,
  recentDaily,
  secondaryDaily = [],
  solarDaily = [],
  graphSources = [],
  horizon,
  telemetry,
  reinforcement,
  warmupSummary,
  warmupProgress,
  pretrainComplete,
  pretrainError,
  onRetryPretrain,
  isOfflineMode = false,
  onToggleOfflineMode,
  savedSnapshots,
  onSaveSnapshotNow,
  onRestoreSnapshot,
  onImportSnapshot,
  isLoadingFeed,
  isComposingAi,
  aiComposeError,
  onRetryAiCompose,
}: NextMovesGazetteProps) {
  const [pagination, setPagination] = useState<{ country: string; page: number }>({
    country: countryName,
    page: 1,
  });
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [kindFilter, setKindFilter] = useState<'ALL' | 'AI_PREDICTION' | 'UNCONFIRMED_WIRE'>('ALL');
  const [topicFilter, setTopicFilter] = useState<string>('ALL');
  const [minLikelihood, setMinLikelihood] = useState<number>(0);
  const [rvolQuery, setRvolQuery] = useState<string>('');

  const currentPage = pagination.country === countryName ? pagination.page : 1;
  const setCurrentPage = (updater: number | ((prev: number) => number)) => {
    setPagination((prev) => {
      const base = prev.country === countryName ? prev.page : 1;
      const next = typeof updater === 'function' ? updater(base) : updater;
      return { country: countryName, page: next };
    });
  };

  const openArticle = openArticleId
    ? articles.find((a) => a.id === openArticleId) ?? null
    : null;

  useEffect(() => {
    if (!openArticleId) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onOpenArticle(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [openArticleId, onOpenArticle]);

  const handleOpenStory = (articleId: string) => {
    onOpenArticle(articleId);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const filteredArticles = pretrainComplete
    ? articles.filter((a) => {
        if (kindFilter !== 'ALL' && (a.articleKind ?? (a.byAi ? 'AI_PREDICTION' : 'UNCONFIRMED_WIRE')) !== kindFilter) {
          return false;
        }
        if (topicFilter !== 'ALL' && (a.topic ?? 'GENERAL') !== topicFilter) {
          return false;
        }
        if (a.likelihoodPct < minLikelihood) {
          return false;
        }
        const q = searchQuery.trim().toLowerCase();
        if (q) {
          const hay = [
            a.headline,
            a.deck,
            a.section,
            ...a.bodyParagraphs,
            ...a.sources,
            a.forecastSummary ?? '',
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
    : [];

  const leadArticle = filteredArticles[0] ?? null;
  const gridSource = filteredArticles.length > 1 ? filteredArticles.slice(1) : [];

  const formatRankBadge = (art: JournalisticArticle): string => {
    if (typeof art.rankDelta === 'number' && art.rankDelta > 0) {
      return `#${art.importanceRank} ▲+${art.rankDelta}`;
    }
    if (typeof art.rankDelta === 'number' && art.rankDelta < 0) {
      return `#${art.importanceRank} ▼${art.rankDelta}`;
    }
    if (typeof art.previousRank === 'number') {
      return `=#${art.importanceRank}`;
    }
    return `#${art.importanceRank}`;
  };

  const ARTICLES_PER_PAGE = 9;
  const totalPages = Math.max(1, Math.ceil(gridSource.length / ARTICLES_PER_PAGE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (safePage - 1) * ARTICLES_PER_PAGE;
  const endIndex = Math.min(gridSource.length, startIndex + ARTICLES_PER_PAGE);
  const pagedArticles = gridSource.slice(startIndex, endIndex);

  const warmupPct = Math.min(
    100,
    Math.round((warmupProgress.guessesCompleted / Math.max(1, warmupProgress.targetGuesses)) * 100)
  );

  return (
    <div className="min-h-screen bg-[#F6F5F0] text-[#121212]">
      <main className="mx-auto max-w-[1140px] px-4 py-6 sm:px-8 sm:py-8">
        <div className="bg-[#FFFFFF] border border-[#E5E5E5] rounded-2xl shadow-sm px-5 py-6 sm:px-10 sm:py-9">
          {/* Minimalist NYT Broadsheet Masthead */}
          <header className="pb-5 border-b-2 border-[#121212]">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-sans text-[#5A5A5A] pb-4 border-b border-[#E5E5E5]">
              <span>{editionDateStr}</span>

              <div className="flex flex-wrap items-center gap-4">
                <label htmlFor="country-desk-select" className="sr-only">
                  Select country desk
                </label>
                <select
                  id="country-desk-select"
                  aria-label="Select country desk"
                  value={countryName}
                  onChange={(e) => onChangeCountry(e.target.value)}
                  className="bg-transparent border-b border-[#D4D4D4] py-0.5 text-xs font-sans text-[#121212] cursor-pointer focus:outline-none focus:border-[#121212]"
                >
                  {SUPPORTED_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.name}>
                      {c.name} Edition
                    </option>
                  ))}
                </select>

                {onToggleOfflineMode && (
                  <button
                    type="button"
                    onClick={onToggleOfflineMode}
                    className={`px-2.5 py-0.5 rounded-full border text-[11px] font-sans font-medium cursor-pointer transition-colors ${
                      isOfflineMode
                        ? 'bg-[#FEF3C7] border-[#F59E0B] text-[#92400E]'
                        : 'bg-[#FAF9F6] border-[#E5E5E5] text-[#5A5A5A] hover:text-[#121212]'
                    }`}
                  >
                    {isOfflineMode ? 'Offline Mode (Cached)' : 'Live Online'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  aria-label="Desk Settings"
                  title="Settings, Snapshots & Downloads"
                  className="inline-flex items-center gap-1.5 text-xs font-sans text-[#5A5A5A] hover:text-[#121212] transition-colors cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Settings</span>
                </button>
              </div>
            </div>

            <div className="pt-5 text-center">
              <button
                type="button"
                onClick={() => onOpenArticle(null)}
                className="font-display text-4xl sm:text-[3.25rem] font-semibold tracking-tight text-[#121212] leading-none cursor-pointer hover:opacity-85 transition-opacity"
              >
                Next Moves
              </button>
              <p className="mt-2 text-[11px] uppercase tracking-[0.2em] font-sans text-[#5A5A5A]">
                {countryName} Desk · World, Clean Energy &amp; Market Dispatches
              </p>
            </div>
          </header>

          {/* Swarm 50+ Check Multi-Epoch Warm-Up & Preload Bar (Strict Pretrain Gate) */}
          {(!pretrainComplete || warmupProgress.active) && (
            <div
              data-testid="swarm-warmup-banner"
              className="mt-4 rounded-xl border border-[#DDD6FE] bg-[#FAF5FF] px-4 py-3 text-xs font-sans"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium text-[#4C1D95]">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {warmupProgress.stageLabel} · {warmupProgress.guessesCompleted}/
                    {warmupProgress.targetGuesses} checks (25–60s windows) · Verified accuracy:{' '}
                    {warmupProgress.accuracyPct.toFixed(1)}%
                  </span>
                </div>
                <span className="text-[11px] font-medium text-[#6D28D9]">
                  Articles locked until pretrain completes
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full bg-[#EDE9FE] overflow-hidden">
                <div
                  className="h-full bg-[#7C3AED] transition-all duration-300"
                  style={{ width: `${warmupPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Quiet Status Line for AI Editorial Synthesis or Explicit Error */}
          {(isComposingAi || aiComposeError) && (
            <div className="mt-4 border border-[#E5E5E5] bg-[#FAF9F6] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-sans text-[#5A5A5A]">
              <span>
                {isComposingAi
                  ? `Writing 6-paragraph AI dispatches for ${countryName} from verified wires, solar trends & 50 swarm checks…`
                  : aiComposeError}
              </span>
              {aiComposeError && !isComposingAi && (
                <button
                  type="button"
                  onClick={onRetryAiCompose}
                  className="inline-flex items-center gap-1.5 font-medium text-[#121212] underline underline-offset-4 cursor-pointer"
                >
                  <RotateCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          <AnimatePresence mode="wait">
            {openArticle ? (
              /* NEW YORK TIMES–STYLE FULL ARTICLE READING VIEW */
              <motion.article
                key={`article-${openArticle.id}`}
                aria-label="Article Reader"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
                className="pt-6 pb-8"
              >
                <div className="flex items-center justify-between gap-4 pb-6 border-b border-[#E5E5E5]">
                  <button
                    type="button"
                    onClick={() => onOpenArticle(null)}
                    className="inline-flex items-center gap-1.5 text-xs font-sans font-medium text-[#121212] hover:opacity-70 transition-opacity cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Front Page</span>
                  </button>

                  <span className="text-[11px] uppercase tracking-[0.16em] font-sans text-[#5A5A5A]">
                    {countryName} Edition
                  </span>
                </div>

                <div className="mx-auto max-w-[740px] pt-8">
                  <p className="text-[11px] uppercase tracking-[0.18em] font-sans text-[#5A5A5A] flex flex-wrap items-center gap-2">
                    <span>
                      {formatRankBadge(openArticle)} · {openArticle.section}
                      {openArticle.readTimeMin ? ` · ${openArticle.readTimeMin} min read` : ''}
                    </span>
                    <span className="inline-flex items-center px-2 py-0.5 bg-[#FAF5FF] border border-[#DDD6FE] text-[#5B21B6] font-semibold normal-case tracking-normal tabular-nums">
                      {openArticle.likelihoodPct.toFixed(1)}% Likely
                    </span>
                  </p>

                  {/* Explicit AI Authorship & Dated Expectation Notice */}
                  {openArticle.byAi ? (
                    <div className="mt-3 border-l-2 border-[#7C3AED] bg-[#FAF5FF] px-3.5 py-2.5 text-xs font-sans text-[#4C1D95] flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Bot className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {openArticle.aiAuthorNote ||
                            'Written by Next Moves AI Desk · Grounded in live sources & calibrated swarm forecasts'}
                        </span>
                      </span>
                      {openArticle.expectedDate && openArticle.expectedTimeRange && (
                        <span className="font-semibold text-[#6D28D9]">
                          Window: {openArticle.expectedDate} · {openArticle.expectedTimeRange}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="mt-3 border-l-2 border-[#94A3B8] bg-[#F8FAFC] px-3.5 py-2 text-xs font-sans text-[#475569]">
                      Unconfirmed Early-Signal Wire Dispatch · Paired with live 5-node swarm expectations for{' '}
                      {openArticle.expectedDate} ({openArticle.expectedTimeRange})
                    </div>
                  )}

                  <h1
                    className="mt-4 font-display text-3xl sm:text-[2.6rem] font-semibold leading-[1.12] tracking-tight text-[#121212]"
                    style={{ textWrap: 'balance' }}
                  >
                    {openArticle.headline}
                  </h1>

                  <p className="mt-4 font-serif italic text-lg sm:text-[1.22rem] leading-relaxed text-[#404040]">
                    {openArticle.deck}
                  </p>

                  <div className="mt-6 py-3 border-y border-[#E5E5E5] flex flex-wrap items-center justify-between gap-3 text-xs font-sans text-[#5A5A5A]">
                    <div>
                      <span className="font-medium text-[#121212]">{openArticle.byline}</span>
                      <span className="mx-2 text-[#D4D4D4]">·</span>
                      <span>{openArticle.timestampUtc}</span>
                    </div>

                    <div className="flex items-center gap-4">
                      <div className="inline-flex items-center gap-1.5 border border-[#E5E5E5] px-2 py-0.5 bg-[#FAF9F6]">
                        <button
                          type="button"
                          onClick={() =>
                            onVoteArticle(openArticle.id, openArticle.templateId, 1)
                          }
                          aria-label={`Upvote ${openArticle.headline}`}
                          className="p-0.5 text-[#5A5A5A] hover:text-[#121212] cursor-pointer"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                        <span className="tabular-nums font-medium text-[#121212]">
                          {openArticle.importanceScore.toFixed(0)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onVoteArticle(openArticle.id, openArticle.templateId, -1)
                          }
                          aria-label={`Downvote ${openArticle.headline}`}
                          className="p-0.5 text-[#5A5A5A] hover:text-[#121212] cursor-pointer"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {openArticle.externalUrl && (
                        <a
                          href={openArticle.externalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#121212] underline decoration-[#D4D4D4] underline-offset-4 hover:decoration-[#121212]"
                        >
                          <span>Original source</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Classic NYT Multi-Paragraph Serif Reading Body */}
                  <div className="mt-8 space-y-5 font-serif text-[1.0625rem] leading-[1.82] text-[#1A1A1A]">
                    {openArticle.bodyParagraphs.map((para, idx) => (
                      <p
                        key={`${openArticle.id}-body-${idx}`}
                        className={
                          idx === 0
                            ? 'first-letter:font-display first-letter:text-[3.4rem] first-letter:font-semibold first-letter:float-left first-letter:mr-1.5 first-letter:leading-[0.84] first-letter:text-[#121212]'
                            : ''
                        }
                      >
                        {para}
                      </p>
                    ))}
                  </div>

                  {openArticle.pullQuote && (
                    <blockquote className="my-8 py-5 border-y border-[#E5E5E5] font-display italic text-xl sm:text-2xl leading-snug text-[#121212] text-center">
                      &ldquo;{openArticle.pullQuote}&rdquo;
                    </blockquote>
                  )}

                  {/* Signal Visuals, Colorful Chart, Mermaid Guide & Collapsible Sources */}
                  <SourceSignalVisual
                    symbol={symbol}
                    countryName={countryName}
                    articleHeadline={openArticle.headline}
                    publishedDateStr={openArticle.publishedDateStr || editionDateStr}
                    recentDaily={recentDaily}
                    secondaryDaily={secondaryDaily}
                    solarDaily={solarDaily}
                    graphSources={graphSources}
                    horizon={horizon}
                    telemetry={telemetry}
                    reinforcement={reinforcement}
                    warmupSummary={warmupSummary}
                    likelihoodPct={openArticle.likelihoodPct}
                    forecastSummary={openArticle.forecastSummary}
                    expectedDate={openArticle.expectedDate}
                    expectedTimeRange={openArticle.expectedTimeRange}
                    expectedBoomNote={openArticle.expectedBoomNote}
                    greenEnergyLink={openArticle.greenEnergyLink}
                    articleSources={
                      openArticle.sourceLinks && openArticle.sourceLinks.length > 0
                        ? openArticle.sourceLinks
                        : openArticle.sources.map((src) => ({
                            label: src,
                            url: openArticle.externalUrl,
                          }))
                    }
                  />
                </div>
              </motion.article>
            ) : (
              /* MINIMALIST BROADSHEET FRONT PAGE (NO GRAPH ON FRONT PAGE) */
              <motion.div
                key="front-page"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
              >
                {!pretrainComplete ? (
                  <div
                    data-testid="pretrain-gate-panel"
                    className="my-12 mx-auto max-w-[520px] rounded-2xl bg-[#F6F5F0] border border-[#DCDAD2] p-7 text-left shadow-sm"
                  >
                    <p className="font-display text-2xl font-semibold text-[#121212]">
                      Next Moves
                    </p>
                    {pretrainError ? (
                      <>
                        <p className="mt-2 font-sans text-xs text-[#B91C1C]">
                          {pretrainError}
                        </p>
                        <div className="mt-4 h-2 w-full rounded-full bg-[#E8E6E0] overflow-hidden">
                          <div className="h-full w-full bg-[#B91C1C]" />
                        </div>
                        <button
                          type="button"
                          onClick={onRetryPretrain}
                          className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#121212] text-[#FFFFFF] px-4 py-2 text-xs font-sans font-medium hover:bg-[#2E2E2E] cursor-pointer"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                          <span>Retry Real Pretrain</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <p className="mt-1.5 font-sans text-xs text-[#5A5A5A]">
                          {warmupProgress.stageLabel} ({warmupProgress.guessesCompleted}/
                          {warmupProgress.targetGuesses} checks · {countryName} · {symbol})
                        </p>
                        <div className="mt-4 h-2 w-full rounded-full bg-[#E8E6E0] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#6D28D9] transition-all duration-300"
                            style={{ width: `${Math.max(8, warmupPct)}%` }}
                          />
                        </div>
                        <p className="mt-3 font-sans text-[11px] text-[#737373]">
                          9-Node Main Swarm + Ticker Subswarm + Sweet-Spot Calibrator · Articles unlock on completion
                        </p>
                      </>
                    )}
                  </div>
                ) : isLoadingFeed && articles.length === 0 ? (
                  <div className="py-16 text-center max-w-[520px] mx-auto">
                    <p className="font-display text-2xl text-[#121212]">
                      Gathering Unconfirmed {countryName} Dispatches…
                    </p>
                  </div>
                ) : articles.length === 0 ? (
                  <div className="py-16 text-center">
                    <p className="font-display text-xl text-[#121212]">
                      No recent dispatches matched {countryName}.
                    </p>
                    <p className="mt-2 text-sm font-sans text-[#5A5A5A]">
                      Choose another region above or try refreshing shortly.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Search, Filtering & Global RVOL Asset Scanner Bar */}
                    <section
                      aria-label="Search and Filters"
                      className="mt-5 pb-5 border-b border-[#E5E5E5] space-y-3"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
                        <div className="md:col-span-5 relative">
                          <Search className="w-3.5 h-3.5 text-[#737373] absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="search"
                            value={searchQuery}
                            onChange={(e) => {
                              setSearchQuery(e.target.value);
                              setCurrentPage(1);
                            }}
                            placeholder="Search predictions, sources, solar, RVOL..."
                            aria-label="Search articles and sources"
                            className="w-full pl-8 pr-3 py-1.5 text-xs font-sans rounded-lg border border-[#D4D4D4] bg-[#FAF9F6] text-[#121212] focus:outline-none focus:border-[#121212]"
                          />
                        </div>

                        <div className="md:col-span-7 flex flex-wrap items-center gap-2 text-xs font-sans">
                          <span className="inline-flex items-center gap-1 text-[#5A5A5A]">
                            <Filter className="w-3 h-3" />
                          </span>
                          <select
                            aria-label="Filter by article type"
                            value={kindFilter}
                            onChange={(e) => {
                              setKindFilter(e.target.value as 'ALL' | 'AI_PREDICTION' | 'UNCONFIRMED_WIRE');
                              setCurrentPage(1);
                            }}
                            className="rounded-lg border border-[#D4D4D4] bg-[#FFFFFF] px-2.5 py-1 text-xs text-[#121212]"
                          >
                            <option value="ALL">All Dispatches ({articles.length})</option>
                            <option value="AI_PREDICTION">AI Predictions Only</option>
                            <option value="UNCONFIRMED_WIRE">Unconfirmed Wires Only</option>
                          </select>

                          <select
                            aria-label="Filter by topic"
                            value={topicFilter}
                            onChange={(e) => {
                              setTopicFilter(e.target.value);
                              setCurrentPage(1);
                            }}
                            className="rounded-lg border border-[#D4D4D4] bg-[#FFFFFF] px-2.5 py-1 text-xs text-[#121212]"
                          >
                            <option value="ALL">All Topics</option>
                            <option value="GEOPOLITICS">Geopolitics &amp; Security</option>
                            <option value="CLEAN_ENERGY">Clean Energy &amp; Solar</option>
                            <option value="MARKET_RVOL">Market &amp; RVOL</option>
                            <option value="FORENSIC">Forensic Audit</option>
                          </select>

                          <select
                            aria-label="Filter by minimum likelihood"
                            value={minLikelihood}
                            onChange={(e) => {
                              setMinLikelihood(Number(e.target.value));
                              setCurrentPage(1);
                            }}
                            className="rounded-lg border border-[#D4D4D4] bg-[#FFFFFF] px-2.5 py-1 text-xs text-[#121212]"
                          >
                            <option value={0}>Any Likelihood %</option>
                            <option value={50}>&ge; 50% Likely</option>
                            <option value={65}>&ge; 65% Likely</option>
                          </select>
                        </div>
                      </div>

                      {/* Keyless Global RVOL Graph Search Strip & 3-Tier Swarm Hierarchy */}
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FAF9F6] border border-[#E5E5E5] px-3.5 py-2.5 text-[11px] font-sans">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 font-semibold text-[#121212] uppercase tracking-[0.08em]">
                            <TrendingUp className="w-3.5 h-3.5 text-[#6D28D9]" />
                            <span>Subswarm RVOL:</span>
                          </span>
                          {rvolAssets.slice(0, 6).map((asset) => {
                            const active = asset.symbol === symbol;
                            return (
                              <button
                                key={asset.symbol}
                                type="button"
                                onClick={() => onChangeSymbol(asset.symbol)}
                                className={`px-2.5 py-0.5 rounded-full border tabular-nums cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-[#121212] text-[#FFFFFF] border-[#121212]'
                                    : 'bg-[#FFFFFF] text-[#121212] border-[#D4D4D4] hover:bg-[#F0EFEA]'
                                }`}
                              >
                                {asset.baseAsset} {asset.rvol.toFixed(2)}x
                              </button>
                            );
                          })}
                          {subSubSwarmRelations.length > 0 && (
                            <span className="text-[#5A5A5A] pl-1">
                              · 9-Node Swarm · {subSubSwarmRelations[0].sourceSymbol.replace('USDT', '')}↔
                              {subSubSwarmRelations[0].targetSymbol.replace('USDT', '')}{' '}
                              r={subSubSwarmRelations[0].returnCorrelation >= 0 ? '+' : ''}
                              {subSubSwarmRelations[0].returnCorrelation.toFixed(2)} (sim{' '}
                              {subSubSwarmRelations[0].cosineSimilarity.toFixed(2)})
                            </span>
                          )}
                          {rvolScanError && <span className="text-[#B91C1C]">{rvolScanError}</span>}
                        </div>

                        {onSearchRvol && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              onSearchRvol(rvolQuery, 0);
                            }}
                            className="flex items-center gap-1.5"
                          >
                            <input
                              type="text"
                              value={rvolQuery}
                              onChange={(e) => setRvolQuery(e.target.value)}
                              placeholder="Ticker (e.g. ETH)"
                              aria-label="Search global RVOL ticker"
                              className="w-28 px-2.5 py-0.5 rounded-lg border border-[#D4D4D4] bg-[#FFFFFF] text-[11px] text-[#121212]"
                            />
                            <button
                              type="submit"
                              disabled={isScanningRvol}
                              className="px-2.5 py-0.5 rounded-lg bg-[#FFFFFF] border border-[#D4D4D4] text-[#121212] hover:bg-[#F0EFEA] cursor-pointer"
                            >
                              {isScanningRvol ? '…' : 'Scan'}
                            </button>
                          </form>
                        )}
                      </div>
                    </section>

                    {filteredArticles.length === 0 && (
                      <div className="py-12 text-center">
                        <p className="font-display text-lg text-[#121212]">
                          No dispatches match your current search or likelihood filter.
                        </p>
                      </div>
                    )}

                    {/* #1 Top Ranked Lead Dispatch */}
                    {leadArticle && (
                      <section
                        aria-label="Lead Story"
                        className="py-8 border-b border-[#E5E5E5]"
                      >
                        <div className="mx-auto max-w-[840px] text-center">
                          <p className="text-[11px] uppercase tracking-[0.18em] font-sans text-[#5A5A5A] flex flex-wrap items-center justify-center gap-2">
                            <span>
                              {formatRankBadge(leadArticle)} · Top Story · {leadArticle.section}
                              {leadArticle.readTimeMin
                                ? ` · ${leadArticle.readTimeMin} min read`
                                : ''}
                              {leadArticle.byAi ? ' · AI Prediction' : ' · Unconfirmed Wire'}
                            </span>
                            <span className="inline-flex items-center px-2 py-0.5 bg-[#FAF5FF] border border-[#DDD6FE] text-[#5B21B6] font-semibold normal-case tracking-normal tabular-nums">
                              {leadArticle.likelihoodPct.toFixed(1)}% Likely
                            </span>
                          </p>

                          <h1
                            className="mt-3 font-display text-3xl sm:text-[2.5rem] font-semibold leading-[1.12] tracking-tight text-[#121212]"
                            style={{ textWrap: 'balance' }}
                          >
                            <button
                              type="button"
                              onClick={() => handleOpenStory(leadArticle.id)}
                              className="hover:underline decoration-[#121212] decoration-1 underline-offset-4 cursor-pointer"
                            >
                              {leadArticle.headline}
                            </button>
                          </h1>

                          <p className="mt-3.5 mx-auto max-w-[680px] font-serif text-base sm:text-[1.1rem] leading-relaxed text-[#404040]">
                            {leadArticle.deck}
                          </p>

                          {leadArticle.expectedDate && leadArticle.expectedTimeRange && (
                            <p className="mt-2.5 text-xs font-sans font-medium text-[#6D28D9]">
                              Expected Window: {leadArticle.expectedDate} ·{' '}
                              {leadArticle.expectedTimeRange}
                            </p>
                          )}

                          <div className="mt-5 flex flex-wrap items-center justify-center gap-4 text-xs font-sans text-[#5A5A5A]">
                            <span>{leadArticle.byline}</span>
                            <span className="text-[#D4D4D4]">·</span>
                            <span>{leadArticle.timestampUtc}</span>
                            <span className="text-[#D4D4D4]">·</span>

                            <div className="inline-flex items-center gap-1.5 border border-[#E5E5E5] px-2 py-0.5 bg-[#FAF9F6]">
                              <button
                                type="button"
                                onClick={() =>
                                  onVoteArticle(
                                    leadArticle.id,
                                    leadArticle.templateId,
                                    1
                                  )
                                }
                                aria-label={`Upvote #1 ${leadArticle.headline}`}
                                className="p-0.5 text-[#5A5A5A] hover:text-[#121212] cursor-pointer"
                              >
                                <ChevronUp className="w-3.5 h-3.5" />
                              </button>
                              <span className="tabular-nums font-medium text-[#121212]">
                                {leadArticle.importanceScore.toFixed(0)}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onVoteArticle(
                                    leadArticle.id,
                                    leadArticle.templateId,
                                    -1
                                  )
                                }
                                aria-label={`Downvote #1 ${leadArticle.headline}`}
                                className="p-0.5 text-[#5A5A5A] hover:text-[#121212] cursor-pointer"
                              >
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleOpenStory(leadArticle.id)}
                              className="inline-flex items-center gap-1 font-medium text-[#121212] underline decoration-[#D4D4D4] underline-offset-4 hover:decoration-[#121212] cursor-pointer"
                            >
                              <span>Read full story</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </section>
                    )}

                    {/* Ranked Broadsheet Article Grid */}
                    {pagedArticles.length > 0 && (
                      <section aria-label="All Ranked Dispatches" className="pt-7 pb-6">
                        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-5">
                          <h2 className="font-display text-xl font-semibold text-[#121212]">
                            {countryName} Dispatches
                          </h2>
                          <p className="text-xs font-sans text-[#5A5A5A]">
                            Ranked by importance · Select any headline for colorful charts &amp; AI analysis
                          </p>
                        </div>

                        <div
                          data-testid="reddit-article-grid"
                          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
                        >
                          {pagedArticles.map((article) => (
                            <article
                              key={article.id}
                              data-importance-rank={article.importanceRank}
                              data-importance-score={article.importanceScore.toFixed(1)}
                              className="rounded-xl bg-[#FFFFFF] border border-[#E5E5E5] p-5 flex flex-col justify-between hover:bg-[#FAF9F6] hover:border-[#D4D4D4] transition-all"
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2 text-[11px] font-sans text-[#5A5A5A]">
                                  <span className="uppercase tracking-[0.12em] truncate">
                                    {formatRankBadge(article)} · {article.section}
                                  </span>

                                  <div className="inline-flex items-center gap-1.5 shrink-0">
                                    <span className="px-1.5 py-0.5 bg-[#FAF5FF] border border-[#DDD6FE] text-[#5B21B6] font-semibold tabular-nums text-[10px]">
                                      {article.likelihoodPct.toFixed(1)}% Likely
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onVoteArticle(article.id, article.templateId, 1)
                                      }
                                      aria-label={`Upvote #${article.importanceRank} ${article.headline}`}
                                      className="p-0.5 text-[#737373] hover:text-[#121212] cursor-pointer"
                                    >
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    </button>
                                    <span className="tabular-nums font-medium text-[#121212]">
                                      {article.importanceScore.toFixed(0)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onVoteArticle(article.id, article.templateId, -1)
                                      }
                                      aria-label={`Downvote #${article.importanceRank} ${article.headline}`}
                                      className="p-0.5 text-[#737373] hover:text-[#121212] cursor-pointer"
                                    >
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                <h3 className="mt-2.5 font-display text-[1.12rem] font-semibold leading-snug text-[#121212]">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenStory(article.id)}
                                    className="text-left hover:underline decoration-[#121212] decoration-1 underline-offset-4 cursor-pointer"
                                  >
                                    {article.headline}
                                  </button>
                                </h3>

                                <p className="mt-2 font-serif text-sm leading-relaxed text-[#4A4A4A] line-clamp-3">
                                  {article.deck}
                                </p>

                                {article.expectedDate && (
                                  <p className="mt-2 text-[11px] font-sans text-[#6D28D9] truncate">
                                    Expected: {article.expectedDate} · {article.expectedTimeRange}
                                  </p>
                                )}
                              </div>

                              <div className="mt-4 pt-3 border-t border-[#F0EFEA] flex items-center justify-between gap-2 text-[11px] font-sans text-[#5A5A5A]">
                                <span className="inline-flex items-center gap-1 truncate">
                                  {article.byAi && <Bot className="w-3 h-3 shrink-0 text-[#6D28D9]" />}
                                  <span className="truncate">
                                    {article.byAi
                                      ? 'Written by Next Moves AI'
                                      : article.sources[1] || article.sources[0]}{' '}
                                    · {article.timestampUtc}
                                  </span>
                                </span>

                                <button
                                  type="button"
                                  onClick={() => handleOpenStory(article.id)}
                                  className="shrink-0 inline-flex items-center gap-1 font-medium text-[#121212] hover:opacity-70 cursor-pointer"
                                >
                                  <span>Read</span>
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                              </div>
                            </article>
                          ))}
                        </div>

                        {/* Pagination */}
                        {totalPages > 1 && (
                          <nav
                            aria-label="Dispatch pagination"
                            className="mt-6 pt-5 border-t border-[#E5E5E5] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs font-sans text-[#5A5A5A]"
                          >
                            <span>
                              Dispatches {startIndex + 1}–{endIndex} of {gridSource.length} · Page{' '}
                              {safePage} of {totalPages}
                            </span>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={safePage <= 1}
                                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                                aria-label="Previous dispatch page"
                                className={`px-2.5 py-1 border border-[#E5E5E5] flex items-center gap-1 transition-colors cursor-pointer ${
                                  safePage <= 1
                                    ? 'opacity-40 cursor-not-allowed bg-[#FAF9F6]'
                                    : 'bg-[#FFFFFF] text-[#121212] hover:bg-[#FAF9F6]'
                                }`}
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                                <span>Previous</span>
                              </button>

                              {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => {
                                const isCurrent = pageNum === safePage;
                                return (
                                  <button
                                    key={`page-${pageNum}`}
                                    type="button"
                                    onClick={() => setCurrentPage(pageNum)}
                                    aria-label={`Go to page ${pageNum}`}
                                    aria-current={isCurrent ? 'page' : undefined}
                                    className={`w-7 h-7 flex items-center justify-center border transition-colors cursor-pointer tabular-nums ${
                                      isCurrent
                                        ? 'bg-[#121212] text-[#FFFFFF] border-[#121212] font-medium'
                                        : 'bg-[#FFFFFF] text-[#5A5A5A] border-[#E5E5E5] hover:text-[#121212]'
                                    }`}
                                  >
                                    {pageNum}
                                  </button>
                                );
                              })}

                              <button
                                type="button"
                                disabled={safePage >= totalPages}
                                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                                aria-label="Next dispatch page"
                                className={`px-2.5 py-1 border border-[#E5E5E5] flex items-center gap-1 transition-colors cursor-pointer ${
                                  safePage >= totalPages
                                    ? 'opacity-40 cursor-not-allowed bg-[#FAF9F6]'
                                    : 'bg-[#FFFFFF] text-[#121212] hover:bg-[#FAF9F6]'
                                }`}
                              >
                                <span>Next</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </nav>
                        )}
                      </section>
                    )}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Clean Minimalist Broadsheet Footer */}
          <footer className="mt-4 pt-5 border-t border-[#E5E5E5] flex flex-wrap items-center justify-between gap-2 text-xs font-sans text-[#5A5A5A]">
            <span>Next Moves · Read-only world, clean-energy &amp; market dispatches</span>
            <div className="flex items-center gap-4">
              {warmupSummary && (
                <span className="text-[11px] text-[#6D28D9]">
                  Swarm: {warmupSummary.accuracyPct.toFixed(0)}% ({warmupSummary.totalGuesses}{' '}
                  checks, 25–60s)
                </span>
              )}
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-1 underline decoration-[#D4D4D4] underline-offset-4 hover:text-[#121212] cursor-pointer"
              >
                <Database className="w-3 h-3" />
                <span>Saved snapshots &amp; apps</span>
              </button>
            </div>
          </footer>
        </div>

        <SettingsDownloadModal
          isOpen={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          countryName={countryName}
          savedSnapshots={savedSnapshots}
          onSaveSnapshotNow={onSaveSnapshotNow}
          onRestoreSnapshot={onRestoreSnapshot}
          onImportSnapshot={onImportSnapshot}
        />
      </main>
    </div>
  );
}
