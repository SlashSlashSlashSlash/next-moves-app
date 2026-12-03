'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdaptiveMicrostructureEngine,
  NO_TX_MODE,
  type AdaptiveTelemetrySnapshot,
} from '@/lib/adaptive-engine';
import {
  computeCombinedAlertScore,
  getCountryProfile,
  scoreGeopoliticalEvents,
  type GeopoliticalAssessment,
  type RawGeoArticle,
} from '@/lib/geopolitics';
import type { HorizonSummary } from '@/lib/historical-horizons';
import type { BinaryVaultFrame } from '@/lib/binary-vault';
import {
  DeepReinforcedOnlineLearner,
  NO_TRADING_LOCK,
  type DeepReinforcementRecord,
  type PersistedNextMovesState,
} from '@/lib/reinforcement-binary';
import {
  buildMlSnapshotRecord,
  runSwarmWarmup50,
  type IntradayBar,
  type MlSnapshotRecord,
  type SolarRadiationPoint,
  type SwarmWarmupSummary,
} from '@/lib/swarm-warmup';
import {
  loadLocalSnapshots,
  mergeSnapshots,
  saveLocalSnapshot,
  saveLocalSnapshotList,
} from '@/lib/snapshot-storage';
import {
  composeMlNewsFeed,
  type AiComposedInput,
  type JournalisticArticle,
  type ScenarioArticleInput,
  type SweetSpotCalibration,
} from '@/lib/news-ml-composer';
import {
  PaperOrchestraForensicWriter,
  type ForensicCase,
} from '@/lib/forensic-orchestra';
import type { DailyMarketPoint, SecondaryDailyPoint } from './SourceSignalVisual';
import { NextMovesGazette, type WarmupProgressState } from './NextMovesGazette';

const DEFAULT_SYMBOL = 'BTCUSDT';
const ALERT_THRESHOLD = 0.72;
const RANK_EVALUATION_INTERVAL_MS = 5000;
const OFFLINE_CACHE_KEY = 'next_moves_offline_cache_v1';

export interface RvolScanAsset {
  symbol: string;
  baseAsset: string;
  name: string;
  sector: string;
  lastPrice: number;
  priceChangePct: number;
  rvol: number;
  rvol24h: number;
  rvolIntraday: number;
  zScore: number;
  volume24h: number;
  quoteVolume24h: number;
  avgVolume30d: number;
  marketScore: number;
  regime: 'QUIET' | 'ACCUMULATION' | 'BREAKOUT_DRIFT' | 'VOLATILITY_SURGE';
  sparkline?: number[];
  intradayRvolSeries?: number[];
  source?: string;
  updatedAtMs?: number;
}

export interface TickerRelationEdge {
  sourceSymbol: string;
  targetSymbol: string;
  returnCorrelation: number;
  cosineSimilarity: number;
  combinedStrength: number;
  relationType: 'CO_SURGE' | 'COUPLED_DRIFT' | 'DIVERGENT_HEDGE' | 'WEAK_LINK';
}

interface EditionSnapshot {
  telemetry: AdaptiveTelemetrySnapshot;
  reinforcement: DeepReinforcementRecord | null;
  horizon: HorizonSummary | null;
  recentDaily: DailyMarketPoint[];
  secondaryDaily: SecondaryDailyPoint[];
  solarDaily: SolarRadiationPoint[];
  graphSources: string[];
  warmupSummary: SwarmWarmupSummary | null;
  articles: JournalisticArticle[];
  evaluatedAtMs: number | null;
}

function getIndicatorLabel(regime?: string): string {
  switch (regime) {
    case 'VOLATILITY_SURGE':
      return 'Heightened swings';
    case 'BREAKOUT_DRIFT':
      return 'Directional shift';
    case 'ACCUMULATION':
      return 'Steady participation';
    default:
      return 'Calm baseline';
  }
}

export function WorldPredictorApp() {
  const [countryInput, setCountryInput] = useState<string>('United States');
  const [selectedSymbol, setSelectedSymbol] = useState<string>(DEFAULT_SYMBOL);
  const [openArticleId, setOpenArticleId] = useState<string | null>(null);
  const [isLoadingFeed, setIsLoadingFeed] = useState<boolean>(true);
  const [pretrainComplete, setPretrainComplete] = useState<boolean>(false);
  const [pretrainError, setPretrainError] = useState<string | null>(null);
  const [pretrainRetryNonce, setPretrainRetryNonce] = useState<number>(0);
  const [isComposingAi, setIsComposingAi] = useState<boolean>(false);
  const [aiComposeError, setAiComposeError] = useState<string | null>(null);
  const [savedSnapshots, setSavedSnapshots] = useState<MlSnapshotRecord[]>([]);
  const [rvolAssets, setRvolAssets] = useState<RvolScanAsset[]>([]);
  const [subSubSwarmRelations, setSubSubSwarmRelations] = useState<TickerRelationEdge[]>([]);
  const [isScanningRvol, setIsScanningRvol] = useState<boolean>(false);
  const [rvolScanError, setRvolScanError] = useState<string | null>(null);
  const [isOfflineMode, setIsOfflineMode] = useState<boolean>(false);
  const isOfflineModeRef = useRef<boolean>(false);
  const [warmupProgress, setWarmupProgress] = useState<WarmupProgressState>({
    active: true,
    guessesCompleted: 0,
    targetGuesses: 80,
    accuracyPct: 0,
    stageLabel: 'Fetching real intraday market bars, solar & wire feeds',
  });

  const countryProfile = useMemo(() => getCountryProfile(countryInput), [countryInput]);

  // Continuous background adaptive engines (update silently, keeping UI calm)
  const engineRef = useRef<AdaptiveMicrostructureEngine | null>(null);
  const learnerRef = useRef<DeepReinforcedOnlineLearner | null>(null);
  const forensicWriterRef = useRef<PaperOrchestraForensicWriter | null>(null);

  if (engineRef.current === null) {
    engineRef.current = new AdaptiveMicrostructureEngine(DEFAULT_SYMBOL);
  }
  if (learnerRef.current === null) {
    learnerRef.current = new DeepReinforcedOnlineLearner(42);
  }
  if (forensicWriterRef.current === null) {
    forensicWriterRef.current = new PaperOrchestraForensicWriter();
  }

  // Latest live background state stored in refs for the 5-second evaluator
  const latestTelemetryRef = useRef<AdaptiveTelemetrySnapshot | null>(null);
  const latestReinforcementRef = useRef<DeepReinforcementRecord | null>(null);
  const latestHorizonRef = useRef<HorizonSummary | null>(null);
  const latestRecentDailyRef = useRef<DailyMarketPoint[]>([]);
  const latestSecondaryDailyRef = useRef<SecondaryDailyPoint[]>([]);
  const latestIntraday1mRef = useRef<IntradayBar[]>([]);
  const latestSolarDailyRef = useRef<SolarRadiationPoint[]>([]);
  const latestGraphSourcesRef = useRef<string[]>([]);
  const latestWarmupRef = useRef<SwarmWarmupSummary | null>(null);
  const sweetSpotRef = useRef<SweetSpotCalibration | null>(null);
  const latestArticlesRef = useRef<RawGeoArticle[]>([]);
  const latestAssessmentRef = useRef<GeopoliticalAssessment | null>(null);
  const aiComposedMapRef = useRef<Record<string, AiComposedInput>>({});
  const scenarioArticlesRef = useRef<ScenarioArticleInput[]>([]);
  const rvolAssetsRef = useRef<RvolScanAsset[]>([]);
  const subSubSwarmRelationsRef = useRef<TickerRelationEdge[]>([]);
  const isComposingInFlightRef = useRef<boolean>(false);
  const composeCycleSeqRef = useRef<number>(0);
  const lastComposedKeyRef = useRef<string>('');
  const countryEpochRef = useRef<number>(0);
  const pretrainEpochRef = useRef<number>(0);
  const pretrainCompleteRef = useRef<boolean>(false);
  const selectedSymbolRef = useRef<string>(DEFAULT_SYMBOL);

  const horizonNormRef = useRef<number>(0.5);
  const horizonSlopeRef = useRef<number>(0);
  const horizonTierBitRef = useRef<0 | 1 | 2 | 3>(2);
  const primaryHorizonTierRef = useRef<string>('1Y');
  const newsScoreRef = useRef<number>(0);
  const countryNameRef = useRef<string>('United States');

  // Conviction locks & rank stability ("keep old ranks" unless beaten by >= RANK_SWAP_HYSTERESIS_PTS)
  const lockedTemplateIdRef = useRef<string | null>(null);
  const lockedBestArticleIdRef = useRef<string | null>(null);
  const previousRanksRef = useRef<Record<string, number>>({});
  const rankDwellCountsRef = useRef<Record<string, number>>({});
  const articleVotesRef = useRef<Record<string, number>>({});
  const lastMemoryPersistStepRef = useRef<number>(-1);
  const lastPersistMsRef = useRef<number>(0);
  const isPersistingRef = useRef<boolean>(false);
  const prevWord64Ref = useRef<bigint>(BigInt(0));
  const latestForensicCaseRef = useRef<ForensicCase | null>(null);

  // Initial SSR-safe empty-articles state
  const [edition, setEdition] = useState<EditionSnapshot>(() => {
    const initSnap = new AdaptiveMicrostructureEngine(DEFAULT_SYMBOL).getSnapshot();
    return {
      telemetry: initSnap,
      reinforcement: null,
      horizon: null,
      recentDaily: [],
      secondaryDaily: [],
      solarDaily: [],
      graphSources: [],
      warmupSummary: null,
      articles: [],
      evaluatedAtMs: null,
    };
  });

  // 5-second deterministic best-article & importance evaluator
  const evaluateBestEdition = useCallback((nowMs: number, targetCountryName?: string) => {
    const snap = latestTelemetryRef.current ?? engineRef.current?.getSnapshot();
    if (!snap) return;

    const rl = latestReinforcementRef.current;
    const horizon = latestHorizonRef.current;

    // Strict No-Fake Pretrain Gate: show ZERO articles until real /api/pretrain completes
    if (!pretrainCompleteRef.current) {
      setEdition({
        telemetry: snap,
        reinforcement: rl,
        horizon,
        recentDaily: latestRecentDailyRef.current,
        secondaryDaily: latestSecondaryDailyRef.current,
        solarDaily: latestSolarDailyRef.current,
        graphSources: latestGraphSourcesRef.current,
        warmupSummary: null,
        articles: [],
        evaluatedAtMs: nowMs,
      });
      return;
    }

    const countryName = targetCountryName ?? countryNameRef.current;
    const activeSymbol = selectedSymbolRef.current;
    const rawGeo = latestArticlesRef.current;

    const geoAssessment: GeopoliticalAssessment | null =
      rawGeo.length > 0 ? scoreGeopoliticalEvents(rawGeo, countryName, nowMs) : null;

    const newsScore = geoAssessment?.newsScore ?? newsScoreRef.current;
    const combinedAlert = computeCombinedAlertScore(snap.marketScore, newsScore, ALERT_THRESHOLD);

    const rankedArticles = composeMlNewsFeed({
      symbol: activeSymbol,
      telemetry: snap,
      horizon,
      reinforcement: rl,
      geopolitics: geoAssessment,
      combinedAlert,
      nowMs,
      lockedTemplateId: lockedTemplateIdRef.current,
      lockedBestArticleId: lockedBestArticleIdRef.current,
      previousRanks: previousRanksRef.current,
      rankDwellCounts: rankDwellCountsRef.current,
      articleVotes: articleVotesRef.current,
      forensicWriter: forensicWriterRef.current,
      realEventsOnly: false,
      aiComposedMap: aiComposedMapRef.current,
      scenarioArticles: scenarioArticlesRef.current,
      warmupSummary: latestWarmupRef.current,
      sweetSpot: sweetSpotRef.current,
    });

    const nextRanks: Record<string, number> = {};
    const nextDwell: Record<string, number> = {};
    for (const art of rankedArticles) {
      nextRanks[art.id] = art.importanceRank;
      const heldSameRank = previousRanksRef.current[art.id] === art.importanceRank;
      nextDwell[art.id] = heldSameRank ? (rankDwellCountsRef.current[art.id] ?? 0) + 1 : 0;
    }
    previousRanksRef.current = nextRanks;
    rankDwellCountsRef.current = nextDwell;

    if (rankedArticles[0]) {
      lockedBestArticleIdRef.current = rankedArticles[0].id;
    }

    setEdition({
      telemetry: snap,
      reinforcement: rl,
      horizon,
      recentDaily: latestRecentDailyRef.current,
      secondaryDaily: latestSecondaryDailyRef.current,
      solarDaily: latestSolarDailyRef.current,
      graphSources: latestGraphSourcesRef.current,
      warmupSummary: latestWarmupRef.current,
      articles: rankedArticles,
      evaluatedAtMs: nowMs,
    });
  }, []);

  // Save a portable ML snapshot across BOTH browser localStorage and server /api/next-moves
  const commitMlSnapshot = useCallback(
    async (warmupOverride?: SwarmWarmupSummary | null) => {
      const learner = learnerRef.current;
      if (!learner) return null;
      const snapRecord = buildMlSnapshotRecord({
        countryName: countryNameRef.current,
        symbol: DEFAULT_SYMBOL,
        learner,
        warmup: warmupOverride ?? latestWarmupRef.current,
        nowMs: Date.now(),
      });

      const merged = saveLocalSnapshot(snapRecord);
      setSavedSnapshots(merged);

      try {
        const binExport = learner.exportBinarySaveParams();
        const res = await fetch('/api/next-moves', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            state: snapRecord.persistedState,
            latestBin32: latestReinforcementRef.current?.preBinary32 ?? null,
            horizonTier: primaryHorizonTierRef.current,
            snapshotRecord: snapRecord,
            binarySave: {
              version: binExport.version,
              word64Hex: snapRecord.hex64,
              score: binExport.score,
              punishmentTotal: binExport.punishmentTotal,
              rollbacks: binExport.rollbacks,
              weights: binExport.weights,
            },
          }),
        });
        if (res.ok) {
          const payload = (await res.json()) as { snapshots?: MlSnapshotRecord[] };
          if (Array.isArray(payload.snapshots)) {
            setSavedSnapshots((prev) => saveLocalSnapshotList(mergeSnapshots(payload.snapshots!, prev)));
          }
        }
      } catch {
        // LocalStorage copy remains persisted even when offline
      }

      return snapRecord;
    },
    []
  );

  // Compose deep 6-paragraph AI dispatches grounded in verified news + 50-guess swarm warmup
  const requestAiArticles = useCallback(
    async (
      countryName: string,
      assessment: GeopoliticalAssessment,
      epoch: number,
      forceRefresh = false
    ) => {
      const topEvents = assessment.events.slice(0, 8);
      if (topEvents.length === 0) return;

      const warmup = latestWarmupRef.current;
      const batchKey = `${countryName}::${warmup?.expectedWindowIso ?? 'live'}::${topEvents
        .map((e) => e.id)
        .join('|')}`;
      if (!forceRefresh && lastComposedKeyRef.current === batchKey) {
        return;
      }
      if (isComposingInFlightRef.current) {
        return;
      }

      isComposingInFlightRef.current = true;
      composeCycleSeqRef.current += 1;
      lastComposedKeyRef.current = batchKey;
      setIsComposingAi(true);
      setAiComposeError(null);

      try {
        const snap = latestTelemetryRef.current ?? engineRef.current?.getSnapshot();
        const rl = latestReinforcementRef.current;
        const horizon = latestHorizonRef.current;

        const latestDailyRvol =
          latestRecentDailyRef.current[latestRecentDailyRef.current.length - 1]?.rvol ?? 1.0;
        const effectiveRvol =
          snap && snap.totalTicks >= 45 && snap.rvol >= 0.45
            ? snap.rvol
            : warmup?.rvolLatest ?? latestDailyRvol;

        const predShiftPct =
          ((rl?.predicted01 ?? 0.5) - 0.5) * 8 + (horizon?.primarySlopePct ?? 0) * 0.25;

        const res = await fetch('/api/articles/compose', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            countryName,
            symbol: selectedSymbolRef.current,
            cycleSeq: composeCycleSeqRef.current,
            events: topEvents.map((ev) => ({
              id: ev.id,
              title: ev.title,
              source: ev.source,
              url: ev.url,
              publishedAtMs: ev.publishedAtMs,
              eventScore: ev.eventScore,
              matchedTerms: ev.matchedTerms,
              greenEnergyTerms: ev.greenEnergyTerms ?? [],
              corroborations: ev.corroborations ?? 1,
              origin: ev.origin,
            })),
            allSourcesSummary: {
              activeFeeds: latestGraphSourcesRef.current,
              excludedConfirmedCount: assessment.excludedConfirmedCount ?? 0,
              countryMatchedCount: assessment.countryMatchedCount ?? topEvents.length,
              topThemes: assessment.topThemes,
            },
            rvolAssets: rvolAssetsRef.current.slice(0, 10),
            subSubSwarmRelations: subSubSwarmRelationsRef.current.slice(0, 12),
            mlSignals: {
              rvol: effectiveRvol,
              marketIndicator: getIndicatorLabel(snap?.regime),
              horizonLabel: horizon?.primaryLabel ?? 'Past 1 Year',
              slopePct: horizon?.primarySlopePct ?? 0,
              forecastPct: predShiftPct,
              likelihoodPct: Math.min(84, Math.max(28, Math.round(44 + assessment.newsScore * 32))),
              newsPressure: assessment.newsScore,
              stance: rl?.stance ?? 'HOLD',
              swarmAccuracyPct: warmup?.accuracyPct ?? 68,
              swarmGuessesCount: warmup?.totalGuesses ?? 60,
              horizonWindowSec: '25–60s',
              expectedDate: warmup?.expectedWindowDate,
              expectedTimeRange: warmup?.expectedTimeRange,
              expectedBoomWindow: warmup?.expectedBoomWindow,
              rvolNote: warmup?.rvolNote,
              noiseNote: warmup?.noiseNote,
              slightIncreaseNote: warmup?.slightIncreaseNote,
              solarCorrelationNote: warmup?.solarCorrelationNote,
              solarAvgMjM2: warmup?.solarAvgMjM2,
              solarAnomalyPct: warmup?.solarAnomalyPct,
              sweetSpot: sweetSpotRef.current ?? undefined,
            },
          }),
        });

        const payload = (await res.json()) as {
          articles?: Array<{
            sourceEventId: string;
            headline: string;
            deck: string;
            section: string;
            readTimeMin: number;
            paragraphs: string[];
            pullQuote: string;
            forecastSummary: string;
            expectedDate?: string;
            expectedTimeRange?: string;
            expectedBoomNote?: string;
            greenEnergyLink?: string;
            likelihoodPct?: number;
          }>;
          scenarioArticles?: ScenarioArticleInput[];
          error?: string;
        };

        if (epoch !== countryEpochRef.current) return;

        if (!res.ok) {
          lastComposedKeyRef.current = '';
          setAiComposeError(
            payload.error ||
              'Local ML article composer encountered an error.'
          );
          return;
        }

        if (Array.isArray(payload.scenarioArticles)) {
          scenarioArticlesRef.current = payload.scenarioArticles;
        }

        if (Array.isArray(payload.articles) && payload.articles.length > 0) {
          const nextMap = { ...aiComposedMapRef.current };
          for (const item of payload.articles) {
            const rawGreen = (item.greenEnergyLink ?? '').trim();
            const isUrl =
              /^https?:\/\//i.test(rawGreen) ||
              rawGreen.includes('://') ||
              (rawGreen.length > 0 && !/\s/.test(rawGreen));
            nextMap[item.sourceEventId] = {
              headline: item.headline,
              deck: item.deck,
              section: item.section,
              readTimeMin: item.readTimeMin,
              paragraphs: item.paragraphs,
              pullQuote: item.pullQuote,
              forecastSummary: item.forecastSummary,
              expectedDate: item.expectedDate,
              expectedTimeRange: item.expectedTimeRange,
              expectedBoomNote: item.expectedBoomNote,
              likelihoodPct: item.likelihoodPct,
              greenEnergyLink:
                !rawGreen || isUrl ? latestWarmupRef.current?.solarCorrelationNote : rawGreen,
            };
          }
          aiComposedMapRef.current = nextMap;
          setAiComposeError(null);
          evaluateBestEdition(Date.now(), countryName);
        } else if (Array.isArray(payload.scenarioArticles) && payload.scenarioArticles.length > 0) {
          setAiComposeError(null);
          evaluateBestEdition(Date.now(), countryName);
        }
      } catch {
        if (epoch === countryEpochRef.current) {
          lastComposedKeyRef.current = '';
          setAiComposeError(
            'AI article desk encountered a network interruption. Showing verified wire dispatches.'
          );
        }
      } finally {
        isComposingInFlightRef.current = false;
        if (epoch === countryEpochRef.current) {
          setIsComposingAi(false);
        }
      }
    },
    [evaluateBestEdition]
  );

  // Execute real Rust/C + Python sweet-spot pretraining and >= 50-check swarm audit (ZERO faking)
  const runAnimatedWarmup = useCallback(
    async (
      intradayBars: IntradayBar[],
      solarDaily: SolarRadiationPoint[],
      newsPressure: number,
      countryName: string,
      epoch: number
    ) => {
      const learner = learnerRef.current;
      const activeSymbol = selectedSymbolRef.current;
      if (!learner || intradayBars.length < 30) {
        if (epoch === countryEpochRef.current) {
          pretrainCompleteRef.current = false;
          setPretrainComplete(false);
          setPretrainError(
            `Insufficient real intraday bars for ${activeSymbol} (${intradayBars.length}/30 minimum). Retry when exchange feeds respond.`
          );
          setWarmupProgress((prev) => ({
            ...prev,
            active: false,
            stageLabel: 'Pretraining blocked: insufficient real market bars',
          }));
        }
        return;
      }

      setPretrainError(null);
      setWarmupProgress({
        active: true,
        guessesCompleted: 0,
        targetGuesses: 80,
        accuracyPct: 0,
        stageLabel: `Running 5-epoch Rust/C + Python sweet-spot pretrain for ${countryName} (${activeSymbol})`,
      });

      let serverSweetSpot: SweetSpotCalibration | undefined;
      if (!isOfflineModeRef.current && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
          const preRes = await fetch('/api/pretrain', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              intraday1m: intradayBars,
              solarDaily,
              newsPressure,
              countryName,
              symbol: activeSymbol,
              minGuesses: 80,
              epochs: 5,
            }),
          });
          if (epoch !== countryEpochRef.current) return;
          if (preRes.ok) {
            const preJson = (await preRes.json()) as {
              sweetSpot?: SweetSpotCalibration;
              accuracyPct?: number;
              totalGuesses?: number;
            };
            if (preJson.sweetSpot) {
              serverSweetSpot = preJson.sweetSpot;
              sweetSpotRef.current = preJson.sweetSpot;
            }
            if (typeof preJson.accuracyPct === 'number') {
              setWarmupProgress({
                active: true,
                guessesCompleted: preJson.totalGuesses ?? 80,
                targetGuesses: preJson.totalGuesses ?? 80,
                accuracyPct: preJson.accuracyPct,
                stageLabel: `Applying calibrated sweet-spot parameters & auditing 9-node swarm`,
              });
            }
          }
        } catch {
          // Proceed with local TypeScript learner if /api/pretrain subprocess is unavailable
        }
      }

      if (epoch !== countryEpochRef.current) return;

      const summary = runSwarmWarmup50({
        learner,
        intradayBars,
        newsPressure,
        solarDaily,
        countryName,
        symbol: activeSymbol,
        nowMs: Date.now(),
        minGuesses: 80,
        trainingEpochs: 5,
        sweetSpot: serverSweetSpot
          ? {
              temperature: serverSweetSpot.temperature,
              plattA: serverSweetSpot.plattA,
              plattB: serverSweetSpot.plattB,
              l2Decay: serverSweetSpot.bestL2,
              hysteresisMargin: serverSweetSpot.hysteresisMargin,
              confidenceCap: serverSweetSpot.calibratedLikelihoodCap
                ? serverSweetSpot.calibratedLikelihoodCap / 100
                : undefined,
            }
          : undefined,
      });

      if (epoch !== countryEpochRef.current) return;

      latestWarmupRef.current = summary;
      if (summary.lastRecord) {
        latestReinforcementRef.current = summary.lastRecord;
      }

      pretrainCompleteRef.current = true;
      setPretrainComplete(true);
      setPretrainError(null);
      setWarmupProgress({
        active: false,
        guessesCompleted: summary.totalGuesses,
        targetGuesses: summary.totalGuesses,
        accuracyPct: summary.accuracyPct,
        stageLabel: `Calibrated (${summary.trainingEpochs} epochs · Brier ${(summary.brierScore ?? 0).toFixed(3)})`,
      });

      await commitMlSnapshot(summary);
      evaluateBestEdition(Date.now(), countryName);

      if (latestAssessmentRef.current) {
        void requestAiArticles(countryName, latestAssessmentRef.current, epoch, true);
      }
    },
    [commitMlSnapshot, evaluateBestEdition, requestAiArticles]
  );

  const handleRetryAiCompose = useCallback(() => {
    if (latestAssessmentRef.current) {
      void requestAiArticles(
        countryNameRef.current,
        latestAssessmentRef.current,
        countryEpochRef.current,
        true
      );
    }
  }, [requestAiArticles]);

  const handleRestoreSnapshot = useCallback(
    (snap: MlSnapshotRecord) => {
      if (!learnerRef.current) return;
      learnerRef.current.hydrateState(snap.persistedState);
      if (snap.countryName && snap.countryName !== countryNameRef.current) {
        countryEpochRef.current += 1;
        countryNameRef.current = snap.countryName;
        setCountryInput(snap.countryName);
      }
      evaluateBestEdition(Date.now(), snap.countryName || countryNameRef.current);
    },
    [evaluateBestEdition]
  );

  const handleImportSnapshot = useCallback(
    (snap: MlSnapshotRecord) => {
      const merged = saveLocalSnapshot(snap);
      setSavedSnapshots(merged);
      handleRestoreSnapshot(snap);
    },
    [handleRestoreSnapshot]
  );

  const handleChangeCountry = useCallback(
    (nextCountry: string) => {
      countryEpochRef.current += 1;
      countryNameRef.current = nextCountry;
      pretrainCompleteRef.current = false;
      setPretrainComplete(false);
      setPretrainError(null);
      lockedBestArticleIdRef.current = null;
      previousRanksRef.current = {};
      rankDwellCountsRef.current = {};
      latestArticlesRef.current = [];
      latestAssessmentRef.current = null;
      scenarioArticlesRef.current = [];
      lastComposedKeyRef.current = '';
      newsScoreRef.current = 0;
      setOpenArticleId(null);
      setIsLoadingFeed(true);
      setAiComposeError(null);
      setWarmupProgress({
        active: true,
        guessesCompleted: 0,
        targetGuesses: 60,
        accuracyPct: 0,
        stageLabel: `Fetching real intraday market bars, solar & wire feeds for ${nextCountry}`,
      });
      setCountryInput(nextCountry);
      evaluateBestEdition(Date.now(), nextCountry);
    },
    [evaluateBestEdition]
  );

  const handleChangeSymbol = useCallback(
    (nextSymbol: string) => {
      const clean = nextSymbol.toUpperCase().replace(/[^A-Z0-9]/g, '') || DEFAULT_SYMBOL;
      if (clean === selectedSymbolRef.current) return;
      countryEpochRef.current += 1;
      selectedSymbolRef.current = clean;
      pretrainCompleteRef.current = false;
      setPretrainComplete(false);
      setPretrainError(null);
      previousRanksRef.current = {};
      rankDwellCountsRef.current = {};
      lastComposedKeyRef.current = '';
      engineRef.current?.resetForSymbol(clean);
      setSelectedSymbol(clean);
      setWarmupProgress({
        active: true,
        guessesCompleted: 0,
        targetGuesses: 60,
        accuracyPct: 0,
        stageLabel: `Re-pretraining swarm on ${clean} real intraday bars`,
      });
      evaluateBestEdition(Date.now(), countryNameRef.current);
    },
    [evaluateBestEdition]
  );

  const handleSearchRvol = useCallback(async (query: string, minRvol = 0, showSpinner = true) => {
    if (showSpinner) {
      setIsScanningRvol(true);
      setRvolScanError(null);
    }
    try {
      const res = await fetch(
        `/api/rvol-scan?q=${encodeURIComponent(query)}&minRvol=${encodeURIComponent(
          String(minRvol)
        )}`,
        { cache: 'no-store' }
      );
      if (!res.ok) {
        setRvolScanError(`RVOL scan failed (HTTP ${res.status})`);
        return;
      }
      const data = (await res.json()) as {
        assets?: RvolScanAsset[];
        subSubSwarmRelations?: TickerRelationEdge[];
      };
      if (Array.isArray(data.assets)) {
        rvolAssetsRef.current = data.assets;
        setRvolAssets(data.assets);
        setRvolScanError(null);
      }
      if (Array.isArray(data.subSubSwarmRelations)) {
        subSubSwarmRelationsRef.current = data.subSubSwarmRelations;
        setSubSubSwarmRelations(data.subSubSwarmRelations);
      }
    } catch {
      setRvolScanError('Unable to reach global RVOL scanner.');
    } finally {
      if (showSpinner) {
        setIsScanningRvol(false);
      }
    }
  }, []);

  const handleRetryPretrain = useCallback(() => {
    setPretrainError(null);
    setPretrainRetryNonce((n) => n + 1);
  }, []);

  const handleToggleOfflineMode = useCallback(() => {
    const next = !isOfflineModeRef.current;
    isOfflineModeRef.current = next;
    setIsOfflineMode(next);
    if (!next) {
      setPretrainRetryNonce((n) => n + 1);
    }
  }, []);

  const handleVoteArticle = useCallback(
    (articleId: string, templateId: string, delta: 1 | -1) => {
      const prev = articleVotesRef.current[articleId] ?? 0;
      articleVotesRef.current = {
        ...articleVotesRef.current,
        [articleId]: Math.max(-10, Math.min(20, prev + delta)),
      };
      if (learnerRef.current && templateId !== 'WIRE_FEED') {
        learnerRef.current.nudgeTemplatePreference(templateId, delta * 0.08);
      }
      evaluateBestEdition(Date.now());
    },
    [evaluateBestEdition]
  );

  // Persist Next Moves JSON state + .bin Binary Vault + PaperOrchestra files in background
  const persistAgentMemory = useCallback(
    async (
      rec: DeepReinforcementRecord,
      snap: AdaptiveTelemetrySnapshot,
      horizonTier: string,
      newsScore: number,
      exportedState: PersistedNextMovesState,
      binarySave: {
        version: number;
        word64Hex: string;
        score: number;
        punishmentTotal: number;
        rollbacks: number;
        weights: number[];
      }
    ) => {
      try {
        const fw = forensicWriterRef.current;
        const forensicSkillsMd = fw
          ? fw.generateSkillsMarkdown({
              rollbacks: rec.rollbacks,
              activeHex64: rec.hex64,
              score: rec.reinforcementScore,
            })
          : undefined;
        const researchPaperMd = fw
          ? fw.generateResearchPaperMarkdown({
              rollbacks: rec.rollbacks,
              symbol: DEFAULT_SYMBOL,
              horizonTier,
            })
          : undefined;
        const paperLogEntry = fw
          ? fw.generatePaperLogEntry({
              country: countryNameRef.current,
              windowTier: horizonTier,
              score: rec.reinforcementScore,
              latestCase: latestForensicCaseRef.current ?? undefined,
            })
          : undefined;

        await Promise.all([
          fetch('/api/agent/memory', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              symbol: DEFAULT_SYMBOL,
              step: rec.step,
              reinforcementScore: rec.reinforcementScore,
              punishmentTotal: rec.punishmentTotal,
              preBinary: rec.preBinary,
              postBinary: rec.postBinary,
              preBinary32: rec.preBinary32,
              residualError: rec.residualError,
              weights: rec.featureWeights,
              horizonTier,
              countryName: countryNameRef.current,
              newsScore,
              rvol: snap.rvol,
              forensicSkillsMd,
              researchPaperMd,
              paperLogEntry,
            }),
          }),
          fetch('/api/next-moves', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              state: exportedState,
              latestBin32: rec.preBinary32,
              horizonTier,
              binarySave,
            }),
          }),
        ]);
      } catch {
        // Silent best-effort archival persistence
      }
    },
    []
  );

  // Background continuous learning step
  const runCalibrationStep = useCallback(
    (snap: AdaptiveTelemetrySnapshot, timestampMs: number) => {
      const learner = learnerRef.current;
      if (!learner || !NO_TX_MODE || !NO_TRADING_LOCK) return;

      latestTelemetryRef.current = snap;

      const rvolNorm = Math.min(1, snap.rvol / 4);
      const tickVelocityNorm = Math.min(1, snap.tps / 40);
      const bookVacuumNorm = Math.min(1, Math.max(0, snap.liquidityVacuum));
      const macroHorizonNorm = horizonNormRef.current;
      const newsIntensity = newsScoreRef.current;
      const momentumEnergy = Math.min(
        1,
        Math.abs(snap.zScore) / 4 + Math.abs(snap.bookImbalance) * 0.25
      );
      const realizedTarget01 = Math.min(1, Math.max(0, snap.marketScore));

      const rec = learner.step({
        rvolNorm,
        rvolRaw: snap.rvol,
        zScoreRaw: snap.zScore,
        slopePctRaw: horizonSlopeRef.current,
        tierBitIndex: horizonTierBitRef.current,
        tickVelocityNorm,
        bookVacuumNorm,
        macroHorizonNorm,
        newsIntensity,
        momentumEnergy,
        realizedTarget01,
        selectedTemplateId: lockedTemplateIdRef.current ?? 'NM_DRIFT_01',
        timestampMs,
      });

      latestReinforcementRef.current = rec;

      const preWord64 =
        prevWord64Ref.current !== BigInt(0)
          ? prevWord64Ref.current
          : BigInt('0b' + (rec.preBinary64 || '0'));
      const postWord64 = BigInt('0x' + (rec.hex64 || '0'));
      if (forensicWriterRef.current) {
        latestForensicCaseRef.current = forensicWriterRef.current.reviewSettledPrediction({
          timestampMs,
          country: countryNameRef.current,
          windowTier: primaryHorizonTierRef.current,
          predMove: rec.predicted01 - 0.5,
          actualMove: rec.realized01 - 0.5,
          preWord64,
          postWord64,
          scoreAfter: rec.reinforcementScore,
          punishmentDelta: rec.punishmentSubtracted,
        });
      }
      prevWord64Ref.current = postWord64;

      const nowMs = Date.now();
      const elapsedPersist = nowMs - lastPersistMsRef.current;
      const shouldPersist =
        !isPersistingRef.current &&
        (lastMemoryPersistStepRef.current < 0 ||
          rec.step - lastMemoryPersistStepRef.current >= 25 ||
          (!rec.withinThreshold && elapsedPersist >= 2000));

      if (shouldPersist) {
        lastMemoryPersistStepRef.current = rec.step;
        lastPersistMsRef.current = nowMs;
        isPersistingRef.current = true;
        const binExport = learner.exportBinarySaveParams();
        void persistAgentMemory(
          rec,
          snap,
          primaryHorizonTierRef.current,
          newsScoreRef.current,
          learner.exportState(),
          {
            version: binExport.version,
            word64Hex: rec.hex64,
            score: binExport.score,
            punishmentTotal: binExport.punishmentTotal,
            rollbacks: binExport.rollbacks,
            weights: binExport.weights,
          }
        ).finally(() => {
          isPersistingRef.current = false;
        });
      }
    },
    [persistAgentMemory]
  );

  // 1. Hydrate prior learning state & cross-session ML snapshots on mount
  useEffect(() => {
    let active = true;
    const localSaved = loadLocalSnapshots();
    if (localSaved.length > 0 && learnerRef.current) {
      setSavedSnapshots(localSaved);
      learnerRef.current.hydrateState(localSaved[0].persistedState);
    }

    const restoreState = async () => {
      try {
        const [nmRes] = await Promise.all([
          fetch('/api/next-moves', { cache: 'no-store' }),
          fetch('/api/agent/memory', { cache: 'no-store' }).catch(() => null),
        ]);
        if (!nmRes.ok || !active) return;
        const data = (await nmRes.json()) as {
          state?: PersistedNextMovesState | null;
          snapshots?: MlSnapshotRecord[];
          binaryFrame?: {
            version: number;
            hex64: string;
            bin64: string;
            score: number;
            punishmentTotal: number;
            rollbacks: number;
            weights: number[];
            byteLength: number;
          } | null;
        };
        if (data.state && learnerRef.current && active) {
          learnerRef.current.hydrateState(data.state);
        }
        if (data.binaryFrame && learnerRef.current && active) {
          const frame: BinaryVaultFrame = {
            version: data.binaryFrame.version,
            word64: BigInt('0x' + (data.binaryFrame.hex64 || '0')),
            hex64: data.binaryFrame.hex64,
            bin64: data.binaryFrame.bin64,
            score: data.binaryFrame.score,
            punishmentTotal: data.binaryFrame.punishmentTotal,
            rollbacks: data.binaryFrame.rollbacks,
            weights: data.binaryFrame.weights,
            byteLength: data.binaryFrame.byteLength,
          };
          learnerRef.current.hydrateFromBinaryFrame(frame);
        }
        if (Array.isArray(data.snapshots) && data.snapshots.length > 0 && active) {
          const merged = saveLocalSnapshotList(mergeSnapshots(data.snapshots, localSaved));
          setSavedSnapshots(merged);
        }
      } catch {
        // Fresh calibration starts cleanly if no prior state exists
      }
    };
    void restoreState();
    return () => {
      active = false;
    };
  }, []);

  // 2. Market History (1m + daily) & Open-Meteo Solar Energy Series + 50-Guess Warm-Up
  useEffect(() => {
    let active = true;
    const epoch = countryEpochRef.current;

    const loadHistoryAndWarmup = async () => {
      const applyCachedOfflineHistory = (): boolean => {
        try {
          const raw = typeof window !== 'undefined' ? window.localStorage.getItem(OFFLINE_CACHE_KEY) : null;
          if (!raw) return false;
          const parsed = JSON.parse(raw) as {
            summary?: HorizonSummary;
            recentDaily?: DailyMarketPoint[];
            secondaryDaily?: SecondaryDailyPoint[];
            intraday1m?: IntradayBar[];
            solarDaily?: SolarRadiationPoint[];
            activeSources?: string[];
            rvolAssets?: RvolScanAsset[];
            subSubSwarmRelations?: TickerRelationEdge[];
          };
          if (!Array.isArray(parsed.intraday1m) || parsed.intraday1m.length < 30) return false;
          latestRecentDailyRef.current = parsed.recentDaily ?? [];
          latestSecondaryDailyRef.current = parsed.secondaryDaily ?? [];
          latestIntraday1mRef.current = parsed.intraday1m;
          latestSolarDailyRef.current = parsed.solarDaily ?? [];
          latestGraphSourcesRef.current = parsed.activeSources ?? ['Offline Cached Real Feed'];
          if (parsed.summary) {
            latestHorizonRef.current = parsed.summary;
            horizonNormRef.current = parsed.summary.macroBaselineNorm;
            horizonSlopeRef.current = parsed.summary.primarySlopePct;
            horizonTierBitRef.current = parsed.summary.primaryTierBitIndex;
            primaryHorizonTierRef.current = parsed.summary.primaryTier;
          }
          if (Array.isArray(parsed.rvolAssets)) {
            rvolAssetsRef.current = parsed.rvolAssets;
            setRvolAssets(parsed.rvolAssets);
          }
          if (Array.isArray(parsed.subSubSwarmRelations)) {
            subSubSwarmRelationsRef.current = parsed.subSubSwarmRelations;
            setSubSubSwarmRelations(parsed.subSubSwarmRelations);
          }
          return true;
        } catch {
          return false;
        }
      };

      try {
        if (isOfflineModeRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          if (applyCachedOfflineHistory() && active) {
            setIsOfflineMode(true);
            await runAnimatedWarmup(
              latestIntraday1mRef.current,
              latestSolarDailyRef.current,
              newsScoreRef.current,
              countryProfile.name,
              epoch
            );
            return;
          }
        }

        const res = await fetch(
          `/api/history?symbol=${encodeURIComponent(selectedSymbol)}&country=${encodeURIComponent(
            countryProfile.name
          )}`,
          { cache: 'no-store' }
        );
        if (!res.ok || !active || epoch !== countryEpochRef.current) return;
        const data = (await res.json()) as {
          summary?: HorizonSummary;
          recentDaily?: DailyMarketPoint[];
          secondaryDaily?: SecondaryDailyPoint[];
          intraday1m?: IntradayBar[];
          solarDaily?: SolarRadiationPoint[];
          activeSources?: string[];
        };
        if (Array.isArray(data.recentDaily) && active) {
          latestRecentDailyRef.current = data.recentDaily;
        }
        if (Array.isArray(data.secondaryDaily) && active) {
          latestSecondaryDailyRef.current = data.secondaryDaily;
        }
        if (Array.isArray(data.intraday1m) && active) {
          latestIntraday1mRef.current = data.intraday1m;
        }
        if (Array.isArray(data.solarDaily) && active) {
          latestSolarDailyRef.current = data.solarDaily;
        }
        if (Array.isArray(data.activeSources) && active) {
          latestGraphSourcesRef.current = data.activeSources;
        }
        if (data.summary && active) {
          latestHorizonRef.current = data.summary;
          horizonNormRef.current = data.summary.macroBaselineNorm;
          horizonSlopeRef.current = data.summary.primarySlopePct;
          horizonTierBitRef.current = data.summary.primaryTierBitIndex;
          primaryHorizonTierRef.current = data.summary.primaryTier;
          const snap = engineRef.current?.getSnapshot();
          if (snap) {
            runCalibrationStep(snap, Date.now());
          }
        }

        if (typeof window !== 'undefined' && latestIntraday1mRef.current.length >= 30) {
          try {
            window.localStorage.setItem(
              OFFLINE_CACHE_KEY,
              JSON.stringify({
                summary: latestHorizonRef.current,
                recentDaily: latestRecentDailyRef.current,
                secondaryDaily: latestSecondaryDailyRef.current,
                intraday1m: latestIntraday1mRef.current,
                solarDaily: latestSolarDailyRef.current,
                activeSources: latestGraphSourcesRef.current,
                rvolAssets: rvolAssetsRef.current,
                subSubSwarmRelations: subSubSwarmRelationsRef.current,
              })
            );
          } catch {
            // Ignore localStorage quota errors
          }
        }

        if (active && latestIntraday1mRef.current.length >= 30) {
          await runAnimatedWarmup(
            latestIntraday1mRef.current,
            latestSolarDailyRef.current,
            newsScoreRef.current,
            countryProfile.name,
            epoch
          );
        } else if (active) {
          pretrainCompleteRef.current = false;
          setPretrainComplete(false);
          setPretrainError(
            `Unable to pretrain: real intraday feed returned ${latestIntraday1mRef.current.length} bars (need >= 30).`
          );
          setWarmupProgress((prev) => ({ ...prev, active: false }));
          evaluateBestEdition(Date.now(), countryProfile.name);
        }
      } catch {
        if (active && applyCachedOfflineHistory()) {
          setIsOfflineMode(true);
          await runAnimatedWarmup(
            latestIntraday1mRef.current,
            latestSolarDailyRef.current,
            newsScoreRef.current,
            countryProfile.name,
            epoch
          );
          return;
        }
        if (active) {
          pretrainCompleteRef.current = false;
          setPretrainComplete(false);
          setPretrainError('Network error while loading real market history for pretraining.');
          setWarmupProgress((prev) => ({ ...prev, active: false }));
        }
      }
    };

    const loadInitialRvol = async () => {
      try {
        const res = await fetch('/api/rvol-scan', { cache: 'no-store' });
        if (!res.ok || !active || epoch !== countryEpochRef.current) return;
        const data = (await res.json()) as {
          assets?: RvolScanAsset[];
          subSubSwarmRelations?: TickerRelationEdge[];
        };
        if (Array.isArray(data.assets) && active) {
          rvolAssetsRef.current = data.assets;
          setRvolAssets(data.assets);
        }
        if (Array.isArray(data.subSubSwarmRelations) && active) {
          subSubSwarmRelationsRef.current = data.subSubSwarmRelations;
          setSubSubSwarmRelations(data.subSubSwarmRelations);
        }
      } catch {
        // Non-blocking background RVOL scan
      }
    };

    void loadHistoryAndWarmup();
    void loadInitialRvol();
    const timer = setInterval(() => {
      void loadHistoryAndWarmup();
    }, 5 * 60 * 1000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [countryProfile.name, selectedSymbol, pretrainRetryNonce, runCalibrationStep, runAnimatedWarmup, evaluateBestEdition]);

  // 3. Real World & Clean-Energy News Polling + AI Article Expansion
  useEffect(() => {
    let active = true;
    const epoch = countryEpochRef.current;
    countryNameRef.current = countryProfile.name;

    const loadGeopolitics = async () => {
      try {
        const res = await fetch(
          `/api/geopolitics?country=${encodeURIComponent(countryProfile.name)}`,
          { cache: 'no-store' }
        );
        if (!active || epoch !== countryEpochRef.current) return;
        if (!res.ok) {
          setIsLoadingFeed(false);
          return;
        }
        const data = (await res.json()) as {
          assessment: GeopoliticalAssessment;
        };
        if (!active || epoch !== countryEpochRef.current) return;

        const raw: RawGeoArticle[] = data.assessment.events.map((ev) => ({
          id: ev.id,
          title: ev.title,
          url: ev.url,
          source: ev.source,
          publishedAtMs: ev.publishedAtMs,
          origin: ev.origin,
        }));
        newsScoreRef.current = data.assessment.newsScore;
        latestArticlesRef.current = raw;
        latestAssessmentRef.current = data.assessment;
        setIsLoadingFeed(false);
        evaluateBestEdition(Date.now(), countryProfile.name);
        void requestAiArticles(countryProfile.name, data.assessment, epoch);
      } catch {
        if (active && epoch === countryEpochRef.current) {
          setIsLoadingFeed(false);
        }
      }
    };

    void loadGeopolitics();
    const timer = setInterval(() => {
      void loadGeopolitics();
    }, 60000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [countryProfile.name, evaluateBestEdition, requestAiArticles]);

  // 4. 5-Second Continuous AI Article Synthesis & Best-Article Re-Ranking Loop
  useEffect(() => {
    const rankTimer = setInterval(() => {
      if (!pretrainCompleteRef.current) return;
      if (latestArticlesRef.current.length > 0) {
        evaluateBestEdition(Date.now());
      }
      if (latestAssessmentRef.current && !isComposingInFlightRef.current) {
        void requestAiArticles(
          countryNameRef.current,
          latestAssessmentRef.current,
          countryEpochRef.current,
          true
        );
      }
    }, RANK_EVALUATION_INTERVAL_MS);

    return () => clearInterval(rankTimer);
  }, [evaluateBestEdition, requestAiArticles]);

  // 5. Keyless Public Exchange WebSocket (@aggTrade + @depth10@100ms) running quietly in background
  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (cancelled) return;
      const lower = DEFAULT_SYMBOL.toLowerCase();
      const wsUrl = `wss://stream.binance.com:9443/stream?streams=${lower}@aggTrade/${lower}@depth10@100ms`;

      try {
        ws = new WebSocket(wsUrl);
      } catch {
        reconnectTimer = setTimeout(connect, 3000);
        return;
      }

      ws.onmessage = (event) => {
        if (cancelled || !engineRef.current) return;
        try {
          const payload = JSON.parse(event.data) as {
            stream: string;
            data: Record<string, unknown>;
          };
          const stream = payload.stream;
          const data = payload.data;

          if (stream.endsWith('@aggTrade')) {
            const exchangeTimeMs = Number(data.E ?? Date.now());
            const qty = parseFloat(String(data.q));
            const price = parseFloat(String(data.p));
            const isBuyerMaker = Boolean(data.m);

            if (Number.isFinite(qty) && Number.isFinite(price)) {
              const snap = engineRef.current.updateTick({
                symbol: DEFAULT_SYMBOL,
                qty,
                price,
                isBuyerMaker,
                exchangeTimeMs,
              });
              runCalibrationStep(snap, exchangeTimeMs);
            }
          } else if (stream.includes('@depth10')) {
            const bids = (data.bids as Array<[string, string]>) ?? [];
            const asks = (data.asks as Array<[string, string]>) ?? [];
            const bidVol = bids.reduce((acc, row) => acc + parseFloat(row[1]), 0);
            const askVol = asks.reduce((acc, row) => acc + parseFloat(row[1]), 0);
            engineRef.current.updateDepth({
              bidVolumeTop10: bidVol,
              askVolumeTop10: askVol,
            });
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (!cancelled) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };

      ws.onerror = () => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        } else if (ws.readyState === WebSocket.CONNECTING) {
          const pendingSocket = ws;
          pendingSocket.onmessage = null;
          pendingSocket.onerror = null;
          pendingSocket.onclose = null;
          pendingSocket.onopen = () => pendingSocket.close();
        }
      }
    };
  }, [runCalibrationStep]);

  const editionDateStr = useMemo(() => {
    if (edition.evaluatedAtMs === null) {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date('2026-01-01T00:00:00Z'));
    }
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(edition.evaluatedAtMs));
  }, [edition.evaluatedAtMs]);

  return (
    <NextMovesGazette
      articles={pretrainComplete ? edition.articles : []}
      openArticleId={openArticleId}
      onOpenArticle={setOpenArticleId}
      onVoteArticle={handleVoteArticle}
      editionDateStr={editionDateStr}
      countryName={countryProfile.name}
      onChangeCountry={handleChangeCountry}
      symbol={selectedSymbol}
      onChangeSymbol={handleChangeSymbol}
      rvolAssets={rvolAssets}
      subSubSwarmRelations={subSubSwarmRelations}
      isScanningRvol={isScanningRvol}
      rvolScanError={rvolScanError}
      onSearchRvol={handleSearchRvol}
      recentDaily={edition.recentDaily}
      secondaryDaily={edition.secondaryDaily}
      solarDaily={edition.solarDaily}
      graphSources={edition.graphSources}
      horizon={edition.horizon}
      telemetry={edition.telemetry}
      reinforcement={edition.reinforcement}
      warmupSummary={edition.warmupSummary}
      warmupProgress={warmupProgress}
      pretrainComplete={pretrainComplete}
      pretrainError={pretrainError}
      onRetryPretrain={handleRetryPretrain}
      isOfflineMode={isOfflineMode}
      onToggleOfflineMode={handleToggleOfflineMode}
      savedSnapshots={savedSnapshots}
      onSaveSnapshotNow={() => {
        void commitMlSnapshot();
      }}
      onRestoreSnapshot={handleRestoreSnapshot}
      onImportSnapshot={handleImportSnapshot}
      isLoadingFeed={isLoadingFeed}
      isComposingAi={isComposingAi}
      aiComposeError={aiComposeError}
      onRetryAiCompose={handleRetryAiCompose}
    />
  );
}
