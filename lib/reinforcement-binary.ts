import type { BinaryVaultFrame } from './binary-vault.ts';

export const TINY_ERROR_THRESHOLD = 0.015;
export const NO_TRADING_LOCK = true as const;
export const STANCE_ENTER_THRESHOLD = 0.62;
export const STANCE_EXIT_THRESHOLD = 0.44;
export const STANCE_MIN_HOLD_MS = 15000;
export const MOMENTUM_BETA = 0.85;
export const MAX_FAIL_STREAK_ROLLBACK = 8;

export type AdaptiveStance = 'HOLD' | 'ALERT';

export interface SweetSpotHyperparams {
  temperature?: number;
  plattA?: number;
  plattB?: number;
  l2Decay?: number;
  hysteresisEnterMargin?: number;
  hysteresisExitMargin?: number;
  confidenceCap?: number;
  minHoldMs?: number;
}

export interface BoundedMemoryPruneOptions {
  maxFailedPatterns?: number;
  maxHistory?: number;
  maxBitPenalties?: number;
  maxCheckpoints?: number;
}

export interface BoundedMemoryPruneResult {
  failedPatternsKept: number;
  historyKept: number;
  bitPenaltiesKept: number;
  checkpointsKept: number;
  prunedCount: number;
}

export interface BinarySnapshot {
  binary: string;
  decimal: number;
  normalized: number;
}

export interface Binary24BitSnapshot {
  binary24: string;
  grouped24: string;
  mask24Int: number;
}

export interface Binary32BitSnapshot {
  binary32: string;
  grouped32: string;
  maskInt: number;
  regimeKey: string;
  segments: {
    rvol6: string;
    z6: string;
    slope6: string;
    news6: string;
    feedback6: string;
    tier2: string;
  };
}

export interface Binary64BitSnapshot {
  u64: bigint;
  bits64: string;
  hex64: string;
  grouped64: string;
}

export function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

export function clampRange(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function encodeBinaryState(value01: number, bits = 12): BinarySnapshot {
  const norm = clamp01(value01);
  const maxInt = (1 << bits) - 1;
  const decimal = Math.round(norm * maxInt);
  const binary = decimal.toString(2).padStart(bits, '0');
  return {
    binary,
    decimal,
    normalized: decimal / maxInt,
  };
}

/**
 * Compact 24-bit Anticipatory Snapshot:
 * [level(4b) | velocity(4b) | accel(4b) | rvol(4b) | news(4b) | score(4b)]
 */
export function encode24BitAnticipatoryState(params: {
  level01: number;
  leadVelocity: number;
  leadAcceleration: number;
  rvol: number;
  newsPressure: number;
  score01: number;
}): Binary24BitSnapshot {
  const q4 = (val01: number): number =>
    Math.min(15, Math.max(0, Math.floor(clamp01(val01) * 15.999)));
  const lvlB = q4(params.level01);
  const velB = q4((clampRange(params.leadVelocity, -1, 1) + 1) * 0.5);
  const accB = q4((clampRange(params.leadAcceleration, -1, 1) + 1) * 0.5);
  const rvB = q4(params.rvol / 4.0);
  const nwB = q4(params.newsPressure);
  const scB = q4(params.score01);

  const mask24Int =
    (((lvlB << 20) | (velB << 16) | (accB << 12) | (rvB << 8) | (nwB << 4) | scB) & 0xffffff) >>>
    0;
  const binary24 = mask24Int.toString(2).padStart(24, '0');
  const grouped24 = binary24.match(/.{1,4}/g)?.join(' ') ?? binary24;

  return {
    binary24,
    grouped24,
    mask24Int,
  };
}

/**
 * Fused 32-bit Pre-Prediction Binary Snapshot:
 * - Bits 31..26 (6b): Quantized RVOL (0..5x)
 * - Bits 25..20 (6b): Signed Z-score (-5..+5 sigma)
 * - Bits 19..14 (6b): Multi-horizon slope (-5%..+5%)
 * - Bits 13..8  (6b): Geopolitical & regional news pressure (0..1)
 * - Bits 7..2   (6b): Prior prediction + punishment state
 * - Bits 1..0   (2b): Cascading lookback tier class (0..3)
 */
export function encode32BitState(params: {
  rvol: number;
  zScore: number;
  slopePct: number;
  newsPressure: number;
  priorPredPlusPenalty: number;
  tierBitIndex: 0 | 1 | 2 | 3;
}): Binary32BitSnapshot {
  const q6 = (val: number, lo: number, hi: number): number => {
    const norm = (val - lo) / Math.max(hi - lo, 1e-9);
    return Math.round(clamp01(norm) * 63);
  };

  const bRvol = q6(params.rvol, 0, 5);
  const bZ = q6(params.zScore, -5, 5);
  const bSlope = q6(params.slopePct, -5, 5);
  const bNews = q6(params.newsPressure, 0, 1);
  const bFeedback = q6(params.priorPredPlusPenalty, -0.1, 1.2);
  const bTier = Math.max(0, Math.min(3, Math.round(params.tierBitIndex)));

  const maskInt =
    ((bRvol << 26) |
      (bZ << 20) |
      (bSlope << 14) |
      (bNews << 8) |
      (bFeedback << 2) |
      bTier) >>>
    0;

  const binary32 = maskInt.toString(2).padStart(32, '0');
  const rvol6 = binary32.slice(0, 6);
  const z6 = binary32.slice(6, 12);
  const slope6 = binary32.slice(12, 18);
  const news6 = binary32.slice(18, 24);
  const feedback6 = binary32.slice(24, 30);
  const tier2 = binary32.slice(30, 32);

  return {
    binary32,
    grouped32: `${rvol6} ${z6} ${slope6} ${news6} ${feedback6} ${tier2}`,
    maskInt,
    regimeKey: `${rvol6.slice(0, 4)}${z6.slice(0, 4)}${tier2}`,
    segments: { rvol6, z6, slope6, news6, feedback6, tier2 },
  };
}

/**
 * Upgraded 64-Bit Fused Binary Word (BigInt uint64):
 * - Bits 63..58 (6b): Lookback tier & span flag
 * - Bits 57..48 (10b): 5b Graph level + 5b Momentum velocity (-1..+1)
 * - Bits 47..38 (10b): 6b RVOL (0..5x) + 4b Surge intensity
 * - Bits 37..28 (10b): Country / geopolitical news pressure (0..1)
 * - Bits 27..16 (12b): 4b Version mod 16 + 4b Score health + 4b 8-Fail streak (0..8)
 * - Bits 15..0  (16b): Layer weight dominance & neuron gain balance
 */
export function encode64BitState(params: {
  tierIdx: number;
  graphLevel01: number;
  momentum: number;
  rvol: number;
  newsPressure: number;
  version: number;
  score100: number;
  failStreak: number;
  layerSummaryWeights: number[];
  layerGains: number[];
}): Binary64BitSnapshot {
  const qN = (val: number, bits: number, lo: number, hi: number): bigint => {
    const levels = (1 << bits) - 1;
    const norm = clamp01((val - lo) / Math.max(hi - lo, 1e-9));
    return BigInt(Math.round(norm * levels));
  };

  const bTier = BigInt(Math.max(0, Math.min(63, Math.round(params.tierIdx))) & 0x3f);
  const bGrp = qN(params.graphLevel01, 5, 0, 1.5);
  const bMom = qN(params.momentum, 5, -1, 1);
  const bGraph10 = ((bGrp << BigInt(5)) | bMom) & BigInt(0x3ff);

  const bRv6 = qN(params.rvol, 6, 0, 5.0);
  const bRv4 = qN(params.rvol >= 2.0 ? 1.0 : params.rvol / 2.0, 4, 0, 1.0);
  const bRvol10 = ((bRv6 << BigInt(4)) | bRv4) & BigInt(0x3ff);

  const bNews10 = qN(params.newsPressure, 10, 0, 1.0);
  const bVer4 = BigInt(Math.max(0, Math.round(params.version)) & 0xf);
  const bScr4 = qN(params.score100 / 100, 4, 0, 1.0);
  const bFl4 = qN(params.failStreak, 4, 0, 8.0);
  const bMeta12 = ((bVer4 << BigInt(8)) | (bScr4 << BigInt(4)) | bFl4) & BigInt(0xfff);

  let bWg16 = BigInt(0);
  for (let i = 0; i < 4; i++) {
    const wVal = params.layerSummaryWeights[i] ?? 0.5;
    const gVal = params.layerGains[i] ?? 1.0;
    const q2W = qN(Math.abs(wVal * gVal), 2, 0, 2.5) & BigInt(0x3);
    const q2G = qN(gVal, 2, 0.2, 3.0) & BigInt(0x3);
    bWg16 |= q2W << BigInt(i * 2);
    bWg16 |= q2G << BigInt(8 + i * 2);
  }

  const u64 = BigInt.asUintN(
    64,
    (bTier << BigInt(58)) |
      (bGraph10 << BigInt(48)) |
      (bRvol10 << BigInt(38)) |
      (bNews10 << BigInt(28)) |
      (bMeta12 << BigInt(16)) |
      bWg16
  );

  const bits64 = u64.toString(2).padStart(64, '0');
  const hex64 = u64.toString(16).padStart(16, '0');
  const grouped64 = bits64.match(/.{1,8}/g)?.join(' ') ?? bits64;

  return { u64, bits64, hex64, grouped64 };
}

export function popcount64(word: bigint): number {
  let x = BigInt.asUintN(64, word);
  let count = 0;
  const zero = BigInt(0);
  const one = BigInt(1);
  while (x > zero) {
    x &= x - one;
    count += 1;
  }
  return count;
}

export function hammingDistance64(a: bigint, b: bigint): number {
  return popcount64(a ^ b);
}

export function computeBinaryXorDiff(
  binA: string,
  binB: string
): { xorMask: string; bitMismatches: number } {
  const len = Math.max(binA.length, binB.length);
  const a = binA.padStart(len, '0');
  const b = binB.padStart(len, '0');
  let xorMask = '';
  let bitMismatches = 0;

  for (let i = 0; i < len; i++) {
    const diff = a[i] !== b[i] ? '1' : '0';
    if (diff === '1') bitMismatches += 1;
    xorMask += diff;
  }

  return { xorMask, bitMismatches };
}

export interface SwarmSnapshot {
  version: number;
  score: number;
  u64: bigint;
  rvolLayer: number[];
  contextLayer: number[];
  fusionLayer: number[];
  biases: [number, number, number];
  neuronGains: [number, number, number];
}

export interface SwarmNodeReport {
  nodeId: string;
  role: string;
  version: number;
  score: number;
  punishmentTotal: number;
  rollbacks: number;
  failStreak: number;
  pred01: number;
}

class MultiLayerSwarmNode {
  public readonly nodeId: string;
  public readonly role: string;
  public version = 1;
  public score = 100.0;
  public punishmentTotal = 0.0;
  public rollbacks = 0;
  public lastPred01 = 0.5;
  public currentU64 = BigInt(0);

  // 3 multi-layer weight arrays + momentum velocities + biases + per-neuron gains
  public rvolLayer: number[];
  public contextLayer: number[];
  public fusionLayer: number[];
  public rvolVel = [0, 0, 0];
  public contextVel = [0, 0, 0];
  public fusionVel = [0, 0, 0, 0];
  public biases: [number, number, number] = [0, 0, 0];
  public neuronGains: [number, number, number] = [1.0, 1.0, 1.0];

  public recent8Outcomes: boolean[] = []; // true = within tolerance, false = failed
  public bestSnapshot: SwarmSnapshot | null = null;

  constructor(
    nodeId: string,
    role: string,
    initRvol: [number, number, number],
    initContext: [number, number, number],
    initFusion: [number, number, number, number]
  ) {
    this.nodeId = nodeId;
    this.role = role;
    this.rvolLayer = [...initRvol];
    this.contextLayer = [...initContext];
    this.fusionLayer = [...initFusion];
    this.saveSnapshot(true);
  }

  public getFailStreak(): number {
    let streak = 0;
    for (let i = this.recent8Outcomes.length - 1; i >= 0; i--) {
      if (!this.recent8Outcomes[i]) streak += 1;
      else break;
    }
    return streak;
  }

  public saveSnapshot(force = false): void {
    if (force || this.bestSnapshot === null || this.score >= this.bestSnapshot.score) {
      this.bestSnapshot = {
        version: this.version,
        score: this.score,
        u64: this.currentU64,
        rvolLayer: [...this.rvolLayer],
        contextLayer: [...this.contextLayer],
        fusionLayer: [...this.fusionLayer],
        biases: [...this.biases] as [number, number, number],
        neuronGains: [...this.neuronGains] as [number, number, number],
      };
    }
  }

  public forward(
    rIn: [number, number, number],
    cIn: [number, number, number],
    penaltyDrag = 0,
    temperature = 1.25
  ): { rAct: number; cAct: number; fIn: [number, number, number, number]; pred01: number } {
    const rSum =
      this.neuronGains[0] *
        (this.rvolLayer[0] * rIn[0] + this.rvolLayer[1] * rIn[1] + this.rvolLayer[2] * rIn[2]) +
      this.biases[0];
    const rAct = Math.tanh(rSum);

    const cSum =
      this.neuronGains[1] *
        (this.contextLayer[0] * cIn[0] +
          this.contextLayer[1] * cIn[1] +
          this.contextLayer[2] * cIn[2]) +
      this.biases[1];
    const cAct = Math.tanh(cSum);

    const fIn: [number, number, number, number] = [rAct, cAct, this.lastPred01 - 0.5, 1.0];
    const safeTemp = Math.max(0.5, temperature);
    const fSum =
      (this.neuronGains[2] *
        (this.fusionLayer[0] * fIn[0] +
          this.fusionLayer[1] * fIn[1] +
          this.fusionLayer[2] * fIn[2] +
          this.fusionLayer[3] * fIn[3]) +
        this.biases[2] -
        penaltyDrag) /
      safeTemp;

    const pred01 = 1 / (1 + Math.exp(-clampRange(fSum, -16, 16)));
    return { rAct, cAct, fIn, pred01 };
  }

  public adaptAndCheck8FailRollback(params: {
    rIn: [number, number, number];
    cIn: [number, number, number];
    target01: number;
    u64: bigint;
    penaltyDrag: number;
    tolerance: number;
    temperature?: number;
    l2Decay?: number;
  }): { pred01: number; rolledBack: boolean; shockMode: boolean; subPts: number } {
    const {
      rIn,
      cIn,
      target01,
      u64,
      penaltyDrag,
      tolerance,
      temperature = 1.25,
      l2Decay = 0.0015,
    } = params;
    this.currentU64 = u64;

    const fwd = this.forward(rIn, cIn, penaltyDrag, temperature);
    const err = fwd.pred01 - target01;
    const absErr = Math.abs(err);
    const passed = absErr <= tolerance;

    this.recent8Outcomes.push(passed);
    if (this.recent8Outcomes.length > MAX_FAIL_STREAK_ROLLBACK) {
      this.recent8Outcomes.shift();
    }

    // 8-Task Consecutive Failure Rollback Guard
    if (
      this.recent8Outcomes.length === MAX_FAIL_STREAK_ROLLBACK &&
      this.recent8Outcomes.every((ok) => !ok)
    ) {
      if (this.bestSnapshot) {
        this.rvolLayer = [...this.bestSnapshot.rvolLayer];
        this.contextLayer = [...this.bestSnapshot.contextLayer];
        this.fusionLayer = [...this.bestSnapshot.fusionLayer];
        this.biases = [...this.bestSnapshot.biases];
        this.neuronGains = [...this.bestSnapshot.neuronGains];
        this.score = Math.max(50.0, this.bestSnapshot.score);
        this.rvolVel = [0, 0, 0];
        this.contextVel = [0, 0, 0];
        this.fusionVel = [0, 0, 0, 0];
      }
      this.recent8Outcomes = [];
      this.rollbacks += 1;
      this.version += 1;
      this.saveSnapshot(true);
      const afterRestore = this.forward(rIn, cIn, penaltyDrag, temperature);
      this.lastPred01 = afterRestore.pred01;
      return { pred01: afterRestore.pred01, rolledBack: true, shockMode: true, subPts: 0 };
    }

    let subPts = 0;
    const shockMode = !passed && (this.getFailStreak() >= 2 || absErr > 0.25);

    if (passed) {
      this.score = Math.min(100, Number((this.score + 0.35).toFixed(3)));
      this.saveSnapshot(false);
    } else {
      const excess = absErr - tolerance;
      subPts = Number(Math.min(14.0, (0.25 + excess * 22.0) * (shockMode ? 1.8 : 1.0)).toFixed(3));
      this.score = Math.max(0, Number((this.score - subPts).toFixed(3)));
      this.punishmentTotal = Number((this.punishmentTotal + subPts).toFixed(3));
    }

    const lr = passed
      ? 0.02
      : Math.min(0.48, (0.12 + (absErr - tolerance) * 1.4) * (shockMode ? 1.5 : 1.0));

    // Cross-layer momentum backprop + L2 regularization + overshoot damping
    let curPred = fwd.pred01;
    let curRAct = fwd.rAct;
    let curCAct = fwd.cAct;
    let curFIn = fwd.fIn;
    const maxIters = passed ? 1 : shockMode ? 22 : 12;
    const decayFactor = 1 - Math.min(0.05, lr * l2Decay);

    for (let it = 0; it < maxIters; it++) {
      const gOut = curPred - target01;
      if (Math.abs(gOut) <= tolerance * 0.65 && it > 0) break;

      for (let i = 0; i < 4; i++) {
        const stepGrad = gOut * curFIn[i];
        const beta = this.fusionVel[i] * stepGrad < 0 ? 0.25 : MOMENTUM_BETA;
        this.fusionVel[i] = beta * this.fusionVel[i] + stepGrad;
        this.fusionLayer[i] = clampRange(
          this.fusionLayer[i] * decayFactor - lr * this.fusionVel[i],
          -3,
          3
        );
      }
      this.biases[2] = clampRange(this.biases[2] - lr * gOut * 0.55, -3, 3);
      this.neuronGains[2] = clampRange(this.neuronGains[2] - lr * gOut * 0.15, 0.25, 2.5);

      const gR = gOut * this.fusionLayer[0] * (1 - curRAct * curRAct);
      const gC = gOut * this.fusionLayer[1] * (1 - curCAct * curCAct);

      for (let i = 0; i < 3; i++) {
        const gradR = gR * rIn[i];
        const betaR = this.rvolVel[i] * gradR < 0 ? 0.25 : MOMENTUM_BETA;
        this.rvolVel[i] = betaR * this.rvolVel[i] + gradR;
        this.rvolLayer[i] = clampRange(
          this.rvolLayer[i] * decayFactor - lr * this.rvolVel[i],
          -3,
          3
        );

        const gradC = gC * cIn[i];
        const betaC = this.contextVel[i] * gradC < 0 ? 0.25 : MOMENTUM_BETA;
        this.contextVel[i] = betaC * this.contextVel[i] + gradC;
        this.contextLayer[i] = clampRange(
          this.contextLayer[i] * decayFactor - lr * this.contextVel[i],
          -3,
          3
        );
      }
      this.biases[0] = clampRange(this.biases[0] - lr * gR * 0.5, -3, 3);
      this.biases[1] = clampRange(this.biases[1] - lr * gC * 0.5, -3, 3);
      this.neuronGains[0] = clampRange(this.neuronGains[0] - lr * gR * 0.12, 0.25, 2.5);
      this.neuronGains[1] = clampRange(this.neuronGains[1] - lr * gC * 0.12, 0.25, 2.5);

      const nextFwd = this.forward(rIn, cIn, penaltyDrag, temperature);
      curPred = nextFwd.pred01;
      curRAct = nextFwd.rAct;
      curCAct = nextFwd.cAct;
      curFIn = nextFwd.fIn;
    }

    this.version += 1;
    this.lastPred01 = curPred;
    return { pred01: curPred, rolledBack: false, shockMode, subPts };
  }
}

export interface DeepStepInput {
  rvolNorm: number;
  rvolRaw?: number;
  zScoreRaw?: number;
  slopePctRaw?: number;
  tierBitIndex?: 0 | 1 | 2 | 3;
  tickVelocityNorm: number;
  bookVacuumNorm: number;
  macroHorizonNorm: number;
  newsIntensity: number;
  momentumEnergy: number;
  realizedTarget01: number;
  selectedTemplateId?: string;
  timestampMs: number;
}

export interface DeepReinforcementRecord {
  step: number;
  timestampMs: number;
  preBinary: string;
  postBinary: string;
  xorMask: string;
  bitMismatches: number;
  preBinary24: string;
  grouped24: string;
  preBinary32: string;
  postBinary32: string;
  grouped32: string;
  bitMismatches32: number;
  preBinary64: string;
  postBinary64: string;
  hex64: string;
  grouped64: string;
  xorChangedBits64: number;
  hammingDrag: number;
  bitNetBias: number;
  predicted01: number;
  realized01: number;
  residualError: number;
  withinThreshold: boolean;
  punishmentSubtracted: number;
  punishmentTotal: number;
  reinforcementScore: number;
  innerTighteningSteps: number;
  leadVelocity: number;
  leadAcceleration: number;
  stance: AdaptiveStance;
  convStance3: -1 | 0 | 1;
  shockMode: boolean;
  streakErrors: number;
  rollbacks: number;
  swarmAvgScore: number;
  swarmNodes: SwarmNodeReport[];
  lastStanceChangeMs: number;
  featureWeights: number[];
  templateScores: Record<string, number>;
  bitPenaltyDrag: number;
  brierScore?: number;
  ece?: number;
  sweetSpot?: Required<SweetSpotHyperparams>;
}

export interface PersistedNextMovesState {
  steps: number;
  version: number;
  reinforcementScore: number;
  punishmentTotal: number;
  perfectStreak: number;
  lastPredicted01: number;
  stance: AdaptiveStance;
  convStance3: -1 | 0 | 1;
  lastStanceChangeMs: number;
  streakErrors: number;
  rollbacks: number;
  lastHex64: string;
  bitPenalties: Record<string, number>;
  bitPenalty64: number[];
  bitReward64: number[];
  templateScores: Record<string, number>;
  sweetSpot?: Required<SweetSpotHyperparams>;
}

function sigmoid(z: number): number {
  const clipped = Math.max(-18, Math.min(18, z));
  return 1 / (1 + Math.exp(-clipped));
}

function computeOnlineEce(pairs: Array<{ p: number; y: number }>, numBins = 10): number {
  if (pairs.length === 0) return 0;
  const binCount = new Array<number>(numBins).fill(0);
  const binConfSum = new Array<number>(numBins).fill(0);
  const binAccSum = new Array<number>(numBins).fill(0);
  for (const { p, y } of pairs) {
    const idx = Math.min(numBins - 1, Math.max(0, Math.floor(clamp01(p) * numBins)));
    binCount[idx] += 1;
    binConfSum[idx] += clamp01(p);
    binAccSum[idx] += y;
  }
  let ece = 0;
  for (let b = 0; b < numBins; b++) {
    if (binCount[b] > 0) {
      const avgConf = binConfSum[b] / binCount[b];
      const avgAcc = binAccSum[b] / binCount[b];
      ece += (binCount[b] / pairs.length) * Math.abs(avgAcc - avgConf);
    }
  }
  return Number(ece.toFixed(4));
}

/**
 * Combined Decisive Anticipatory Multi-Layer Swarm + 64-Bit Self-Saving Binary Learner:
 * 1. Gradient momentum (beta=0.85) + L2 weight decay + velocity & acceleration look-ahead.
 * 2. Sweet-spot temperature/Platt calibration, confidence cap (no 0.99 saturation), and
 *    hysteresis deadband (-1/0/+1 & HOLD/ALERT + hold lockout).
 * 3. 5-Node Multi-Layer Swarm with peer weight/gain buffing + 8-task failure rollback guard.
 * 4. 64-bit fused binary word with Hamming-distance drag, bounded mistake/checkpoint retention,
 *    pre/post 64-bit XOR diff, and self-saving encrypted binary frame packing (BINSNAP2 .bin).
 * 5. Strictly non-trading (NO_TRADING_LOCK = true).
 */
export class DeepReinforcedOnlineLearner {
  public readonly noTrading = NO_TRADING_LOCK;
  private readonly inputDim = 8;
  private readonly hiddenDim = 10;

  private w1: number[][];
  private b1: number[];
  private w2: number[];
  private b2 = 0;

  private vw1: number[][];
  private vw2: number[];

  private lr = 0.24;
  private readonly momentum = MOMENTUM_BETA;
  private steps = 0;
  private version = 1;
  private reinforcementScore = 100.0;
  private punishmentTotal = 0.0;
  private perfectStreak = 0;
  private streakErrors = 0;
  private lastPredicted01 = 0.5;
  private lastU64: bigint = BigInt(0);

  // Sweet-spot calibration & hysteresis hyperparameters
  private temperature = 1.25;
  private plattA = 1.0;
  private plattB = 0.0;
  private l2Decay = 0.0015;
  private hysteresisEnterMargin = 0.14;
  private hysteresisExitMargin = 0.08;
  private confidenceCap = 0.94;
  private minHoldMs = STANCE_MIN_HOLD_MS;

  private prevBase: [number, number, number] | null = null;
  private prevVel: [number, number, number] | null = null;

  private stance: AdaptiveStance = 'HOLD';
  private convStance3: -1 | 0 | 1 = 0;
  private lastStanceChangeMs = 0;

  // 64-bit Hamming proximity & bounded per-bit penalty/reward memory
  private bitPenalty64: number[] = Array(64).fill(0);
  private bitReward64: number[] = Array(64).fill(0);
  private failedPatterns64: Array<{
    u64: bigint;
    severity: number;
    timestampMs: number;
    residualError: number;
  }> = [];

  private checkpointArchive: Array<{
    step: number;
    version: number;
    score: number;
    hex64: string;
    residualError: number;
    kind: 'TOP' | 'WORST_FAILURE';
  }> = [];

  private brierSum = 0;
  private brierCount = 0;
  private ecePairs: Array<{ p: number; y: number }> = [];

  // 9-node multi-layer main swarm with peer buffing & 8-fail rollback
  private swarmNodes: MultiLayerSwarmNode[];

  private bitPenalties: Record<string, number> = {};
  private templateScores: Record<string, number> = {};
  private latestRecord: DeepReinforcementRecord | null = null;
  private history: DeepReinforcementRecord[] = [];

  constructor(seed = 42) {
    let s = seed;
    const nextRand = () => {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return (s / 4294967296 - 0.5) * 0.4;
    };

    this.w1 = Array.from({ length: this.hiddenDim }, () =>
      Array.from({ length: this.inputDim }, () => nextRand())
    );
    this.vw1 = Array.from({ length: this.hiddenDim }, () =>
      Array.from({ length: this.inputDim }, () => 0)
    );
    this.b1 = Array.from({ length: this.hiddenDim }, () => 0);
    this.w2 = Array.from({ length: this.hiddenDim }, () => nextRand());
    this.vw2 = Array.from({ length: this.hiddenDim }, () => 0);

    this.swarmNodes = [
      new MultiLayerSwarmNode('SWARM_0_RVOL', 'microstructure_rvol', [0.55, 0.30, 0.10], [0.35, 0.25, 0.10], [0.50, 0.30, 0.15, 0.05]),
      new MultiLayerSwarmNode('SWARM_1_MACRO', 'cascading_horizon', [0.40, 0.25, 0.15], [0.45, 0.35, 0.10], [0.45, 0.40, 0.15, 0.05]),
      new MultiLayerSwarmNode('SWARM_2_NEWS', 'event_context', [0.35, 0.20, 0.10], [0.55, 0.30, 0.15], [0.40, 0.45, 0.15, 0.05]),
      new MultiLayerSwarmNode('SWARM_3_NOISE', 'noise_variance_filter', [0.48, 0.35, 0.12], [0.30, 0.40, 0.15], [0.48, 0.32, 0.20, 0.05]),
      new MultiLayerSwarmNode('SWARM_4_SOLAR', 'green_energy_cycle', [0.32, 0.28, 0.15], [0.48, 0.38, 0.18], [0.38, 0.42, 0.15, 0.08]),
      new MultiLayerSwarmNode('SWARM_5_ZSCORE', 'zscore_impulse_sniper', [0.58, 0.38, 0.14], [0.28, 0.22, 0.12], [0.52, 0.28, 0.14, 0.06]),
      new MultiLayerSwarmNode('SWARM_6_VACUUM', 'orderbook_liquidity_vacuum', [0.44, 0.42, 0.18], [0.34, 0.32, 0.14], [0.46, 0.36, 0.12, 0.06]),
      new MultiLayerSwarmNode('SWARM_7_CROSS', 'cross_ticker_similarity', [0.38, 0.30, 0.22], [0.42, 0.40, 0.16], [0.42, 0.40, 0.13, 0.05]),
      new MultiLayerSwarmNode('SWARM_8_CAL', 'sweetspot_calibration_guard', [0.30, 0.24, 0.12], [0.50, 0.44, 0.20], [0.36, 0.44, 0.14, 0.06]),
    ];
  }

  public hydrateState(saved: Partial<PersistedNextMovesState> | null | undefined): void {
    if (!saved) return;
    if (typeof saved.steps === 'number' && Number.isFinite(saved.steps)) {
      this.steps = Math.max(0, Math.floor(saved.steps));
    }
    if (typeof saved.version === 'number' && Number.isFinite(saved.version)) {
      this.version = Math.max(1, Math.floor(saved.version));
    }
    if (typeof saved.reinforcementScore === 'number' && Number.isFinite(saved.reinforcementScore)) {
      this.reinforcementScore = clampRange(saved.reinforcementScore, 0, 100);
    }
    if (typeof saved.punishmentTotal === 'number' && Number.isFinite(saved.punishmentTotal)) {
      this.punishmentTotal = Math.max(0, saved.punishmentTotal);
    }
    if (typeof saved.perfectStreak === 'number' && Number.isFinite(saved.perfectStreak)) {
      this.perfectStreak = Math.max(0, Math.floor(saved.perfectStreak));
    }
    if (typeof saved.lastPredicted01 === 'number' && Number.isFinite(saved.lastPredicted01)) {
      this.lastPredicted01 = clamp01(saved.lastPredicted01);
    }
    if (saved.stance === 'HOLD' || saved.stance === 'ALERT') {
      this.stance = saved.stance;
    }
    if (saved.convStance3 === -1 || saved.convStance3 === 0 || saved.convStance3 === 1) {
      this.convStance3 = saved.convStance3;
    }
    if (typeof saved.lastStanceChangeMs === 'number' && Number.isFinite(saved.lastStanceChangeMs)) {
      this.lastStanceChangeMs = Math.max(0, saved.lastStanceChangeMs);
    }
    if (typeof saved.streakErrors === 'number' && Number.isFinite(saved.streakErrors)) {
      this.streakErrors = Math.max(0, Math.floor(saved.streakErrors));
    }
    if (typeof saved.lastHex64 === 'string' && /^[0-9a-fA-F]{1,16}$/.test(saved.lastHex64)) {
      this.lastU64 = BigInt('0x' + saved.lastHex64);
    }
    if (Array.isArray(saved.bitPenalty64) && saved.bitPenalty64.length === 64) {
      this.bitPenalty64 = saved.bitPenalty64.map((v) => clampRange(Number(v) || 0, 0, 5));
    }
    if (Array.isArray(saved.bitReward64) && saved.bitReward64.length === 64) {
      this.bitReward64 = saved.bitReward64.map((v) => clampRange(Number(v) || 0, 0, 5));
    }
    if (saved.bitPenalties && typeof saved.bitPenalties === 'object') {
      this.bitPenalties = { ...saved.bitPenalties };
    }
    if (saved.templateScores && typeof saved.templateScores === 'object') {
      this.templateScores = { ...saved.templateScores };
    }
    if (saved.sweetSpot && typeof saved.sweetSpot === 'object') {
      this.applySweetSpotParams(saved.sweetSpot);
    }
    this.applyBoundedMemoryPruning();
  }

  public applySweetSpotParams(params: SweetSpotHyperparams): Required<SweetSpotHyperparams> {
    if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) {
      this.temperature = clampRange(params.temperature, 0.75, 4.0);
    }
    if (typeof params.plattA === 'number' && Number.isFinite(params.plattA)) {
      this.plattA = clampRange(params.plattA, 0.25, 3.0);
    }
    if (typeof params.plattB === 'number' && Number.isFinite(params.plattB)) {
      this.plattB = clampRange(params.plattB, -2.0, 2.0);
    }
    if (typeof params.l2Decay === 'number' && Number.isFinite(params.l2Decay)) {
      this.l2Decay = clampRange(params.l2Decay, 0, 0.05);
    }
    if (
      typeof params.hysteresisEnterMargin === 'number' &&
      Number.isFinite(params.hysteresisEnterMargin)
    ) {
      this.hysteresisEnterMargin = clampRange(params.hysteresisEnterMargin, 0.05, 0.35);
      if (typeof params.hysteresisExitMargin !== 'number') {
        this.hysteresisExitMargin = clampRange(this.hysteresisEnterMargin * 0.55, 0.03, 0.22);
      }
    }
    if (
      typeof params.hysteresisExitMargin === 'number' &&
      Number.isFinite(params.hysteresisExitMargin)
    ) {
      this.hysteresisExitMargin = clampRange(params.hysteresisExitMargin, 0.02, 0.25);
    }
    if (typeof params.confidenceCap === 'number' && Number.isFinite(params.confidenceCap)) {
      this.confidenceCap = clampRange(params.confidenceCap, 0.65, 0.96);
    }
    if (typeof params.minHoldMs === 'number' && Number.isFinite(params.minHoldMs)) {
      this.minHoldMs = clampRange(params.minHoldMs, 1000, 300_000);
    }
    return this.getSweetSpotParams();
  }

  public getSweetSpotParams(): Required<SweetSpotHyperparams> {
    return {
      temperature: Number(this.temperature.toFixed(4)),
      plattA: Number(this.plattA.toFixed(4)),
      plattB: Number(this.plattB.toFixed(4)),
      l2Decay: Number(this.l2Decay.toFixed(6)),
      hysteresisEnterMargin: Number(this.hysteresisEnterMargin.toFixed(4)),
      hysteresisExitMargin: Number(this.hysteresisExitMargin.toFixed(4)),
      confidenceCap: Number(this.confidenceCap.toFixed(4)),
      minHoldMs: this.minHoldMs,
    };
  }

  /**
   * Prunes failedPatterns64, history, bitPenalties, and checkpointArchive to bounded caps
   * while retaining top-scoring checkpoints and representative worst historical failures.
   */
  public applyBoundedMemoryPruning(
    options: BoundedMemoryPruneOptions = {}
  ): BoundedMemoryPruneResult {
    const maxFailedPatterns = Math.max(4, Math.floor(options.maxFailedPatterns ?? 64));
    const maxHistory = Math.max(4, Math.floor(options.maxHistory ?? 30));
    const maxBitPenalties = Math.max(16, Math.floor(options.maxBitPenalties ?? 256));
    const maxCheckpoints = Math.max(4, Math.floor(options.maxCheckpoints ?? 24));

    const beforeCount =
      this.failedPatterns64.length +
      this.history.length +
      Object.keys(this.bitPenalties).length +
      this.checkpointArchive.length;

    // 1. Prune failedPatterns64: deduplicate by u64, preserve worst-severity + most-recent
    if (this.failedPatterns64.length > maxFailedPatterns) {
      const dedup = new Map<
        bigint,
        { u64: bigint; severity: number; timestampMs: number; residualError: number }
      >();
      for (const item of this.failedPatterns64) {
        const prev = dedup.get(item.u64);
        if (!prev || item.severity > prev.severity) {
          dedup.set(item.u64, {
            u64: item.u64,
            severity: Math.max(item.severity, prev?.severity ?? 0),
            timestampMs: Math.max(item.timestampMs, prev?.timestampMs ?? 0),
            residualError: Math.max(item.residualError, prev?.residualError ?? 0),
          });
        }
      }
      const unique = Array.from(dedup.values());
      const worstQuota = Math.ceil(maxFailedPatterns * 0.5);
      const worst = [...unique]
        .sort((a, b) => b.severity - a.severity || b.timestampMs - a.timestampMs)
        .slice(0, worstQuota);
      const keptSet = new Set<bigint>(worst.map((w) => w.u64));
      const recent = [...unique]
        .sort((a, b) => b.timestampMs - a.timestampMs)
        .filter((item) => !keptSet.has(item.u64))
        .slice(0, maxFailedPatterns - worst.length);
      this.failedPatterns64 = [...worst, ...recent];
    }

    // 2. Prune history: retain latest + top-scoring checkpoints + worst-error failures
    if (this.history.length > maxHistory) {
      const byStep = new Map<number, DeepReinforcementRecord>();
      for (const rec of this.history) {
        byStep.set(rec.step, rec);
      }
      const unique = Array.from(byStep.values());
      const latestQuota = Math.ceil(maxHistory * 0.4);
      const topQuota = Math.floor(maxHistory * 0.3);
      const worstQuota = Math.max(1, maxHistory - latestQuota - topQuota);

      const picked = new Map<number, DeepReinforcementRecord>();
      for (const rec of [...unique].sort((a, b) => b.step - a.step).slice(0, latestQuota)) {
        picked.set(rec.step, rec);
      }
      for (const rec of [...unique].sort(
        (a, b) => b.reinforcementScore - a.reinforcementScore || b.step - a.step
      )) {
        if (picked.size >= latestQuota + topQuota) break;
        picked.set(rec.step, rec);
      }
      for (const rec of [...unique].sort(
        (a, b) => b.residualError - a.residualError || b.step - a.step
      )) {
        if (picked.size >= latestQuota + topQuota + worstQuota) break;
        picked.set(rec.step, rec);
      }
      this.history = Array.from(picked.values())
        .sort((a, b) => b.step - a.step)
        .slice(0, maxHistory);
    }

    // 3. Prune bitPenalties: drop near-zero noise & keep strongest regime weights
    const entries = Object.entries(this.bitPenalties).filter(
      ([, v]) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) >= 0.005
    );
    if (entries.length > maxBitPenalties) {
      entries.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
      this.bitPenalties = Object.fromEntries(entries.slice(0, maxBitPenalties));
    } else if (entries.length !== Object.keys(this.bitPenalties).length) {
      this.bitPenalties = Object.fromEntries(entries);
    }

    // 4. Prune checkpointArchive: keep top-score checkpoints + worst-failure checkpoints
    if (this.checkpointArchive.length > maxCheckpoints) {
      const byStep = new Map(this.checkpointArchive.map((c) => [c.step, c]));
      const unique = Array.from(byStep.values());
      const topHalf = Math.ceil(maxCheckpoints * 0.5);
      const picked = new Map<number, (typeof unique)[number]>();
      for (const c of [...unique].sort((a, b) => b.score - a.score || b.step - a.step).slice(0, topHalf)) {
        picked.set(c.step, c);
      }
      for (const c of [...unique].sort(
        (a, b) => b.residualError - a.residualError || b.step - a.step
      )) {
        if (picked.size >= maxCheckpoints) break;
        picked.set(c.step, c);
      }
      this.checkpointArchive = Array.from(picked.values())
        .sort((a, b) => b.step - a.step)
        .slice(0, maxCheckpoints);
    }

    const afterCount =
      this.failedPatterns64.length +
      this.history.length +
      Object.keys(this.bitPenalties).length +
      this.checkpointArchive.length;

    return {
      failedPatternsKept: this.failedPatterns64.length,
      historyKept: this.history.length,
      bitPenaltiesKept: Object.keys(this.bitPenalties).length,
      checkpointsKept: this.checkpointArchive.length,
      prunedCount: Math.max(0, beforeCount - afterCount),
    };
  }

  public hydrateFromBinaryFrame(frame: BinaryVaultFrame | null | undefined): void {
    if (!frame) return;
    this.version = Math.max(this.version, frame.version);
    this.lastU64 = frame.word64;
    this.reinforcementScore = clampRange(frame.score, 0, 100);
    this.punishmentTotal = Math.max(0, frame.punishmentTotal);
    if (frame.weights.length >= 13) {
      const lead = this.swarmNodes[0];
      lead.rvolLayer = frame.weights.slice(0, 3);
      lead.contextLayer = frame.weights.slice(3, 6);
      lead.fusionLayer = frame.weights.slice(6, 10);
      lead.neuronGains = frame.weights.slice(10, 13) as [number, number, number];
      this.syncAndBuffSwarm(0.35);
    }
  }

  public exportBinarySaveParams() {
    const leader = this.swarmNodes.reduce((best, n) => (n.score >= best.score ? n : best), this.swarmNodes[0]);
    const rollbacks = this.swarmNodes.reduce((acc, n) => acc + n.rollbacks, 0);
    return {
      version: this.version,
      word64: this.lastU64,
      score: this.reinforcementScore,
      punishmentTotal: this.punishmentTotal,
      rollbacks,
      weights: [
        ...leader.rvolLayer,
        ...leader.contextLayer,
        ...leader.fusionLayer,
        ...leader.neuronGains,
      ],
    };
  }

  public exportState(): PersistedNextMovesState {
    const rollbacks = this.swarmNodes.reduce((acc, n) => acc + n.rollbacks, 0);
    return {
      steps: this.steps,
      version: this.version,
      reinforcementScore: this.reinforcementScore,
      punishmentTotal: this.punishmentTotal,
      perfectStreak: this.perfectStreak,
      lastPredicted01: this.lastPredicted01,
      stance: this.stance,
      convStance3: this.convStance3,
      lastStanceChangeMs: this.lastStanceChangeMs,
      streakErrors: this.streakErrors,
      rollbacks,
      lastHex64: BigInt.asUintN(64, this.lastU64).toString(16).padStart(16, '0'),
      bitPenalties: { ...this.bitPenalties },
      bitPenalty64: this.bitPenalty64.map((v) => Number(v.toFixed(4))),
      bitReward64: this.bitReward64.map((v) => Number(v.toFixed(4))),
      templateScores: { ...this.templateScores },
      sweetSpot: this.getSweetSpotParams(),
    };
  }

  public nudgeTemplatePreference(templateId: string, delta: number): Record<string, number> {
    const cur = this.templateScores[templateId] ?? 1.0;
    this.templateScores[templateId] = Number(clampRange(cur + delta, 0.2, 2.2).toFixed(4));
    return { ...this.templateScores };
  }

  private hammingDrag64(u64: bigint, maxDist = 12): number {
    let drag = 0;
    for (const pat of this.failedPatterns64) {
      const dist = hammingDistance64(u64, pat.u64);
      if (dist <= maxDist) {
        const proximity = (maxDist - dist + 1) / (maxDist + 1);
        drag += pat.severity * proximity * proximity;
      }
    }
    return Math.min(1.2, drag);
  }

  private bitNetBias64(u64: bigint): number {
    let net = 0;
    const one = BigInt(1);
    for (let b = 0; b < 64; b++) {
      if ((u64 >> BigInt(b)) & one) {
        net += this.bitReward64[b] - this.bitPenalty64[b];
      }
    }
    return clampRange(net * 0.04, -1.2, 1.2);
  }

  private syncAndBuffSwarm(buffRate = 0.08): void {
    if (this.swarmNodes.length < 2) return;
    const leader = this.swarmNodes.reduce(
      (best, cur) => (cur.score >= best.score ? cur : best),
      this.swarmNodes[0]
    );
    for (const node of this.swarmNodes) {
      if (node.nodeId === leader.nodeId) continue;
      for (let i = 0; i < 3; i++) {
        node.rvolLayer[i] += buffRate * (leader.rvolLayer[i] - node.rvolLayer[i]);
        node.contextLayer[i] += buffRate * (leader.contextLayer[i] - node.contextLayer[i]);
        node.neuronGains[i] += buffRate * (leader.neuronGains[i] - node.neuronGains[i]);
      }
      for (let i = 0; i < 4; i++) {
        node.fusionLayer[i] += buffRate * (leader.fusionLayer[i] - node.fusionLayer[i]);
      }
    }
  }

  private forward(x: number[], penaltyDrag = 0): { hidden: number[]; output: number } {
    const hidden: number[] = [];
    for (let h = 0; h < this.hiddenDim; h++) {
      let sum = this.b1[h];
      for (let i = 0; i < this.inputDim; i++) {
        sum += this.w1[h][i] * x[i];
      }
      hidden.push(Math.tanh(sum));
    }

    let rawLogit = this.b2 - penaltyDrag;
    for (let h = 0; h < this.hiddenDim; h++) {
      rawLogit += this.w2[h] * hidden[h];
    }
    const scaledLogit = (this.plattA * rawLogit) / Math.max(0.5, this.temperature) + this.plattB;
    const rawProb = sigmoid(scaledLogit);
    const floor = 1 - this.confidenceCap;
    return { hidden, output: clampRange(rawProb, floor, this.confidenceCap) };
  }

  private backpropStep(x: number[], target: number, penaltyDrag = 0): number {
    const { hidden, output } = this.forward(x, penaltyDrag);
    const err = output - target;
    const decayFactor = 1 - Math.min(0.05, this.lr * this.l2Decay);

    for (let h = 0; h < this.hiddenDim; h++) {
      const gradW2 = err * hidden[h];
      const delta2 = -this.lr * gradW2;
      const beta2 = this.vw2[h] * delta2 < 0 ? 0.25 : this.momentum;
      this.vw2[h] = beta2 * this.vw2[h] + delta2;
      this.w2[h] = clampRange(this.w2[h] * decayFactor + this.vw2[h], -3, 3);
    }
    this.b2 = clampRange(this.b2 - this.lr * err, -3, 3);

    for (let h = 0; h < this.hiddenDim; h++) {
      const dHidden = err * this.w2[h] * (1 - hidden[h] * hidden[h]);
      for (let i = 0; i < this.inputDim; i++) {
        const gradW1 = dHidden * x[i];
        const delta1 = -this.lr * gradW1;
        const beta1 = this.vw1[h][i] * delta1 < 0 ? 0.25 : this.momentum;
        this.vw1[h][i] = beta1 * this.vw1[h][i] + delta1;
        this.w1[h][i] = clampRange(this.w1[h][i] * decayFactor + this.vw1[h][i], -3, 3);
      }
      this.b1[h] = clampRange(this.b1[h] - this.lr * dHidden, -3, 3);
    }

    return output;
  }

  private updateStanceWithHysteresis(
    prob: number,
    leadVelocity: number,
    leadAcceleration: number,
    timestampMs: number
  ): { stance: AdaptiveStance; convStance3: -1 | 0 | 1 } {
    if (this.lastStanceChangeMs === 0) {
      this.lastStanceChangeMs = timestampMs;
    }

    const enterThreshold = clampRange(0.5 + this.hysteresisEnterMargin, 0.55, 0.9);
    const exitThreshold = clampRange(0.5 - this.hysteresisExitMargin, 0.15, 0.45);
    const shockOverride = Math.abs(leadVelocity) > 0.52 && Math.abs(leadAcceleration) > 0.32;
    const holdElapsed = timestampMs - this.lastStanceChangeMs >= this.minHoldMs;

    if (shockOverride || holdElapsed) {
      if (this.stance !== 'ALERT' && prob >= enterThreshold) {
        this.stance = 'ALERT';
        this.lastStanceChangeMs = timestampMs;
      } else if (this.stance === 'ALERT' && prob <= exitThreshold) {
        this.stance = 'HOLD';
        this.lastStanceChangeMs = timestampMs;
      }
    }

    // 3-way hysteresis deadband (-1 / 0 / +1) scaled by sweet-spot hysteresis margin
    const enter3 = Math.max(0.08, this.hysteresisEnterMargin * 0.85);
    const exit3 = Math.max(0.025, this.hysteresisEnterMargin * 0.25);
    if (this.convStance3 === 0) {
      if (leadVelocity >= enter3) this.convStance3 = 1;
      else if (leadVelocity <= -enter3) this.convStance3 = -1;
    } else if (this.convStance3 === 1) {
      if (leadVelocity < -enter3) this.convStance3 = -1;
      else if (leadVelocity < exit3) this.convStance3 = 0;
    } else if (this.convStance3 === -1) {
      if (leadVelocity > enter3) this.convStance3 = 1;
      else if (leadVelocity > -exit3) this.convStance3 = 0;
    }

    return { stance: this.stance, convStance3: this.convStance3 };
  }

  public forceSwarmFailStreakForTest(failCount = 8): void {
    for (const node of this.swarmNodes) {
      node.recent8Outcomes = Array(Math.min(7, failCount)).fill(false);
    }
  }

  public step(input: DeepStepInput): DeepReinforcementRecord {
    this.steps += 1;
    this.version += 1;

    const rvolNorm = clamp01(input.rvolNorm);
    const tickVelocityNorm = clamp01(input.tickVelocityNorm);
    const bookVacuumNorm = clamp01(input.bookVacuumNorm);
    const macroHorizonNorm = clamp01(input.macroHorizonNorm);
    const newsIntensity = clamp01(input.newsIntensity);
    const momentumEnergy = clamp01(input.momentumEnergy);
    const target = clamp01(input.realizedTarget01);

    const curBase: [number, number, number] = [momentumEnergy, rvolNorm, newsIntensity];
    const vel: [number, number, number] = this.prevBase
      ? [curBase[0] - this.prevBase[0], curBase[1] - this.prevBase[1], curBase[2] - this.prevBase[2]]
      : [0, 0, 0];
    const acc: [number, number, number] = this.prevVel
      ? [vel[0] - this.prevVel[0], vel[1] - this.prevVel[1], vel[2] - this.prevVel[2]]
      : [0, 0, 0];

    this.prevBase = curBase;
    this.prevVel = vel;

    const leadVelocity = clampRange((vel[0] + vel[1] + vel[2] * 0.5) * 0.5, -1, 1);
    const leadAcceleration = clampRange((acc[0] + acc[1]) * 0.5, -1, 1);

    const x = [
      rvolNorm,
      tickVelocityNorm,
      bookVacuumNorm,
      macroHorizonNorm,
      newsIntensity,
      momentumEnergy,
      clamp01((leadVelocity + 1) * 0.5),
      clamp01((leadAcceleration + 1) * 0.5),
    ];

    const rvolRaw = input.rvolRaw ?? rvolNorm * 4.0;
    const zScoreRaw = input.zScoreRaw ?? (momentumEnergy - 0.25) * 4.0;
    const slopePctRaw = input.slopePctRaw ?? 0;
    const tierBitIndex = input.tierBitIndex ?? 2;

    const pre24 = encode24BitAnticipatoryState({
      level01: momentumEnergy,
      leadVelocity,
      leadAcceleration,
      rvol: rvolRaw,
      newsPressure: newsIntensity,
      score01: this.reinforcementScore / 100,
    });

    const pre32 = encode32BitState({
      rvol: rvolRaw,
      zScore: zScoreRaw,
      slopePct: slopePctRaw,
      newsPressure: newsIntensity,
      priorPredPlusPenalty: this.lastPredicted01 + Math.min(0.4, this.punishmentTotal / 100),
      tierBitIndex,
    });

    const leaderNode = this.swarmNodes[0];
    const pre64 = encode64BitState({
      tierIdx: tierBitIndex,
      graphLevel01: momentumEnergy,
      momentum: leadVelocity,
      rvol: rvolRaw,
      newsPressure: newsIntensity,
      version: this.version,
      score100: this.reinforcementScore,
      failStreak: this.streakErrors,
      layerSummaryWeights: leaderNode.fusionLayer,
      layerGains: [...leaderNode.neuronGains, 1.0],
    });

    const hDrag = this.hammingDrag64(pre64.u64);
    const bitBias = this.bitNetBias64(pre64.u64);
    const regimePenaltyDrag = clampRange(
      (this.bitPenalties[pre32.regimeKey] ?? 0) +
        (this.bitPenalties[`m24_${pre24.mask24Int}`] ?? 0) * 0.4 +
        hDrag -
        bitBias,
      -0.8,
      1.2
    );

    // 1. Pre-Prediction Neural + Swarm Ensemble (temperature & confidence-cap calibrated)
    const rawForward = this.forward(x, regimePenaltyDrag).output;
    const rIn: [number, number, number] = [rvolNorm, clampRange(zScoreRaw / 4, -1, 1), 1.0];
    const cIn: [number, number, number] = [newsIntensity, clampRange(slopePctRaw / 5, -1, 1), 1.0];
    const swarmPreds = this.swarmNodes.map((n) =>
      n.forward(rIn, cIn, hDrag * 0.5, this.temperature).pred01
    );
    const swarmAvgPred = swarmPreds.reduce((a, b) => a + b, 0) / swarmPreds.length;

    const floorCap = 1 - this.confidenceCap;
    const blendedPred = clampRange(
      rawForward * 0.65 + swarmAvgPred * 0.35,
      floorCap,
      this.confidenceCap
    );
    const preSnap = encodeBinaryState(blendedPred, 12);
    const initialPred = clampRange(preSnap.normalized, floorCap, this.confidenceCap);
    const initialError = Math.abs(initialPred - target);
    this.lastPredicted01 = initialPred;

    // 2. Hysteresis Stance Lock
    const { stance: activeStance, convStance3 } = this.updateStanceWithHysteresis(
      initialPred,
      leadVelocity,
      leadAcceleration,
      input.timestampMs
    );

    // 3. Post-Prediction Comparison & Score-Subtraction + 64-Bit Ledger
    const postSnap = encodeBinaryState(target, 12);
    const post32 = encode32BitState({
      rvol: rvolRaw,
      zScore: zScoreRaw,
      slopePct: slopePctRaw,
      newsPressure: newsIntensity,
      priorPredPlusPenalty: target,
      tierBitIndex,
    });

    const { xorMask, bitMismatches } = computeBinaryXorDiff(preSnap.binary, postSnap.binary);
    const diff32 = computeBinaryXorDiff(pre32.binary32, post32.binary32);

    let punishmentSubtracted = 0;
    const withinThreshold = initialError <= TINY_ERROR_THRESHOLD;
    let shockMode = false;

    if (!withinThreshold) {
      this.streakErrors += 1;
      shockMode = this.streakErrors >= 2 || initialError > 0.25;
      const shockMult = shockMode ? 2.0 : 1.0;

      const excess = initialError - TINY_ERROR_THRESHOLD;
      punishmentSubtracted = Number(Math.min(18.0, excess * 28.0 * shockMult).toFixed(3));
      this.reinforcementScore = Math.max(
        0,
        Number((this.reinforcementScore - punishmentSubtracted).toFixed(3))
      );
      this.punishmentTotal = Number((this.punishmentTotal + punishmentSubtracted).toFixed(3));
      this.perfectStreak = 0;

      this.failedPatterns64.push({
        u64: pre64.u64,
        severity: Math.min(0.85, excess * 1.5),
        timestampMs: input.timestampMs,
        residualError: initialError,
      });
      const oneBit = BigInt(1);
      for (let b = 0; b < 64; b++) {
        if ((pre64.u64 >> BigInt(b)) & oneBit) {
          this.bitPenalty64[b] = Math.min(4.0, this.bitPenalty64[b] + Math.min(0.18, excess * 0.4));
        }
      }

      const prevDrag = this.bitPenalties[pre32.regimeKey] ?? 0;
      const sign = initialPred > target ? 1 : -1;
      this.bitPenalties[pre32.regimeKey] = Number(
        clampRange(prevDrag + sign * Math.min(0.18, excess * 0.4 * shockMult), -0.6, 0.75).toFixed(4)
      );
      const prev24 = this.bitPenalties[`m24_${pre24.mask24Int}`] ?? 0;
      this.bitPenalties[`m24_${pre24.mask24Int}`] = Number(
        clampRange(prev24 + Math.min(0.15, excess * 0.35 * shockMult), 0, 0.9).toFixed(4)
      );

      if (input.selectedTemplateId) {
        const curTpl = this.templateScores[input.selectedTemplateId] ?? 1.0;
        this.templateScores[input.selectedTemplateId] = Math.max(
          0.2,
          Number((curTpl - Math.min(0.28, excess * 0.8 * shockMult)).toFixed(4))
        );
      }

      this.lr = Math.min(0.68, Math.max(0.24, (0.24 + excess * 0.65) * (shockMode ? 1.45 : 1.0)));
    } else {
      this.streakErrors = 0;
      this.perfectStreak += 1;
      this.reinforcementScore = Math.min(
        100,
        Number((this.reinforcementScore + 0.45).toFixed(3))
      );
      const oneBit = BigInt(1);
      for (let b = 0; b < 64; b++) {
        if ((pre64.u64 >> BigInt(b)) & oneBit) {
          this.bitReward64[b] = Math.min(4.0, this.bitReward64[b] + 0.04);
        }
      }
      if (this.bitPenalties[pre32.regimeKey]) {
        this.bitPenalties[pre32.regimeKey] = Number((this.bitPenalties[pre32.regimeKey] * 0.78).toFixed(4));
      }
      if (this.bitPenalties[`m24_${pre24.mask24Int}`]) {
        this.bitPenalties[`m24_${pre24.mask24Int}`] = Number(
          (this.bitPenalties[`m24_${pre24.mask24Int}`] * 0.75).toFixed(4)
        );
      }
      if (input.selectedTemplateId) {
        const curTpl = this.templateScores[input.selectedTemplateId] ?? 1.0;
        this.templateScores[input.selectedTemplateId] = Math.min(
          2.2,
          Number((curTpl + 0.05).toFixed(4))
        );
      }
      this.lr = Math.max(0.14, this.lr * 0.95);
    }

    // 4. Swarm Multi-Layer Node Updates, Peer Buffing & 8-Fail Rollback Check
    let swarmRolledBack = false;
    for (const node of this.swarmNodes) {
      const nRes = node.adaptAndCheck8FailRollback({
        rIn,
        cIn,
        target01: target,
        u64: pre64.u64,
        penaltyDrag: hDrag * 0.5,
        tolerance: TINY_ERROR_THRESHOLD,
        temperature: this.temperature,
        l2Decay: this.l2Decay,
      });
      if (nRes.rolledBack) {
        swarmRolledBack = true;
      }
    }
    this.syncAndBuffSwarm(0.08);

    // 5. Continuous Deep Reinforcement Tightening (using the same fused drag used in forward prediction)
    const activeDrag = clampRange(
      (this.bitPenalties[pre32.regimeKey] ?? 0) +
        (this.bitPenalties[`m24_${pre24.mask24Int}`] ?? 0) * 0.4 +
        hDrag -
        bitBias,
      -0.8,
      1.2
    );
    const maxInner = shockMode ? 26 : 16;
    let innerTighteningSteps = 0;
    let currentPred = this.backpropStep(x, target, activeDrag);
    innerTighteningSteps += 1;

    while (
      Math.abs(currentPred - target) > TINY_ERROR_THRESHOLD * 0.7 &&
      innerTighteningSteps < maxInner
    ) {
      currentPred = this.backpropStep(x, target, activeDrag);
      innerTighteningSteps += 1;
    }

    const post64 = encode64BitState({
      tierIdx: tierBitIndex,
      graphLevel01: momentumEnergy,
      momentum: leadVelocity,
      rvol: rvolRaw,
      newsPressure: newsIntensity,
      version: this.version,
      score100: this.reinforcementScore,
      failStreak: this.streakErrors,
      layerSummaryWeights: leaderNode.fusionLayer,
      layerGains: [...leaderNode.neuronGains, 1.0],
    });
    this.lastU64 = post64.u64;

    const xorChangedBits64 = hammingDistance64(pre64.u64, post64.u64);
    const totalRollbacks = this.swarmNodes.reduce((acc, n) => acc + n.rollbacks, 0);
    const swarmAvgScore = Number(
      (this.swarmNodes.reduce((acc, n) => acc + n.score, 0) / this.swarmNodes.length).toFixed(2)
    );

    const featureWeights = x.map((_, idx) => {
      let mag = 0;
      for (let h = 0; h < this.hiddenDim; h++) {
        mag += Math.abs(this.w1[h][idx] * this.w2[h]);
      }
      return Number(mag.toFixed(3));
    });
    const wSum = featureWeights.reduce((a, b) => a + b, 0) || 1;
    const normalizedWeights = featureWeights.map((w) => Number((w / wSum).toFixed(4)));

    const binaryTarget = target > 0.5 ? 1 : 0;
    const stepBrier = (initialPred - binaryTarget) * (initialPred - binaryTarget);
    this.brierSum += stepBrier;
    this.brierCount += 1;
    this.ecePairs.push({ p: initialPred, y: binaryTarget });
    if (this.ecePairs.length > 100) {
      this.ecePairs.shift();
    }
    const runningBrier = Number((this.brierSum / Math.max(1, this.brierCount)).toFixed(4));
    const runningEce = computeOnlineEce(this.ecePairs, 10);
    const activeSweetSpot = this.getSweetSpotParams();

    const record: DeepReinforcementRecord = {
      step: this.steps,
      timestampMs: input.timestampMs,
      preBinary: preSnap.binary,
      postBinary: postSnap.binary,
      xorMask,
      bitMismatches,
      preBinary24: pre24.binary24,
      grouped24: pre24.grouped24,
      preBinary32: pre32.binary32,
      postBinary32: post32.binary32,
      grouped32: pre32.grouped32,
      bitMismatches32: diff32.bitMismatches,
      preBinary64: pre64.bits64,
      postBinary64: post64.bits64,
      hex64: post64.hex64,
      grouped64: post64.grouped64,
      xorChangedBits64,
      hammingDrag: Number(hDrag.toFixed(4)),
      bitNetBias: Number(bitBias.toFixed(4)),
      predicted01: Number(initialPred.toFixed(4)),
      realized01: Number(target.toFixed(4)),
      residualError: Number(initialError.toFixed(4)),
      withinThreshold,
      punishmentSubtracted,
      punishmentTotal: this.punishmentTotal,
      reinforcementScore: this.reinforcementScore,
      innerTighteningSteps,
      leadVelocity: Number(leadVelocity.toFixed(4)),
      leadAcceleration: Number(leadAcceleration.toFixed(4)),
      stance: activeStance,
      convStance3,
      shockMode: shockMode || swarmRolledBack,
      streakErrors: this.streakErrors,
      rollbacks: totalRollbacks,
      swarmAvgScore,
      swarmNodes: this.swarmNodes.map((n) => ({
        nodeId: n.nodeId,
        role: n.role,
        version: n.version,
        score: Number(n.score.toFixed(2)),
        punishmentTotal: Number(n.punishmentTotal.toFixed(2)),
        rollbacks: n.rollbacks,
        failStreak: n.getFailStreak(),
        pred01: Number(n.lastPred01.toFixed(4)),
      })),
      lastStanceChangeMs: this.lastStanceChangeMs,
      featureWeights: normalizedWeights,
      templateScores: { ...this.templateScores },
      bitPenaltyDrag: Number(activeDrag.toFixed(4)),
      brierScore: runningBrier,
      ece: runningEce,
      sweetSpot: activeSweetSpot,
    };

    if (this.reinforcementScore >= 90 || !withinThreshold) {
      this.checkpointArchive.push({
        step: this.steps,
        version: this.version,
        score: this.reinforcementScore,
        hex64: post64.hex64,
        residualError: Number(initialError.toFixed(4)),
        kind: withinThreshold ? 'TOP' : 'WORST_FAILURE',
      });
    }

    this.latestRecord = record;
    this.history.unshift(record);
    if (
      this.history.length > 30 ||
      this.failedPatterns64.length > 64 ||
      Object.keys(this.bitPenalties).length > 256 ||
      this.checkpointArchive.length > 24
    ) {
      this.applyBoundedMemoryPruning();
    }
    return record;
  }

  public getState() {
    return {
      steps: this.steps,
      version: this.version,
      reinforcementScore: this.reinforcementScore,
      punishmentTotal: this.punishmentTotal,
      perfectStreak: this.perfectStreak,
      stance: this.stance,
      convStance3: this.convStance3,
      streakErrors: this.streakErrors,
      rollbacks: this.swarmNodes.reduce((acc, n) => acc + n.rollbacks, 0),
      lastHex64: BigInt.asUintN(64, this.lastU64).toString(16).padStart(16, '0'),
      sweetSpot: this.getSweetSpotParams(),
      failedPatternsCount: this.failedPatterns64.length,
      checkpoints: this.checkpointArchive,
      latest: this.latestRecord,
      history: this.history,
    };
  }
}
