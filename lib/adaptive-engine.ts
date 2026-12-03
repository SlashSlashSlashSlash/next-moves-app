export const NO_TX_MODE = true as const;

export function assertNoExecution(): true {
  if (!NO_TX_MODE) {
    throw new Error('Execution layer is permanently locked off.');
  }
  return true;
}

export type RegimeLabel = 'QUIET' | 'ACCUMULATION' | 'BREAKOUT_DRIFT' | 'VOLATILITY_SURGE';

export interface AdaptiveFeatureWeights {
  volumeZ: number;
  rvol: number;
  bookImbalance: number;
  tpsVelocity: number;
}

export interface GraphNodeState {
  id: 'orderFlow' | 'liquidityVacuum' | 'rvolImpulse' | 'crossAsset';
  label: string;
  activation: number; // 0..1
  weight: number;
}

export interface GraphEdgeState {
  from: GraphNodeState['id'];
  to: GraphNodeState['id'];
  coupling: number; // 0..1
}

export interface GhostSignal {
  id: string;
  symbol: string;
  timestampMs: number;
  entryPrice: number;
  side: 'BUY_AGGRESSOR' | 'SELL_AGGRESSOR';
  zScore: number;
  features: {
    volumeZ: number;
    rvol: number;
    bookImbalance: number;
    tpsVelocity: number;
  };
  outcome5s: 'PENDING' | 'CONFIRMED' | 'FALSE_ALARM';
  outcome30s: 'PENDING' | 'CONFIRMED' | 'FALSE_ALARM';
  delta5sPct: number | null;
  delta30sPct: number | null;
  weightAdjustmentApplied: boolean;
}

export interface TickInput {
  symbol: string;
  qty: number;
  price: number;
  isBuyerMaker: boolean;
  exchangeTimeMs: number;
}

export interface DepthSnapshotInput {
  bidVolumeTop10: number;
  askVolumeTop10: number;
  canceledRatio?: number;
}

export interface AdaptiveTelemetrySnapshot {
  noTxMode: true;
  symbol: string;
  totalTicks: number;
  alpha: number;
  meanVol: number;
  stdDevVol: number;
  threshold32: number;
  zScore: number;
  tps: number;
  delta1s: number;
  cvd: number;
  rvol: number;
  bookImbalance: number; // -1 (ask heavy) to +1 (bid heavy)
  liquidityVacuum: number; // 0..1
  regime: RegimeLabel;
  regimeShifts: number;
  marketScore: number; // S_mkt in [0, 1]
  weights: AdaptiveFeatureWeights;
  graphNodes: GraphNodeState[];
  graphEdges: GraphEdgeState[];
  ghostSignals: GhostSignal[];
  ghostAccuracyPct: number;
  latestAnomaly: {
    triggered: boolean;
    side: 'BUY_AGGRESSOR' | 'SELL_AGGRESSOR';
    zScore: number;
    price: number;
    qty: number;
    timestampMs: number;
  } | null;
}

export function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

export class AdaptiveMicrostructureEngine {
  public readonly noTxMode = NO_TX_MODE;

  private symbol = 'BTCUSDT';
  private alpha = 0.015;
  private meanVol = 0.05;
  private varVol = 0.01;

  private ewmaTps = 4;
  private varTps = 4;
  private ewmaSecVol = 0.4;

  private totalTicks = 0;
  private regimeShifts = 0;
  private lastSignalTimeMs = 0;
  private currentSec = 0;
  private ticksInCurrentSec = 0;
  private volInCurrentSec = 0;
  private lastCompletedSecVol = 0;
  private deltaInCurrentSec = 0;
  private cvd = 0;

  // Page-Hinkley concept drift detector state
  private phCumulative = 0;
  private phMin = 0;
  private readonly phDelta = 0.25;
  private readonly phLambda = 8.0;

  // Order book microstructure (@depth@100ms)
  private bookImbalance = 0; // -1..+1
  private liquidityVacuum = 0; // 0..1
  private prevTotalDepth = 0;

  // Cross-asset reference momentum (0..1)
  private crossAssetCorrelation = 0.42;

  // Online contextual bandit feature weights (sum normalized to 1)
  private weights: AdaptiveFeatureWeights = {
    volumeZ: 0.36,
    rvol: 0.28,
    bookImbalance: 0.22,
    tpsVelocity: 0.14,
  };

  private ghostSignals: GhostSignal[] = [];
  private latestSnapshot: AdaptiveTelemetrySnapshot;

  constructor(initialSymbol = 'BTCUSDT') {
    assertNoExecution();
    this.symbol = initialSymbol;
    this.latestSnapshot = this.buildSnapshot(0, 1.0, null);
  }

  public resetForSymbol(symbol: string): void {
    this.symbol = symbol;
    this.alpha = 0.015;
    this.meanVol = symbol === 'BTCUSDT' ? 0.04 : symbol === 'ETHUSDT' ? 0.45 : 2.5;
    this.varVol = this.meanVol * this.meanVol * 2;
    this.ewmaTps = 4;
    this.varTps = 4;
    this.ewmaSecVol = this.meanVol * 8;
    this.totalTicks = 0;
    this.currentSec = 0;
    this.ticksInCurrentSec = 0;
    this.volInCurrentSec = 0;
    this.lastCompletedSecVol = 0;
    this.deltaInCurrentSec = 0;
    this.cvd = 0;
    this.phCumulative = 0;
    this.phMin = 0;
    this.bookImbalance = 0;
    this.liquidityVacuum = 0;
    this.prevTotalDepth = 0;
    this.ghostSignals = [];
    this.latestSnapshot = this.buildSnapshot(0, 1.0, null);
  }

  public updateDepth(depth: DepthSnapshotInput): void {
    assertNoExecution();
    const total = depth.bidVolumeTop10 + depth.askVolumeTop10;
    if (total > 0) {
      this.bookImbalance = (depth.bidVolumeTop10 - depth.askVolumeTop10) / total;
      if (this.prevTotalDepth > 0) {
        const dropRatio = Math.max(0, (this.prevTotalDepth - total) / this.prevTotalDepth);
        this.liquidityVacuum = clamp01(0.7 * this.liquidityVacuum + 0.3 * Math.min(1, dropRatio * 3.5));
      }
      this.prevTotalDepth = 0.85 * this.prevTotalDepth + 0.15 * total || total;
    }
    if (typeof depth.canceledRatio === 'number') {
      this.liquidityVacuum = clamp01(0.6 * this.liquidityVacuum + 0.4 * depth.canceledRatio);
    }
    this.latestSnapshot = this.buildSnapshot(
      this.latestSnapshot.zScore,
      this.latestSnapshot.rvol,
      this.latestSnapshot.latestAnomaly
    );
  }

  public setCrossAssetCoupling(val: number): void {
    this.crossAssetCorrelation = clamp01(val);
  }

  public updateTick(input: TickInput): AdaptiveTelemetrySnapshot {
    assertNoExecution();
    const { qty, price, isBuyerMaker, exchangeTimeMs } = input;
    this.totalTicks += 1;

    const sec = Math.floor(exchangeTimeMs / 1000);
    if (sec !== this.currentSec) {
      if (this.currentSec !== 0) {
        // Update 1-second EWMA baseline for TPS and RVOL
        const tpsDiff = this.ticksInCurrentSec - this.ewmaTps;
        this.ewmaTps += 0.08 * tpsDiff;
        this.varTps = 0.92 * (this.varTps + 0.08 * tpsDiff * tpsDiff);
        this.ewmaSecVol = 0.94 * this.ewmaSecVol + 0.06 * this.volInCurrentSec;
        this.lastCompletedSecVol = this.volInCurrentSec;
      }
      this.currentSec = sec;
      this.ticksInCurrentSec = 0;
      this.volInCurrentSec = 0;
      this.deltaInCurrentSec = 0;
    }

    this.ticksInCurrentSec += 1;
    this.volInCurrentSec += qty;
    const signedQty = isBuyerMaker ? -qty : qty;
    this.deltaInCurrentSec += signedQty;
    this.cvd += signedQty;

    // 1. Welford + EWMA online statistics in O(1)
    const stdDevVol = Math.sqrt(Math.max(this.varVol, 1e-9));
    const zScore = (qty - this.meanVol) / stdDevVol;

    const diff = qty - this.meanVol;
    this.meanVol += this.alpha * diff;
    this.varVol = (1 - this.alpha) * (this.varVol + this.alpha * diff * diff);

    // 2. Page-Hinkley concept drift detector on normalized absolute Z
    const absZ = Math.abs(zScore);
    this.phCumulative += absZ - 1.0 - this.phDelta;
    if (this.phCumulative < this.phMin) {
      this.phMin = this.phCumulative;
    }
    if (this.phCumulative - this.phMin > this.phLambda) {
      this.regimeShifts += 1;
      this.phCumulative = 0;
      this.phMin = 0;
      this.alpha = Math.min(0.08, this.alpha * 1.25);
    } else if (absZ > 4.0) {
      this.alpha = Math.min(0.08, this.alpha * 1.05);
      this.regimeShifts += 1;
    } else {
      this.alpha = Math.max(0.01, this.alpha * 0.999);
    }

    // 3. TPS velocity Z-score & Rolling RVOL (smoothed across partial 1s boundary and first-second warmup)
    const stdTps = Math.sqrt(Math.max(this.varTps, 1.0));
    const tpsZ = (this.ticksInCurrentSec - this.ewmaTps) / stdTps;
    const secElapsedFrac = Math.min(0.95, Math.max(0.05, (exchangeTimeMs % 1000) / 1000));
    const blendedSecVol = Math.max(
      this.volInCurrentSec,
      this.lastCompletedSecVol * (1 - secElapsedFrac) + this.volInCurrentSec
    );
    const rvol =
      this.lastCompletedSecVol === 0 && this.volInCurrentSec < this.ewmaSecVol * 0.5
        ? Math.max(0.25, Math.min(3.5, qty / Math.max(this.meanVol, 1e-6)))
        : this.ewmaSecVol > 1e-9
          ? blendedSecVol / this.ewmaSecVol
          : 1.0;

    // 4. Evaluate pending Ghost Outcomes (Shadow Scoring at T0+5s & T0+30s)
    this.evaluateGhostOutcomes(price, exchangeTimeMs);

    // 5. Check adaptive 3.2-sigma anomaly trigger (non-trading shadow signal)
    const isAnomaly = zScore > 3.2 && exchangeTimeMs - this.lastSignalTimeMs > 1500;
    const side: 'BUY_AGGRESSOR' | 'SELL_AGGRESSOR' = isBuyerMaker ? 'SELL_AGGRESSOR' : 'BUY_AGGRESSOR';

    let latestAnomaly: AdaptiveTelemetrySnapshot['latestAnomaly'] = null;
    if (isAnomaly) {
      this.lastSignalTimeMs = exchangeTimeMs;
      latestAnomaly = {
        triggered: true,
        side,
        zScore,
        price,
        qty,
        timestampMs: exchangeTimeMs,
      };

      const ghost: GhostSignal = {
        id: `${exchangeTimeMs}-${this.totalTicks}`,
        symbol: this.symbol,
        timestampMs: exchangeTimeMs,
        entryPrice: price,
        side,
        zScore,
        features: {
          volumeZ: clamp01(zScore / 6.0),
          rvol: clamp01((rvol - 0.8) / 4.0),
          bookImbalance: clamp01(Math.abs(this.bookImbalance) * 0.7 + this.liquidityVacuum * 0.3),
          tpsVelocity: clamp01(tpsZ / 5.0),
        },
        outcome5s: 'PENDING',
        outcome30s: 'PENDING',
        delta5sPct: null,
        delta30sPct: null,
        weightAdjustmentApplied: false,
      };
      this.ghostSignals = [ghost, ...this.ghostSignals].slice(0, 24);
    }

    this.latestSnapshot = this.buildSnapshot(zScore, rvol, latestAnomaly, tpsZ);
    return this.latestSnapshot;
  }

  private evaluateGhostOutcomes(currentPrice: number, nowMs: number): void {
    let weightsDirty = false;
    const lr = 0.04;

    for (const signal of this.ghostSignals) {
      const elapsed = nowMs - signal.timestampMs;
      const pctMove = ((currentPrice - signal.entryPrice) / Math.max(signal.entryPrice, 1e-9)) * 100;
      const expectedDir = signal.side === 'BUY_AGGRESSOR' ? 1 : -1;
      const directionalHit = pctMove * expectedDir > 0.005 || Math.abs(pctMove) > 0.025;

      if (signal.outcome5s === 'PENDING' && elapsed >= 5000) {
        signal.delta5sPct = pctMove;
        signal.outcome5s = directionalHit ? 'CONFIRMED' : 'FALSE_ALARM';

        if (!signal.weightAdjustmentApplied) {
          const reward = directionalHit ? 1 : -1;
          this.weights.volumeZ = Math.max(0.08, this.weights.volumeZ + lr * reward * signal.features.volumeZ);
          this.weights.rvol = Math.max(0.08, this.weights.rvol + lr * reward * signal.features.rvol);
          this.weights.bookImbalance = Math.max(
            0.08,
            this.weights.bookImbalance + lr * reward * signal.features.bookImbalance
          );
          this.weights.tpsVelocity = Math.max(
            0.08,
            this.weights.tpsVelocity + lr * reward * signal.features.tpsVelocity
          );
          signal.weightAdjustmentApplied = true;
          weightsDirty = true;
        }
      }

      if (signal.outcome30s === 'PENDING' && elapsed >= 30000) {
        signal.delta30sPct = pctMove;
        signal.outcome30s = directionalHit ? 'CONFIRMED' : 'FALSE_ALARM';
      }
    }

    if (weightsDirty) {
      const sum =
        this.weights.volumeZ +
        this.weights.rvol +
        this.weights.bookImbalance +
        this.weights.tpsVelocity;
      this.weights = {
        volumeZ: this.weights.volumeZ / sum,
        rvol: this.weights.rvol / sum,
        bookImbalance: this.weights.bookImbalance / sum,
        tpsVelocity: this.weights.tpsVelocity / sum,
      };
    }
  }

  private classifyRegime(zScore: number, rvol: number): RegimeLabel {
    if (Math.abs(zScore) > 3.2 || rvol > 3.2) return 'VOLATILITY_SURGE';
    if (this.liquidityVacuum > 0.45 || Math.abs(this.bookImbalance) > 0.35) return 'BREAKOUT_DRIFT';
    if (rvol > 1.4 || this.ticksInCurrentSec > this.ewmaTps * 1.3) return 'ACCUMULATION';
    return 'QUIET';
  }

  private buildSnapshot(
    zScore: number,
    rvol: number,
    latestAnomaly: AdaptiveTelemetrySnapshot['latestAnomaly'],
    tpsZ = 0
  ): AdaptiveTelemetrySnapshot {
    const stdDevVol = Math.sqrt(Math.max(this.varVol, 1e-9));
    const fVol = clamp01(Math.max(0, zScore) / 5.0);
    const fRvol = clamp01(Math.max(0, rvol - 0.7) / 3.5);
    const fBook = clamp01(Math.abs(this.bookImbalance) * 0.65 + this.liquidityVacuum * 0.35);
    const fTps = clamp01(Math.max(0, tpsZ) / 4.5);

    const rawMarketScore =
      this.weights.volumeZ * fVol +
      this.weights.rvol * fRvol +
      this.weights.bookImbalance * fBook +
      this.weights.tpsVelocity * fTps;

    // Incorporate cross-asset coupling boost without saturating quietly
    const marketScore = clamp01(rawMarketScore * (0.85 + 0.3 * this.crossAssetCorrelation));

    const evaluated = this.ghostSignals.filter((s) => s.outcome5s !== 'PENDING');
    const confirmed = evaluated.filter((s) => s.outcome5s === 'CONFIRMED');
    const ghostAccuracyPct =
      evaluated.length > 0 ? Math.round((confirmed.length / evaluated.length) * 100) : 0;

    const graphNodes: GraphNodeState[] = [
      { id: 'orderFlow', label: 'Order Flow Aggressor', activation: fVol, weight: this.weights.volumeZ },
      {
        id: 'liquidityVacuum',
        label: 'Liquidity Vacuum',
        activation: fBook,
        weight: this.weights.bookImbalance,
      },
      { id: 'rvolImpulse', label: 'RVOL Impulse', activation: fRvol, weight: this.weights.rvol },
      {
        id: 'crossAsset',
        label: 'Cross-Asset Momentum',
        activation: clamp01(0.5 * fTps + 0.5 * this.crossAssetCorrelation),
        weight: this.weights.tpsVelocity,
      },
    ];

    const graphEdges: GraphEdgeState[] = [
      { from: 'liquidityVacuum', to: 'orderFlow', coupling: clamp01((fBook + fVol) / 2) },
      { from: 'orderFlow', to: 'rvolImpulse', coupling: clamp01((fVol + fRvol) / 2) },
      { from: 'rvolImpulse', to: 'crossAsset', coupling: clamp01((fRvol + this.crossAssetCorrelation) / 2) },
      { from: 'crossAsset', to: 'liquidityVacuum', coupling: clamp01((fBook + fTps) / 2) },
    ];

    return {
      noTxMode: NO_TX_MODE,
      symbol: this.symbol,
      totalTicks: this.totalTicks,
      alpha: this.alpha,
      meanVol: this.meanVol,
      stdDevVol,
      threshold32: this.meanVol + 3.2 * stdDevVol,
      zScore,
      tps: this.ticksInCurrentSec,
      delta1s: this.deltaInCurrentSec,
      cvd: this.cvd,
      rvol,
      bookImbalance: this.bookImbalance,
      liquidityVacuum: this.liquidityVacuum,
      regime: this.classifyRegime(zScore, rvol),
      regimeShifts: this.regimeShifts,
      marketScore,
      weights: { ...this.weights },
      graphNodes,
      graphEdges,
      ghostSignals: [...this.ghostSignals],
      ghostAccuracyPct,
      latestAnomaly,
    };
  }

  public getSnapshot(): AdaptiveTelemetrySnapshot {
    return this.latestSnapshot;
  }
}
