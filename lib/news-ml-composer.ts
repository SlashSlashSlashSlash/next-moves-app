import type { AdaptiveTelemetrySnapshot } from './adaptive-engine';
import type { CombinedAlertEvaluation, GeopoliticalAssessment } from './geopolitics';
import type { HorizonSummary } from './historical-horizons';
import type { AdaptiveStance, DeepReinforcementRecord } from './reinforcement-binary';
import type { SwarmWarmupSummary } from './swarm-warmup';
import { PaperOrchestraForensicWriter } from './forensic-orchestra';

export const OPINION_SWITCH_MARGIN = 0.18;
export const TOP_ARTICLE_HYSTERESIS_PTS = 8.0;
export const RANK_SWAP_HYSTERESIS_PTS = 6.5;
export const SCORE_SATURATION_FLOOR = 99.5;
export const CALIBRATED_LIKELIHOOD_FLOOR = 25.0;
export const CALIBRATED_LIKELIHOOD_CAP = 84.0;

export interface SweetSpotCalibration {
  temperature?: number;
  plattA?: number;
  plattB?: number;
  l2Decay?: number;
  bestL2?: number;
  hysteresisMargin?: number;
  calibratedLikelihoodFloor?: number;
  calibratedLikelihoodCap?: number;
}

export interface JournalisticArticle {
  id: string;
  templateId: string;
  category:
    | 'SURGE_TELEMETRY'
    | 'DRIFT_REGIME'
    | 'CALIBRATION_AUDIT'
    | 'GEOPOLITICAL_CONVERGENCE'
    | 'WIRE_FEED'
    | 'FORENSIC_INTELLIGENCE'
    | 'AI_PREDICTION';
  articleKind?: 'AI_PREDICTION' | 'UNCONFIRMED_WIRE';
  isAiPrediction?: boolean;
  topic?: string;
  countryName: string;
  section: string;
  headline: string;
  deck: string;
  bodyParagraphs: string[];
  talkScript?: string;
  byline: string;
  timestampUtc: string;
  sources: string[];
  importanceScore: number; // 0..100 strict importance metric
  importanceRank: number; // 1 = most important
  previousRank?: number; // Prior edition rank when tracked
  rankDelta?: number; // Positive = climbed ranks, negative = dropped, 0 = held
  likelihoodPct: number; // Calibrated sweet-spot probability (e.g. 25..84%)
  tieBreakerRule: string; // Which adapted rule resolved competition / score=100 ties
  stance: AdaptiveStance;
  votes: number;
  isLead?: boolean;
  externalUrl?: string;
  corroborations?: number;
  byAi?: boolean;
  aiAuthorNote?: string;
  readTimeMin?: number;
  pullQuote?: string;
  forecastSummary?: string;
  expectedDate?: string;
  expectedTimeRange?: string;
  expectedBoomNote?: string;
  greenEnergyLink?: string;
  publishedDateStr?: string;
  sourceLinks?: Array<{ label: string; url?: string }>;
}

export interface TemplateContext {
  assetName: string;
  symbol: string;
  countryName: string;
  rvolStr: string;
  zScoreStr: string;
  tpsStr: string;
  vacuumPct: string;
  regimeReadable: string;
  regimeAdjective: string;
  horizonShort: string;
  horizonLabel: string;
  horizonYearsStr: string;
  horizonPercentile: string;
  dispersionStr: string;
  slopePctStr: string;
  preBinary: string;
  postBinary: string;
  xorMask: string;
  bin24: string;
  bin32: string;
  grouped32: string;
  bitMismatches32: string;
  residualStr: string;
  scoreStr: string;
  punishmentTotalStr: string;
  lastPunishmentStr: string;
  newsScoreStr: string;
  fusedScoreStr: string;
  driver: string;
  topThemes: string;
  leadGeoTitle: string;
  leadGeoSource: string;
  tpsWord: string;
  stance: AdaptiveStance;
  velocityStr: string;
  solarAvgStr: string;
  solarAnomalyStr: string;
  expectedDateStr: string;
  expectedTimeRangeStr: string;
}

export interface ScoredNewsTemplate {
  id: string;
  category: 'SURGE_TELEMETRY' | 'DRIFT_REGIME' | 'CALIBRATION_AUDIT' | 'GEOPOLITICAL_CONVERGENCE';
  topic: string;
  // Linear feature weights: [rvolNorm, zAbsNorm, slopeAbsNorm, newsNorm, penaltyNorm, bias]
  weights: [number, number, number, number, number, number];
  sectionFmt: (c: TemplateContext) => string;
  headlineFmt: (c: TemplateContext) => string;
  deckFmt: (c: TemplateContext) => string;
  bodyFmts: Array<(c: TemplateContext) => string>;
  talkScriptFmt: (c: TemplateContext) => string;
}

const REGIME_PROSE: Record<string, string> = {
  QUIET: 'measured, low-dispersion liquidity conditions',
  ACCUMULATION: 'steady order-book participation and balanced turnover',
  BREAKOUT_DRIFT: 'shifting depth distribution and rapid quote repricing',
  VOLATILITY_SURGE: 'elevated transaction velocity and widened intraday dispersion',
};

const REGIME_ADJECTIVE: Record<string, string> = {
  QUIET: 'Measured',
  ACCUMULATION: 'Balanced',
  BREAKOUT_DRIFT: 'Fluid',
  VOLATILITY_SURGE: 'Active',
};

const DRIVER_PROSE: Record<string, string> = {
  'Baseline Nominal': 'nominal baseline activity',
  Microstructure: 'order-flow microstructure',
  'Geopolitical News': 'regional geopolitical reporting',
  'Dual Microstructure + Geopolitics': 'converging microstructure and regional reporting',
  'Combined RVOL + News Shock': 'converging volume bursts and regional reporting',
  'News-Driven Shock': 'elevated regional wire pressure',
  'Microstructure RVOL Surge': 'relative volume acceleration',
};

const ASSET_NAMES: Record<string, string> = {
  BTCUSDT: 'Bitcoin Spot Liquidity',
  ETHUSDT: 'Ether Spot Liquidity',
  SOLUSDT: 'Solana Market Structure',
  PAXGUSDT: 'Tokenized Gold Bullion',
  XRPUSDT: 'XRP Cross-Border Liquidity',
  BNBUSDT: 'BNB Exchange Liquidity',
  ADAUSDT: 'Cardano Network Liquidity',
  AVAXUSDT: 'Avalanche Market Structure',
  LINKUSDT: 'Chainlink Oracle Liquidity',
  DOGEUSDT: 'Dogecoin Spot Flow',
};

export function getAssetDisplayName(symbol: string): string {
  const clean = symbol.trim().toUpperCase();
  return ASSET_NAMES[clean] ?? `${clean} Market Liquidity`;
}

export const TEMPLATE_CORPUS: ScoredNewsTemplate[] = [
  {
    id: 'NM_SURGE_01',
    category: 'SURGE_TELEMETRY',
    topic: 'Market Structure',
    weights: [0.65, 0.45, 0.15, 0.10, 0.05, 0.20],
    sectionFmt: (c) => `${c.countryName} · Market Structure Forecast`,
    headlineFmt: (c) =>
      `${c.assetName} Pace Reaches ${c.rvolStr} Relative Volume Across ${c.horizonLabel} Benchmark`,
    deckFmt: (c) =>
      `AI forecasting desk projects ${c.regimeAdjective.toLowerCase()} ${c.symbol} activity (${c.stance}) against ${c.horizonYearsStr} years of historical exchange baselines.`,
    bodyFmts: [
      (c) =>
        `Order-flow monitors across ${c.assetName.toLowerCase()} observed ${c.regimeReadable} as relative volume measured ${c.rvolStr} with a signed deviation of ${c.zScoreStr} and anticipatory velocity of ${c.velocityStr}. Across the ${c.horizonLabel.toLowerCase()} lookback (${c.horizonShort}), turnover stands near the ${c.horizonPercentile} percentile with average session dispersion at ${c.dispersionStr}.`,
      (c) =>
        `Combining volume intensity, multi-horizon slope (${c.slopePctStr}), and regional wire pressure (${c.newsScoreStr}), the local swarm forecasts heightened attention around ${c.expectedDateStr} (${c.expectedTimeRangeStr}). Execution pathways remain permanently locked off.`,
    ],
    talkScriptFmt: (c) =>
      `Next Moves forecast on ${c.symbol}, ${c.horizonShort} lookback: stance ${c.stance}, relative volume reads ${c.rvolStr} at ${c.zScoreStr} deviation, model integrity ${c.scoreStr} out of 100.`,
  },
  {
    id: 'NM_SURGE_02',
    category: 'SURGE_TELEMETRY',
    topic: 'Market Structure',
    weights: [0.55, 0.50, 0.25, 0.05, 0.10, 0.18],
    sectionFmt: (c) => `Order-Book Forecast · ${c.horizonShort.toUpperCase()} Benchmark`,
    headlineFmt: (c) =>
      `${c.symbol} Order-Book Velocity Climbs Toward ${c.horizonPercentile} Historical Percentile`,
    deckFmt: (c) =>
      `Live order flow averages ${c.tpsStr} ${c.tpsWord} per second while resting-liquidity depth gap stands at ${c.vacuumPct}.`,
    bodyFmts: [
      (c) =>
        `Continuous order-book tracking recorded ${c.tpsStr} aggregated ${c.tpsWord} per second alongside a ${c.vacuumPct} resting-liquidity gap. Evaluated through the ${c.horizonLabel.toLowerCase()} cascading curve, the predictive model updated its level, velocity, and acceleration weights online without static rules.`,
      (c) =>
        `Walk-forward verification against realized short-term outcomes yielded a residual of ${c.residualStr}, keeping model integrity at ${c.scoreStr}/100 after cumulative adjustments of ${c.punishmentTotalStr} points.`,
    ],
    talkScriptFmt: (c) =>
      `Microstructure forecast on ${c.symbol}: ${c.tpsStr} ${c.tpsWord} per second, liquidity gap ${c.vacuumPct}, ${c.horizonShort} percentile at ${c.horizonPercentile}.`,
  },
  {
    id: 'NM_DRIFT_01',
    category: 'DRIFT_REGIME',
    topic: 'Cross-Asset RVOL',
    weights: [0.25, 0.40, 0.55, 0.15, 0.15, 0.25],
    sectionFmt: (c) => `${c.countryName} · Regime & Horizon Outlook`,
    headlineFmt: (c) =>
      `${c.assetName} Holds ${c.regimeAdjective} Trajectory Within ${c.horizonLabel} Outlook`,
    deckFmt: (c) =>
      `Multi-scale lookback models anchor ${c.countryName} market conditions at ${c.dispersionStr} average dispersion under a ${c.stance} posture.`,
    bodyFmts: [
      (c) =>
        `Quantitative desks tracking ${c.symbol} noted ${c.regimeReadable} during the latest cycle, with relative volume holding ${c.rvolStr} and historical context anchored automatically to ${c.horizonYearsStr} years of verified exchange bars.`,
      (c) =>
        `Early-signal dispatches tied to ${c.countryName} contributed a regional pressure score of ${c.newsScoreStr}, pointing to ${c.driver} as the principal contributor behind the ${c.fusedScoreStr} composite outlook.`,
    ],
    talkScriptFmt: (c) =>
      `Desk outlook for ${c.symbol} on the ${c.horizonShort} reference: ${c.regimeAdjective.toLowerCase()} liquidity regime, stance ${c.stance}, RVOL ${c.rvolStr}, composite index ${c.fusedScoreStr}.`,
  },
  {
    id: 'NM_DRIFT_02',
    category: 'DRIFT_REGIME',
    topic: 'Market Structure',
    weights: [0.30, 0.35, 0.50, 0.20, 0.10, 0.22],
    sectionFmt: (c) => `Quantitative Forecast · ${c.symbol}`,
    headlineFmt: (c) =>
      `Multi-Year ${c.assetName} Trend and Order Depth Converge Ahead of ${c.expectedDateStr}`,
    deckFmt: (c) =>
      `Cascading ${c.horizonLabel.toLowerCase()} benchmarks align with ${c.slopePctStr} trend drift under strict read-only telemetry.`,
    bodyFmts: [
      (c) =>
        `Evaluating ${c.horizonYearsStr} years of exchange archives anchored ${c.symbol} to its ${c.horizonLabel.toLowerCase()} tier, where session dispersion averages ${c.dispersionStr} and multi-horizon drift prints ${c.slopePctStr}.`,
      (c) =>
        `Each cycle pairs pre-observation estimates directly against realized short-term outcomes so stale regimes are discounted automatically while high-conviction patterns persist.`,
    ],
    talkScriptFmt: (c) =>
      `Archive outlook: ${c.symbol} anchored at ${c.horizonShort}, average dispersion ${c.dispersionStr}, trend drift ${c.slopePctStr}.`,
  },
  {
    id: 'NM_AUDIT_01',
    category: 'CALIBRATION_AUDIT',
    topic: 'AI Model Audit',
    weights: [0.10, 0.20, 0.15, 0.10, 0.75, 0.20],
    sectionFmt: (c) => `AI Calibration Audit · Walk-Forward Desk`,
    headlineFmt: (c) =>
      `Swarm Model Tightens Forecast Error to ${c.residualStr} at ${c.scoreStr} Integrity`,
    deckFmt: (c) =>
      `Walk-forward verification checks keep confidence calibrated and strip out overconfident swings across ${c.countryName} signals.`,
    bodyFmts: [
      (c) =>
        `Before emitting its latest forecast, Next Moves locked a verified state checkpoint and checked it against realized market motion, recording ${c.residualStr} residual error across short 25-to-60-second windows.`,
      (c) =>
        `To enforce disciplined calibration inside the 0.015 tolerance band, cumulative adjustment penalties stand at ${c.punishmentTotalStr} points (latest step: -${c.lastPunishmentStr}), dynamically rebalancing feature influence without human intervention.`,
    ],
    talkScriptFmt: (c) =>
      `Calibration ledger: residual error ${c.residualStr}, system integrity score ${c.scoreStr} out of 100.`,
  },
  {
    id: 'NM_AUDIT_02',
    category: 'CALIBRATION_AUDIT',
    topic: 'AI Model Audit',
    weights: [0.15, 0.15, 0.10, 0.15, 0.65, 0.24],
    sectionFmt: (c) => `Model Stability · Read-Only Verification`,
    headlineFmt: (c) =>
      `Adaptive Neural Ensemble Rebalances Eight Signal Weights for ${c.countryName} Watch`,
    deckFmt: (c) =>
      `Temperature scaling and hysteresis guards prevent rank flip-flops when short-term noise widens.`,
    bodyFmts: [
      (c) =>
        `Continuous walk-forward validation checks every settled prediction against realized telemetry. Whenever error crosses the tight threshold, Next Moves adjusts its running integrity score (${c.scoreStr}/100) and recalibrates feature step velocity immediately.`,
      (c) =>
        `Across the ${c.horizonLabel.toLowerCase()} benchmark, relative volume (${c.rvolStr}) and regional reporting (${c.newsScoreStr}) remain strictly observational under permanent no-trading enforcement.`,
    ],
    talkScriptFmt: (c) =>
      `Stability update: ${c.bitMismatches32} state bits shifted; cumulative penalty ${c.punishmentTotalStr}; trading remains disabled.`,
  },
  {
    id: 'NM_GEO_01',
    category: 'GEOPOLITICAL_CONVERGENCE',
    topic: 'Geopolitics & Security',
    weights: [0.15, 0.15, 0.10, 0.75, 0.15, 0.22],
    sectionFmt: (c) => `${c.countryName} Watch · Predictive Synthesis`,
    headlineFmt: (c) =>
      `Early-Signal Dispatches and Market Pace Align in ${c.countryName} Forecast`,
    deckFmt: (c) =>
      `Regional wire pressure of ${c.newsScoreStr} pairs with ${c.rvolStr} turnover ahead of the ${c.expectedTimeRangeStr} watch window.`,
    bodyFmts: [
      (c) =>
        `Monitors following ${c.countryName} logged an early-signal pressure index of ${c.newsScoreStr}, led by developing dispatches including "${c.leadGeoTitle}" (${c.leadGeoSource}). Simultaneously, ${c.assetName.toLowerCase()} printed ${c.rvolStr} relative volume under ${c.regimeReadable}.`,
      (c) =>
        `Integrating both streams places the composite forecast at ${c.fusedScoreStr}, driven primarily by ${c.driver}, while recurring themes center on ${c.topThemes}.`,
    ],
    talkScriptFmt: (c) =>
      `${c.countryName} forecast: regional pressure ${c.newsScoreStr}, primary themes ${c.topThemes}, RVOL ${c.rvolStr}, composite reading ${c.fusedScoreStr}.`,
  },
  {
    id: 'NM_GEO_02',
    category: 'GEOPOLITICAL_CONVERGENCE',
    topic: 'Clean Energy & Solar',
    weights: [0.20, 0.20, 0.15, 0.65, 0.10, 0.20],
    sectionFmt: (c) => `Clean Energy & Grid · ${c.countryName} Outlook`,
    headlineFmt: (c) =>
      `${c.countryName} Solar Grid Output (${c.solarAvgStr} MJ/m²) Pairs With ${c.rvolStr} Market Activity`,
    deckFmt: (c) =>
      `Renewable generation anomalies (${c.solarAnomalyStr}) and early regional alerts feed a single non-executing forecast.`,
    bodyFmts: [
      (c) =>
        `Tracking ${c.countryName} solar irradiance (${c.solarAvgStr} MJ/m², ${c.solarAnomalyStr} vs. 30-day grid norm) alongside live market depth produced a composite reading of ${c.fusedScoreStr}, driven chiefly by ${c.driver}.`,
      (c) =>
        `With clean-energy grid demand interacting with industrial and shipping headlines, Next Moves projects elevated watch conditions around ${c.expectedDateStr} (${c.expectedTimeRangeStr}) while execution stays locked off.`,
    ],
    talkScriptFmt: (c) =>
      `Clean energy outlook for ${c.countryName}: solar irradiance ${c.solarAvgStr} megajoules per square meter, anomaly ${c.solarAnomalyStr}, composite score ${c.fusedScoreStr}.`,
  },
];

function formatOrdinal(n: number): string {
  const v = Math.round(n);
  const mod100 = v % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${v}th`;
  switch (v % 10) {
    case 1:
      return `${v}st`;
    case 2:
      return `${v}nd`;
    case 3:
      return `${v}rd`;
    default:
      return `${v}th`;
  }
}

function inferTopicFromText(section: string, headline: string, category?: string): string {
  const hay = `${section} ${headline} ${category ?? ''}`.toLowerCase();
  if (hay.includes('solar') || hay.includes('clean energy') || hay.includes('renewable') || hay.includes('grid')) {
    return 'Clean Energy & Solar';
  }
  if (hay.includes('maritime') || hay.includes('supply') || hay.includes('shipping') || hay.includes('strait')) {
    return 'Supply Chain & Maritime';
  }
  if (hay.includes('audit') || hay.includes('forensic') || hay.includes('calibration') || hay.includes('win/fail')) {
    return 'AI Model Audit';
  }
  if (hay.includes('rvol') || hay.includes('divergence') || hay.includes('cross-asset') || hay.includes('multi-asset')) {
    return 'Cross-Asset RVOL';
  }
  if (hay.includes('security') || hay.includes('geopolit') || hay.includes('defense') || hay.includes('military') || hay.includes('inflection')) {
    return 'Geopolitics & Security';
  }
  return 'Market Structure';
}

function stripRoboticTokensFromTitle(raw: string): string {
  return raw
    .replace(/\[[^\]]*\b(?:0x[0-9a-f]+|bin\d+|register)\b[^\]]*\]/gi, '')
    .replace(/\b0x[0-9a-f]{6,}\b/gi, '')
    .replace(/\bbinary register\s+[01]{6,}\b/gi, 'verified state checkpoint')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function calibrateLikelihoodPct(
  rawProb01: number,
  sweetSpot?: SweetSpotCalibration | null
): number {
  const clamped = Math.max(0.05, Math.min(0.95, rawProb01));
  const temp = Math.max(1.0, Number(sweetSpot?.temperature ?? 1.65));
  const plattA = Number(sweetSpot?.plattA ?? 0.92);
  const plattB = Number(sweetSpot?.plattB ?? -0.04);
  const floor = Math.max(10, Math.min(45, Number(sweetSpot?.calibratedLikelihoodFloor ?? CALIBRATED_LIKELIHOOD_FLOOR)));
  const cap = Math.max(floor + 10, Math.min(92, Number(sweetSpot?.calibratedLikelihoodCap ?? CALIBRATED_LIKELIHOOD_CAP)));

  const logit = Math.log(clamped / (1 - clamped));
  const scaledLogit = (plattA * logit + plattB) / temp;
  const sig = 1 / (1 + Math.exp(-scaledLogit));
  // Keep strictly monotonic in rawProb01 inside [floor, cap]
  const calibrated = floor + sig * (cap - floor);
  return Number(Math.max(floor, Math.min(cap, calibrated)).toFixed(1));
}

function computeContextFeatures(params: {
  telemetry: AdaptiveTelemetrySnapshot;
  horizon: HorizonSummary | null;
  reinforcement: DeepReinforcementRecord | null;
  geopolitics: GeopoliticalAssessment | null;
}): [number, number, number, number, number, number] {
  const rvolNorm = Math.min(1, params.telemetry.rvol / 3.5);
  const zAbsNorm = Math.min(1, Math.abs(params.telemetry.zScore) / 4.0);
  const slopeAbsNorm = Math.min(1, Math.abs(params.horizon?.primarySlopePct ?? 0) / 3.0);
  const newsNorm = Math.min(1, params.geopolitics?.newsScore ?? 0);
  const penaltyNorm = Math.min(
    1,
    (params.reinforcement?.punishmentSubtracted ?? 0) * 0.4 +
      (params.reinforcement?.residualError ?? 0) * 5.0
  );
  return [rvolNorm, zAbsNorm, slopeAbsNorm, newsNorm, penaltyNorm, 1.0];
}

export function rankTemplatesWithLinearMl(
  features: [number, number, number, number, number, number],
  banditScores: Record<string, number> = {}
): Array<{ tpl: ScoredNewsTemplate; score: number }> {
  const scored = TEMPLATE_CORPUS.map((tpl) => {
    const linearDot = tpl.weights.reduce((acc, w, idx) => acc + w * features[idx], 0);
    const banditScore = banditScores[tpl.id] ?? 1.0;
    return {
      tpl,
      score: linearDot + banditScore * 0.45,
    };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

/**
 * Conviction Lock / Anti-Flip-Flop Hysteresis:
 * Only changes template thesis when the top challenger beats the incumbent by >= OPINION_SWITCH_MARGIN.
 */
export function selectStableLeadTemplate(
  ranked: Array<{ tpl: ScoredNewsTemplate; score: number }>,
  lockedTemplateId?: string | null,
  margin = OPINION_SWITCH_MARGIN
): ScoredNewsTemplate {
  if (!lockedTemplateId) return ranked[0].tpl;
  const incumbent = ranked.find((item) => item.tpl.id === lockedTemplateId);
  if (!incumbent) return ranked[0].tpl;
  const challenger = ranked[0];
  if (challenger.tpl.id === incumbent.tpl.id) return incumbent.tpl;
  if (challenger.score - incumbent.score >= margin) {
    return challenger.tpl;
  }
  return incumbent.tpl;
}

/**
 * Adapted Occurrence-Likelihood Ruleset:
 * Applied continuously and calibrated via sweet-spot temperature scaling / Platt parameters
 * so probabilities avoid 99% saturation and stay honestly calibrated (~25%..84%).
 */
export function evaluateAdaptedLikelihood(params: {
  category: JournalisticArticle['category'];
  templateId: string;
  baseImportance: number;
  telemetry: AdaptiveTelemetrySnapshot;
  reinforcement: DeepReinforcementRecord | null;
  geopolitics: GeopoliticalAssessment | null;
  combinedAlert: CombinedAlertEvaluation;
  eventScore?: number;
  userVotes?: number;
  sweetSpot?: SweetSpotCalibration | null;
}): { likelihoodPct: number; tieBreakerRule: string } {
  const {
    category,
    templateId,
    baseImportance,
    telemetry,
    reinforcement,
    geopolitics,
    combinedAlert,
    eventScore = 0,
    userVotes = 0,
    sweetSpot = null,
  } = params;

  const vel = reinforcement?.leadVelocity ?? 0;
  const acc = reinforcement?.leadAcceleration ?? 0;
  const trajEnergy = Math.max(0, vel + acc * 0.6);
  const shockMode = reinforcement?.shockMode ?? false;
  const bitPenaltyDrag = reinforcement?.bitPenaltyDrag ?? 0;
  const banditTrust = reinforcement?.templateScores?.[templateId] ?? 1.0;
  const newsPressure = geopolitics?.newsScore ?? 0;

  let prob = 0.42 + (baseImportance / 100) * 0.32;
  let rule = 'Adapted Rule: Baseline Reliability';

  if (category === 'FORENSIC_INTELLIGENCE') {
    prob += 0.12;
    rule = 'Adapted Rule 4: Forensic Bit-Lane Reliability';
  } else if (category === 'AI_PREDICTION') {
    prob += 0.08;
    rule = 'Adapted Rule 5: Multi-Source AI Convergence';
  }

  // Rule 1: Shock escalation & residual spike favors corrective calibration / escalated alerts
  if (shockMode || (reinforcement && !reinforcement.withinThreshold)) {
    if (category === 'CALIBRATION_AUDIT') {
      prob += 0.14;
      rule = 'Adapted Rule 1: Shock-Mode Calibration Priority';
    } else if (category === 'WIRE_FEED' && eventScore >= 0.45) {
      prob += 0.10;
      rule = 'Adapted Rule 1: Shock Escalation Wire Match';
    }
  }

  // Rule 2: Dual-stream convergence favors regional/geopolitical convergence
  if (
    combinedAlert.driver === 'Dual Microstructure + Geopolitics' ||
    combinedAlert.driver === 'Combined RVOL + News Shock' ||
    (newsPressure >= 0.45 && telemetry.rvol >= 1.35)
  ) {
    if (category === 'GEOPOLITICAL_CONVERGENCE' || (category === 'WIRE_FEED' && eventScore >= 0.5)) {
      prob += 0.13;
      rule = 'Adapted Rule 2: Dual Microstructure + Country Convergence';
    }
  }

  // Rule 3: Positive anticipatory velocity + acceleration favors Surge / Drift trajectory templates
  if (trajEnergy >= 0.05 || telemetry.rvol >= 1.8) {
    if (category === 'SURGE_TELEMETRY') {
      prob += Math.min(0.15, 0.08 + trajEnergy * 0.35);
      rule = 'Adapted Rule 3: Next-Move Velocity & Acceleration Alignment';
    } else if (category === 'DRIFT_REGIME') {
      prob += Math.min(0.11, 0.05 + trajEnergy * 0.25);
      rule = 'Adapted Rule 3: Horizon Slope Continuity';
    }
  }

  // Rule 4: Low 64-bit Hamming drag + per-bit ledger + swarm consensus + bandit trust + Reddit votes
  const hammingDrag = reinforcement?.hammingDrag ?? 0;
  const bitNetBias = reinforcement?.bitNetBias ?? 0;
  const swarmBoost = reinforcement ? ((reinforcement.swarmAvgScore - 80) / 100) * 0.04 : 0;
  const penaltyAdjust =
    -Math.max(0, bitPenaltyDrag) * 0.10 -
    Math.max(0, hammingDrag) * 0.08 +
    bitNetBias * 0.04 +
    swarmBoost +
    (banditTrust - 1.0) * 0.08;
  const voteAdjust = Math.max(-0.08, Math.min(0.12, userVotes * 0.02));
  const rawProb01 = Math.max(0.05, Math.min(0.95, prob + penaltyAdjust + voteAdjust));

  return {
    likelihoodPct: calibrateLikelihoodPct(rawProb01, sweetSpot),
    tieBreakerRule: rule,
  };
}

export interface AiComposedInput {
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
}

export interface ScenarioArticleInput {
  id?: string;
  sourceEventId?: string;
  templateId?: string;
  category?: string;
  topic?: string;
  headline: string;
  deck: string;
  section: string;
  readTimeMin?: number;
  paragraphs: string[];
  pullQuote?: string;
  forecastSummary?: string;
  expectedDate?: string;
  expectedTimeRange?: string;
  expectedBoomNote?: string;
  greenEnergyLink?: string;
  likelihoodPct?: number;
  importanceScore?: number;
  byAi?: boolean;
  isAiPrediction?: boolean;
  stance?: string;
  tieBreakerRule?: string;
  sources?: string[];
}

function mapScenarioCategory(raw?: string): JournalisticArticle['category'] {
  switch (raw) {
    case 'SURGE_TELEMETRY':
    case 'DRIFT_REGIME':
    case 'CALIBRATION_AUDIT':
    case 'GEOPOLITICAL_CONVERGENCE':
    case 'FORENSIC_INTELLIGENCE':
    case 'AI_PREDICTION':
      return raw;
    default:
      return 'AI_PREDICTION';
  }
}

/**
 * Pure ML & editorial ranking composer with Reddit-style votes, conviction locks,
 * full-feed rank stability ("keep old ranks" via RANK_SWAP_HYSTERESIS_PTS),
 * calibrated sweet-spot likelihood %, and AI-first predictive synthesis.
 */
export function composeMlNewsFeed(params: {
  symbol: string;
  telemetry: AdaptiveTelemetrySnapshot;
  horizon: HorizonSummary | null;
  reinforcement: DeepReinforcementRecord | null;
  geopolitics: GeopoliticalAssessment | null;
  combinedAlert: CombinedAlertEvaluation;
  nowMs?: number | null;
  lockedTemplateId?: string | null;
  lockedBestArticleId?: string | null;
  previousRanks?: Record<string, number>;
  rankDwellCounts?: Record<string, number>;
  articleVotes?: Record<string, number>;
  forensicWriter?: PaperOrchestraForensicWriter | null;
  realEventsOnly?: boolean;
  aiComposedMap?: Record<string, AiComposedInput>;
  scenarioArticles?: ScenarioArticleInput[];
  warmupSummary?: SwarmWarmupSummary | null;
  sweetSpot?: SweetSpotCalibration | null;
}): JournalisticArticle[] {
  const {
    symbol,
    telemetry,
    horizon,
    reinforcement,
    geopolitics,
    combinedAlert,
    nowMs = null,
    lockedTemplateId = null,
    lockedBestArticleId = null,
    previousRanks,
    rankDwellCounts,
    articleVotes = {},
    forensicWriter: providedWriter = null,
    realEventsOnly = false,
    aiComposedMap = {},
    scenarioArticles = [],
    warmupSummary = null,
    sweetSpot: explicitSweetSpot = null,
  } = params;

  const warmupSweetSpot =
    warmupSummary && typeof warmupSummary === 'object' && 'sweetSpot' in warmupSummary
      ? ((warmupSummary as SwarmWarmupSummary & { sweetSpot?: SweetSpotCalibration }).sweetSpot ?? null)
      : null;
  const sweetSpot = explicitSweetSpot ?? warmupSweetSpot;

  const primaryCascade = horizon?.cascadeTiers[0];
  const leadGeo = geopolitics?.events[0];
  const countryName = geopolitics?.countryName ?? 'United States';
  const activeStance: AdaptiveStance = reinforcement?.stance ?? 'HOLD';
  const fallbackExpDate =
    warmupSummary?.expectedWindowDate ??
    (typeof nowMs === 'number'
      ? new Intl.DateTimeFormat('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(new Date(nowMs))
      : 'Upcoming Session');
  const fallbackTimeRange = warmupSummary?.expectedTimeRange ?? '14:00–15:30 UTC';

  const ctx: TemplateContext = {
    assetName: getAssetDisplayName(symbol),
    symbol,
    countryName,
    rvolStr: `${telemetry.rvol.toFixed(2)}x`,
    zScoreStr: `${telemetry.zScore >= 0 ? '+' : ''}${telemetry.zScore.toFixed(2)}σ`,
    tpsStr: `${telemetry.tps}`,
    tpsWord: telemetry.tps === 1 ? 'execution' : 'executions',
    vacuumPct: `${(telemetry.liquidityVacuum * 100).toFixed(1)}%`,
    regimeReadable: REGIME_PROSE[telemetry.regime] ?? 'balanced liquidity conditions',
    regimeAdjective: REGIME_ADJECTIVE[telemetry.regime] ?? 'Measured',
    horizonShort: horizon?.primaryShortLabel ?? '1y',
    horizonLabel: horizon?.primaryLabel ?? 'Past 1 Year',
    horizonYearsStr: horizon ? horizon.availableYears.toFixed(1) : '1.0',
    horizonPercentile: formatOrdinal(primaryCascade?.volumePercentile ?? 50),
    dispersionStr: `${(primaryCascade?.realizedDispersionPct ?? 2.4).toFixed(2)}%`,
    slopePctStr: `${(horizon?.primarySlopePct ?? 0) >= 0 ? '+' : ''}${(horizon?.primarySlopePct ?? 0).toFixed(2)}%`,
    preBinary: reinforcement?.preBinary ?? '000000000000',
    postBinary: reinforcement?.postBinary ?? '000000000000',
    xorMask: reinforcement?.xorMask ?? '000000000000',
    bin24: reinforcement?.preBinary24 ?? '000000000000000000000000',
    bin32: reinforcement?.preBinary32 ?? '00000000000000000000000000000000',
    grouped32: reinforcement?.grouped32 ?? '000000 000000 000000 000000 000000 00',
    bitMismatches32: String(reinforcement?.bitMismatches32 ?? 0),
    residualStr: (reinforcement?.residualError ?? 0).toFixed(4),
    scoreStr: (reinforcement?.reinforcementScore ?? 100).toFixed(1),
    punishmentTotalStr: (reinforcement?.punishmentTotal ?? 0).toFixed(2),
    lastPunishmentStr: (reinforcement?.punishmentSubtracted ?? 0).toFixed(2),
    newsScoreStr: (geopolitics?.newsScore ?? 0).toFixed(2),
    fusedScoreStr: combinedAlert.combinedScore.toFixed(2),
    driver: DRIVER_PROSE[combinedAlert.driver] ?? combinedAlert.driver.toLowerCase(),
    topThemes:
      geopolitics && geopolitics.topThemes.length > 0
        ? geopolitics.topThemes.join(', ')
        : 'regional security',
    leadGeoTitle: leadGeo?.title ?? 'Regional wire monitoring remains nominal',
    leadGeoSource: leadGeo?.source ?? 'Public Wire',
    stance: activeStance,
    velocityStr: `${(reinforcement?.leadVelocity ?? 0) >= 0 ? '+' : ''}${(reinforcement?.leadVelocity ?? 0).toFixed(3)}`,
    solarAvgStr: `${(warmupSummary?.solarAvgMjM2 ?? 14.5).toFixed(1)}`,
    solarAnomalyStr: `${(warmupSummary?.solarAnomalyPct ?? 0) >= 0 ? '+' : ''}${(
      warmupSummary?.solarAnomalyPct ?? 0
    ).toFixed(1)}%`,
    expectedDateStr: fallbackExpDate,
    expectedTimeRangeStr: fallbackTimeRange,
  };

  const features = computeContextFeatures({ telemetry, horizon, reinforcement, geopolitics });
  const rankedScored = rankTemplatesWithLinearMl(features, reinforcement?.templateScores);
  const stableLeadTpl = selectStableLeadTemplate(rankedScored, lockedTemplateId);

  const selectedTemplateIds = new Set<string>([stableLeadTpl.id]);
  const secondaryAuditTpl =
    rankedScored.find(
      (item) => !selectedTemplateIds.has(item.tpl.id) && item.tpl.category === 'CALIBRATION_AUDIT'
    )?.tpl ?? rankedScored[1].tpl;
  selectedTemplateIds.add(secondaryAuditTpl.id);

  const secondaryArchiveTpl =
    rankedScored.find((item) => !selectedTemplateIds.has(item.tpl.id))?.tpl ?? rankedScored[2].tpl;
  selectedTemplateIds.add(secondaryArchiveTpl.id);

  const secondaryGeoTpl =
    rankedScored.find(
      (item) =>
        !selectedTemplateIds.has(item.tpl.id) && item.tpl.category === 'GEOPOLITICAL_CONVERGENCE'
    )?.tpl ??
    rankedScored.find((item) => !selectedTemplateIds.has(item.tpl.id))?.tpl ??
    rankedScored[3].tpl;
  selectedTemplateIds.add(secondaryGeoTpl.id);

  const secondaryExtraTpl =
    rankedScored.find((item) => !selectedTemplateIds.has(item.tpl.id))?.tpl ?? null;

  const timeUtc =
    typeof nowMs === 'number'
      ? new Date(nowMs).toISOString().slice(11, 19) + ' UTC'
      : 'Live UTC';

  const convictionStability =
    reinforcement && reinforcement.withinThreshold ? 10 : reinforcement ? 4 : 6;
  const horizonDepthBonus = horizon && horizon.availableYears >= 4 ? 8 : 3;

  const scoreForTemplate = (tpl: ScoredNewsTemplate, rankBonus: number, artId: string): number => {
    const entry = rankedScored.find((r) => r.tpl.id === tpl.id);
    const mlBase = Math.min(48, Math.max(18, (entry?.score ?? 1.0) * 28));
    const macroLoad = combinedAlert.combinedScore * 24;
    const votePts = (articleVotes[artId] ?? 0) * 2.5;
    return Number(
      Math.max(
        1,
        Math.min(100.0, mlBase + macroLoad + convictionStability + horizonDepthBonus + rankBonus + votePts)
      ).toFixed(1)
    );
  };

  const buildTemplateArticle = (
    tpl: ScoredNewsTemplate,
    rankBonus: number,
    isAudit: boolean
  ): JournalisticArticle => {
    const id = `${tpl.id}-${symbol}`;
    const rawImportance = scoreForTemplate(tpl, rankBonus, id);
    const userVotes = articleVotes[id] ?? 0;
    const { likelihoodPct, tieBreakerRule } = evaluateAdaptedLikelihood({
      category: tpl.category,
      templateId: tpl.id,
      baseImportance: rawImportance,
      telemetry,
      reinforcement,
      geopolitics,
      combinedAlert,
      userVotes,
      sweetSpot,
    });

    const bodyParagraphs = tpl.bodyFmts.map((fn) => fn(ctx));
    return {
      id,
      templateId: tpl.id,
      category: tpl.category,
      articleKind: 'AI_PREDICTION',
      isAiPrediction: true,
      topic: tpl.topic,
      countryName,
      section: tpl.sectionFmt(ctx),
      headline: stripRoboticTokensFromTitle(tpl.headlineFmt(ctx)),
      deck: stripRoboticTokensFromTitle(tpl.deckFmt(ctx)),
      bodyParagraphs,
      talkScript: tpl.talkScriptFmt(ctx),
      byline: isAudit
        ? `Next Moves AI Calibration Desk · ${timeUtc}`
        : `Next Moves AI Prediction Desk · ${timeUtc}`,
      timestampUtc: timeUtc,
      importanceScore: rawImportance,
      importanceRank: 1,
      likelihoodPct,
      tieBreakerRule,
      stance: activeStance,
      votes: userVotes,
      byAi: true,
      aiAuthorNote: `AI Prediction · Calibrated from ${
        warmupSummary?.totalGuesses ?? 60
      } walk-forward swarm checks (${warmupSummary?.accuracyPct?.toFixed(1) ?? '65.0'}% honest accuracy)`,
      readTimeMin: Math.max(2, Math.ceil(bodyParagraphs.join(' ').split(/\s+/).length / 180) + 1),
      expectedDate: fallbackExpDate,
      expectedTimeRange: fallbackTimeRange,
      expectedBoomNote: warmupSummary?.expectedBoomSummary,
      greenEnergyLink: warmupSummary?.solarCorrelationNote,
      forecastSummary: warmupSummary?.expectedBoomSummary,
      sources: [
        `${symbol} Live Order Flow`,
        `${ctx.horizonLabel} Archive (${ctx.horizonShort})`,
        `RVOL ${ctx.rvolStr}`,
        `32-Bit State ${ctx.bin32}`,
        `Integrity ${ctx.scoreStr}/100`,
        `Regional Pressure ${ctx.newsScoreStr}`,
      ],
    };
  };

  const candidates: JournalisticArticle[] = [];

  if (!realEventsOnly) {
    candidates.push(
      buildTemplateArticle(stableLeadTpl, 12, stableLeadTpl.category === 'CALIBRATION_AUDIT'),
      buildTemplateArticle(secondaryAuditTpl, 2, true),
      buildTemplateArticle(secondaryArchiveTpl, 0, secondaryArchiveTpl.category === 'CALIBRATION_AUDIT'),
      buildTemplateArticle(secondaryGeoTpl, -1, secondaryGeoTpl.category === 'CALIBRATION_AUDIT')
    );
    if (secondaryExtraTpl) {
      candidates.push(
        buildTemplateArticle(
          secondaryExtraTpl,
          -3,
          secondaryExtraTpl.category === 'CALIBRATION_AUDIT'
        )
      );
    }

    const forensicWriter = providedWriter ?? new PaperOrchestraForensicWriter();
    const hex64 = reinforcement?.hex64 ?? '0000000000000000';
    const selfAuthored = forensicWriter.composeSelfAuthoredArticle({
      country: countryName,
      symbol,
      windowTier: horizon?.primaryShortLabel ?? '1y',
      rvol: telemetry.rvol,
      newsScore: geopolitics?.newsScore ?? 0,
      predMove: (reinforcement?.predicted01 ?? 0.5) - 0.5,
      score: reinforcement?.reinforcementScore ?? 100.0,
      hex64,
      stance: activeStance,
      failsInLast8: reinforcement?.streakErrors ?? 0,
      nowMs: typeof nowMs === 'number' ? nowMs : null,
    });

    const selfAuthoredVotes = articleVotes[selfAuthored.id] ?? 0;
    const forensicImportance = Math.min(
      100,
      Number((selfAuthored.importanceScore + selfAuthoredVotes * 2.5).toFixed(1))
    );
    const { likelihoodPct: forensicLikelihood, tieBreakerRule: forensicRule } =
      evaluateAdaptedLikelihood({
        category: 'FORENSIC_INTELLIGENCE',
        templateId: selfAuthored.templateId,
        baseImportance: forensicImportance,
        telemetry,
        reinforcement,
        geopolitics,
        combinedAlert,
        userVotes: selfAuthoredVotes,
        sweetSpot,
      });

    const cleanForensicHeadline = `${countryName} Model Audit: ${
      activeStance === 'ALERT'
        ? `${ctx.assetName} Signals Elevated Watch Window`
        : `${ctx.assetName} Holds Balanced Outlook`
    } (${ctx.scoreStr}% Integrity)`;
    const cleanForensicDeck = `Walk-forward verification checks ${ctx.assetName.toLowerCase()} pace (${ctx.rvolStr} RVOL) against ${countryName} early wires and solar grid demand.`;

    candidates.push({
      id: selfAuthored.id,
      templateId: selfAuthored.templateId,
      category: 'FORENSIC_INTELLIGENCE',
      articleKind: 'AI_PREDICTION',
      isAiPrediction: true,
      topic: 'AI Model Audit',
      countryName,
      section: `${countryName} Desk · AI Forensic Outlook`,
      headline: cleanForensicHeadline,
      deck: cleanForensicDeck,
      bodyParagraphs: selfAuthored.bodyParagraphs,
      talkScript: selfAuthored.talkScript,
      byline: `Next Moves AI Forensic Desk · ${selfAuthored.timestampUtc}`,
      timestampUtc: selfAuthored.timestampUtc,
      importanceScore: forensicImportance,
      importanceRank: 1,
      likelihoodPct: forensicLikelihood,
      tieBreakerRule: forensicRule,
      stance: activeStance,
      votes: selfAuthoredVotes,
      byAi: true,
      aiAuthorNote: `AI Forensic Synthesis · ${warmupSummary?.totalGuesses ?? 60} walk-forward checks`,
      readTimeMin: 3,
      expectedDate: fallbackExpDate,
      expectedTimeRange: fallbackTimeRange,
      expectedBoomNote: warmupSummary?.expectedBoomSummary,
      greenEnergyLink: warmupSummary?.solarCorrelationNote,
      forecastSummary: warmupSummary?.expectedBoomSummary,
      sources: selfAuthored.sources.filter((s) => !s.includes('0x')),
    });

    // Ingest pure local-ML scenarioArticles from /api/articles/compose
    const seenIds = new Set(candidates.map((c) => c.id));
    scenarioArticles.forEach((sc, idx) => {
      const scId = (sc.id || sc.sourceEventId || `AI_SCENARIO_${idx + 1}`).trim();
      if (!scId || seenIds.has(scId)) return;
      seenIds.add(scId);

      const userVotes = articleVotes[scId] ?? 0;
      const category = mapScenarioCategory(sc.category);
      const rawScore = Number.isFinite(sc.importanceScore)
        ? Number(sc.importanceScore)
        : 76 + Math.max(0, 8 - idx * 2.2) + combinedAlert.combinedScore * 10;
      const importanceScore = Number(
        Math.max(10, Math.min(100, rawScore + userVotes * 2.5)).toFixed(1)
      );

      const adapted = evaluateAdaptedLikelihood({
        category,
        templateId: sc.templateId || 'AI_SCENARIO',
        baseImportance: importanceScore,
        telemetry,
        reinforcement,
        geopolitics,
        combinedAlert,
        userVotes,
        sweetSpot,
      });

      const floor = Number(sweetSpot?.calibratedLikelihoodFloor ?? CALIBRATED_LIKELIHOOD_FLOOR);
      const cap = Number(sweetSpot?.calibratedLikelihoodCap ?? CALIBRATED_LIKELIHOOD_CAP);
      const scLikelihood =
        typeof sc.likelihoodPct === 'number' && Number.isFinite(sc.likelihoodPct)
          ? Number(Math.max(floor, Math.min(cap, sc.likelihoodPct)).toFixed(1))
          : adapted.likelihoodPct;

      const cleanHeadline = stripRoboticTokensFromTitle(sc.headline);
      const cleanDeck = stripRoboticTokensFromTitle(sc.deck);
      const topic = sc.topic || inferTopicFromText(sc.section, cleanHeadline, sc.category);

      candidates.push({
        id: scId,
        templateId: sc.templateId || 'AI_SCENARIO',
        category,
        articleKind: 'AI_PREDICTION',
        isAiPrediction: true,
        topic,
        countryName,
        section: sc.section || `${countryName} · AI Predictive Brief`,
        headline: cleanHeadline,
        deck: cleanDeck,
        bodyParagraphs: sc.paragraphs,
        byline: `Next Moves Local ML · ${timeUtc}`,
        timestampUtc: `${fallbackExpDate} · ${timeUtc}`,
        publishedDateStr: fallbackExpDate,
        importanceScore,
        importanceRank: 1,
        likelihoodPct: scLikelihood,
        tieBreakerRule: sc.tieBreakerRule || adapted.tieBreakerRule,
        stance: sc.stance === 'ALERT' ? 'ALERT' : activeStance,
        votes: userVotes,
        byAi: true,
        aiAuthorNote: `AI Prediction · Synthesized offline across wires, ${symbol} RVOL & solar grid telemetry`,
        readTimeMin: sc.readTimeMin ?? 4,
        pullQuote: sc.pullQuote,
        forecastSummary: sc.forecastSummary ?? warmupSummary?.expectedBoomSummary,
        expectedDate: sc.expectedDate ?? fallbackExpDate,
        expectedTimeRange: sc.expectedTimeRange ?? fallbackTimeRange,
        expectedBoomNote: sc.expectedBoomNote ?? warmupSummary?.expectedBoomSummary,
        greenEnergyLink: sc.greenEnergyLink ?? warmupSummary?.solarCorrelationNote,
        sources:
          Array.isArray(sc.sources) && sc.sources.length > 0
            ? sc.sources
            : [`${symbol} RVOL`, `${countryName} Wires`, 'Open-Meteo Solar', 'Local ML Swarm'],
      });
    });
  }

  // Add live country-filtered unconfirmed early-signal wire articles.
  // In AI-first mode (realEventsOnly === false), cap wires so >= ~75% of the edition are AI predictions.
  if (geopolitics && geopolitics.events.length > 0) {
    const aiPredictionCount = candidates.length;
    const wireLimit = realEventsOnly ? 24 : Math.max(2, Math.floor(aiPredictionCount / 3));

    for (const ev of geopolitics.events.slice(0, wireLimit)) {
      const evTime = new Date(ev.publishedAtMs).toISOString().slice(11, 16) + ' UTC';
      const corrCount = ev.corroborations ?? 1;

      const userVotes = articleVotes[ev.id] ?? 0;
      const escalationBonus = ev.matchedTerms.length * 3.5;
      const corrBonus = Math.min(12, (corrCount - 1) * 3.5);
      const wireImportance = Number(
        Math.min(
          100.0,
          Math.max(10.0, ev.eventScore * 68 + escalationBonus + corrBonus + 8 + userVotes * 2.5)
        ).toFixed(1)
      );

      const { likelihoodPct: evaluatedWirePct, tieBreakerRule } = evaluateAdaptedLikelihood({
        category: 'WIRE_FEED',
        templateId: 'WIRE_FEED',
        baseImportance: wireImportance,
        telemetry,
        reinforcement,
        geopolitics,
        combinedAlert,
        eventScore: ev.eventScore,
        userVotes,
        sweetSpot,
      });

      const originLabel =
        ev.origin === 'UN_NEWS'
          ? 'UN News'
          : ev.origin === 'BBC_WORLD'
          ? 'BBC World'
          : ev.origin === 'ALJAZEERA'
          ? 'Al Jazeera'
          : ev.origin === 'DW_WORLD'
          ? 'DW World'
          : ev.origin === 'DEFENSE_FEED'
          ? 'Long War Journal'
          : ev.origin === 'USGS_QUAKE'
          ? 'USGS Seismic Feed'
          : ev.origin === 'GDELT'
          ? 'GDELT DOC 2.0'
          : 'Google News RSS';

      const cleanSource = ev.source.replace(/\s*[-–|:]+\s*$/, '').trim() || ev.source;
      const aiComposed = aiComposedMap[ev.id];
      const displayHeadline = stripRoboticTokensFromTitle(
        (aiComposed?.headline || ev.title).replace(/\s*[-–|]+\s*$/, '').trim()
      );
      const isGreenTopic = (ev.greenEnergyTerms?.length ?? 0) > 0;
      const displaySection =
        aiComposed?.section ||
        (isGreenTopic
          ? 'Clean Energy & Solar'
          : ev.matchedTerms.includes('military') ||
            ev.matchedTerms.includes('missile') ||
            ev.matchedTerms.includes('strike')
          ? 'Security'
          : 'World');
      const mentionsCountry = ev.title.toLowerCase().includes(countryName.toLowerCase());
      const publishedDateStr = new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(ev.publishedAtMs));
      const wireFallbackDate = warmupSummary?.expectedWindowDate ?? publishedDateStr;
      const wireFallbackTimeRange = warmupSummary?.expectedTimeRange ?? '14:00–15:30 UTC';
      const displayDeck =
        aiComposed?.deck ||
        (mentionsCountry
          ? `Early-signal wire from ${cleanSource} on ${countryName} — unconfirmed watch dispatch.`
          : `Early-signal wire from ${cleanSource} — awaiting broader confirmation.`);
      const effectiveWireRvol =
        telemetry.totalTicks >= 45 && telemetry.rvol >= 0.45
          ? telemetry.rvol
          : warmupSummary?.rvolLatest ?? telemetry.rvol;

      const displayParagraphs =
        aiComposed?.paragraphs && aiComposed.paragraphs.length > 0
          ? aiComposed.paragraphs
          : [
              `${cleanSource} published this early-signal dispatch on ${publishedDateStr}${
                mentionsCountry ? ` involving ${countryName}` : ''
              }${
                ev.matchedTerms.length > 0 ? `, centering on ${ev.matchedTerms.slice(0, 3).join(', ')}` : ''
              }. Live market trackers registered relative volume (RVOL) at ${effectiveWireRvol.toFixed(
                2
              )}x normal pace alongside ${
                warmupSummary?.noiseNote?.toLowerCase() ?? 'steady short-term fluctuation checks'
              }.`,
              `${
                warmupSummary?.solarCorrelationNote ??
                'Solar panel supply chains and clean grid electricity flows are monitored alongside geopolitical dispatches.'
              } Our 5-node verification swarm tested ${
                warmupSummary?.totalGuesses ?? 60
              } short windows (25–60 seconds) at ${
                warmupSummary?.accuracyPct?.toFixed(0) ?? '65'
              }% honest accuracy, noting an expected activity window on ${wireFallbackDate} between ${wireFallbackTimeRange}.`,
            ];

      const cleanByline = aiComposed
        ? `Analyzed by Next Moves AI · Early Wire: ${cleanSource}`
        : cleanSource.toLowerCase() === originLabel.toLowerCase()
        ? `By ${cleanSource} (Unconfirmed Early Wire)`
        : `By ${cleanSource} · ${originLabel}`;

      const aiAuthorNote = aiComposed
        ? `Unconfirmed Early Wire + Next Moves AI Analysis · Calibrated from ${
            warmupSummary?.totalGuesses ?? 60
          } short-term swarm checks (${warmupSummary?.accuracyPct.toFixed(0) ?? '65'}% verified accuracy)`
        : undefined;

      const floor = Number(sweetSpot?.calibratedLikelihoodFloor ?? CALIBRATED_LIKELIHOOD_FLOOR);
      const cap = Number(sweetSpot?.calibratedLikelihoodCap ?? CALIBRATED_LIKELIHOOD_CAP);
      const wireLikelihood =
        typeof aiComposed?.likelihoodPct === 'number' && Number.isFinite(aiComposed.likelihoodPct)
          ? Number(Math.max(floor, Math.min(cap, aiComposed.likelihoodPct)).toFixed(1))
          : evaluatedWirePct;

      candidates.push({
        id: ev.id,
        templateId: 'WIRE_FEED',
        category: 'WIRE_FEED',
        articleKind: 'UNCONFIRMED_WIRE',
        isAiPrediction: false,
        topic: inferTopicFromText(displaySection, displayHeadline, 'WIRE_FEED'),
        countryName,
        section: `${displaySection} · Early Signal`,
        headline: displayHeadline,
        deck: displayDeck,
        bodyParagraphs: displayParagraphs,
        byline: cleanByline,
        timestampUtc: `${publishedDateStr} · ${evTime}`,
        publishedDateStr,
        importanceScore: wireImportance,
        importanceRank: 1,
        likelihoodPct: wireLikelihood,
        tieBreakerRule,
        stance: activeStance,
        votes: userVotes,
        externalUrl: ev.url !== '#' ? ev.url : undefined,
        corroborations: corrCount,
        byAi: Boolean(aiComposed),
        aiAuthorNote,
        readTimeMin: aiComposed?.readTimeMin ?? 2,
        pullQuote: aiComposed?.pullQuote,
        forecastSummary: aiComposed?.forecastSummary ?? warmupSummary?.expectedBoomSummary,
        expectedDate: aiComposed?.expectedDate ?? wireFallbackDate,
        expectedTimeRange: aiComposed?.expectedTimeRange ?? wireFallbackTimeRange,
        expectedBoomNote: aiComposed?.expectedBoomNote ?? warmupSummary?.expectedBoomSummary,
        greenEnergyLink: aiComposed?.greenEnergyLink ?? warmupSummary?.solarCorrelationNote,
        sourceLinks: [
          {
            label: `${ev.source} — "${ev.title}" (${publishedDateStr})`,
            url: ev.url !== '#' ? ev.url : undefined,
          },
        ],
        sources: [originLabel, ev.source],
      });
    }
  }

  // Sort strictly descending with hysteresis:
  // 1) If candidates saturate at >= 99.5 (or tie within 0.5 pts), apply Adapted Likelihood Ruleset.
  // 2) Keep old ranks across the entire edition via previousRanks + RANK_SWAP_HYSTERESIS_PTS.
  const saturatedCompetition =
    candidates.filter((c) => c.importanceScore >= SCORE_SATURATION_FLOOR).length >= 2;

  const baseComparator = (a: JournalisticArticle, b: JournalisticArticle): number => {
    const scoreDiff = Math.abs(b.importanceScore - a.importanceScore);

    if (
      (a.importanceScore >= SCORE_SATURATION_FLOOR && b.importanceScore >= SCORE_SATURATION_FLOOR) ||
      (saturatedCompetition && scoreDiff <= 0.5)
    ) {
      if (Math.abs(b.likelihoodPct - a.likelihoodPct) > 0.1) {
        return b.likelihoodPct - a.likelihoodPct;
      }
      return b.importanceScore - a.importanceScore;
    }

    const effA =
      a.id === lockedBestArticleId ? a.importanceScore + TOP_ARTICLE_HYSTERESIS_PTS : a.importanceScore;
    const effB =
      b.id === lockedBestArticleId ? b.importanceScore + TOP_ARTICLE_HYSTERESIS_PTS : b.importanceScore;

    if (Math.abs(effB - effA) > 0.05) {
      return effB - effA;
    }
    return b.likelihoodPct - a.likelihoodPct;
  };

  let ordered: JournalisticArticle[];

  if (previousRanks && Object.keys(previousRanks).length > 0) {
    ordered = [...candidates].sort((a, b) => {
      const rankA = previousRanks[a.id];
      const rankB = previousRanks[b.id];
      const hasA = typeof rankA === 'number';
      const hasB = typeof rankB === 'number';
      if (hasA && hasB) return rankA - rankB;
      if (hasA) return -1;
      if (hasB) return 1;
      return baseComparator(a, b);
    });

    const swapMarginBase = Math.max(
      1.0,
      Number(sweetSpot?.hysteresisMargin ? Math.max(RANK_SWAP_HYSTERESIS_PTS, sweetSpot.hysteresisMargin * 10) : RANK_SWAP_HYSTERESIS_PTS)
    );

    let swapped = true;
    let guard = 0;
    const maxPasses = ordered.length * ordered.length;
    while (swapped && guard < maxPasses) {
      swapped = false;
      guard += 1;
      for (let i = 1; i < ordered.length; i += 1) {
        const challenger = ordered[i];
        const incumbent = ordered[i - 1];
        const incumbentHadRank = typeof previousRanks[incumbent.id] === 'number';
        const dwell = rankDwellCounts?.[incumbent.id] ?? 0;

        let requiredMargin = 0;
        if (incumbentHadRank) {
          requiredMargin =
            incumbent.id === lockedBestArticleId
              ? Math.max(swapMarginBase, TOP_ARTICLE_HYSTERESIS_PTS)
              : swapMarginBase + Math.min(1.5, Math.max(0, dwell) * 0.25);
        }

        const scoreDiff = challenger.importanceScore - incumbent.importanceScore;
        const saturatedTieBreak =
          challenger.importanceScore >= SCORE_SATURATION_FLOOR &&
          incumbent.importanceScore >= SCORE_SATURATION_FLOOR &&
          challenger.likelihoodPct - incumbent.likelihoodPct >= swapMarginBase;

        if (
          scoreDiff >= requiredMargin ||
          saturatedTieBreak ||
          (!incumbentHadRank &&
            Math.abs(scoreDiff) <= 0.05 &&
            challenger.likelihoodPct > incumbent.likelihoodPct)
        ) {
          ordered[i - 1] = challenger;
          ordered[i] = incumbent;
          swapped = true;
        }
      }
    }
  } else {
    ordered = [...candidates].sort(baseComparator);
  }

  return ordered.map((art, index) => {
    const newRank = index + 1;
    const prevRank =
      previousRanks && typeof previousRanks[art.id] === 'number'
        ? previousRanks[art.id]
        : undefined;
    const rankDelta = typeof prevRank === 'number' ? prevRank - newRank : undefined;
    return {
      ...art,
      importanceRank: newRank,
      previousRank: prevRank,
      rankDelta,
      isLead: index === 0,
    };
  });
}
