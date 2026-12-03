import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
const TRADE_EXECUTION_ENABLED = false as const;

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
  sparkline: number[];
  intradayRvolSeries: number[];
  source: string;
  updatedAtMs: number;
}

const DEFAULT_UNIVERSE: Array<{
  symbol: string;
  baseAsset: string;
  name: string;
  sector: string;
}> = [
  { symbol: 'BTCUSDT', baseAsset: 'BTC', name: 'Bitcoin Spot', sector: 'Macro Digital' },
  { symbol: 'ETHUSDT', baseAsset: 'ETH', name: 'Ether Spot', sector: 'Smart Contract' },
  { symbol: 'SOLUSDT', baseAsset: 'SOL', name: 'Solana Spot', sector: 'High-Throughput L1' },
  { symbol: 'PAXGUSDT', baseAsset: 'PAXG', name: 'Tokenized Gold', sector: 'Safe-Haven Commodity' },
  { symbol: 'XRPUSDT', baseAsset: 'XRP', name: 'XRP Ledger', sector: 'Cross-Border Settlement' },
  { symbol: 'BNBUSDT', baseAsset: 'BNB', name: 'BNB Chain', sector: 'Exchange Infrastructure' },
  { symbol: 'ADAUSDT', baseAsset: 'ADA', name: 'Cardano', sector: 'Layer-1 Protocol' },
  { symbol: 'AVAXUSDT', baseAsset: 'AVAX', name: 'Avalanche', sector: 'Subnet Infrastructure' },
  { symbol: 'LINKUSDT', baseAsset: 'LINK', name: 'Chainlink', sector: 'Oracle Network' },
  { symbol: 'DOGEUSDT', baseAsset: 'DOGE', name: 'Dogecoin', sector: 'Retail Liquidity' },
];

interface ScanCache {
  tsMs: number;
  assets: RvolScanAsset[];
  activeSources: string[];
}

let cachedScan: ScanCache | null = null;
const SCAN_TTL_MS = 20_000;

function classifyRegime(zScore: number, rvol: number): RvolScanAsset['regime'] {
  if (Math.abs(zScore) > 3.2 || rvol > 2.2) return 'VOLATILITY_SURGE';
  if (Math.abs(zScore) > 1.8 || rvol > 1.45) return 'BREAKOUT_DRIFT';
  if (rvol > 1.05) return 'ACCUMULATION';
  return 'QUIET';
}

async function scanBinanceSymbol(meta: {
  symbol: string;
  baseAsset: string;
  name: string;
  sector: string;
}): Promise<RvolScanAsset | null> {
  const baseUrls = ['https://data-api.binance.vision', 'https://api.binance.com'];
  for (const base of baseUrls) {
    try {
      const [dRes, hRes] = await Promise.all([
        fetch(`${base}/api/v3/klines?symbol=${meta.symbol}&interval=1d&limit=31`, {
          signal: AbortSignal.timeout(4000),
          cache: 'no-store',
        }),
        fetch(`${base}/api/v3/klines?symbol=${meta.symbol}&interval=1h&limit=24`, {
          signal: AbortSignal.timeout(4000),
          cache: 'no-store',
        }),
      ]);
      if (!dRes.ok) continue;
      const daily = (await dRes.json()) as Array<[number, string, string, string, string, string, number, string]>;
      if (!Array.isArray(daily) || daily.length < 5) continue;

      const hourly = hRes.ok
        ? ((await hRes.json()) as Array<[number, string, string, string, string, string]>)
        : [];

      const closes = daily.map((r) => parseFloat(r[4])).filter(Number.isFinite);
      const vols = daily.map((r) => parseFloat(r[5])).filter(Number.isFinite);
      const quoteVols = daily.map((r) => parseFloat(r[7])).filter(Number.isFinite);

      const lastClose = closes[closes.length - 1] ?? 0;
      const prevClose = closes[closes.length - 2] ?? lastClose;
      const priceChangePct = prevClose > 0 ? ((lastClose - prevClose) / prevClose) * 100 : 0;

      const vol24h = vols[vols.length - 1] ?? 0;
      const quoteVol24h = quoteVols[quoteVols.length - 1] ?? 0;
      const histVols = vols.slice(0, -1);
      const avgVol30d =
        histVols.length > 0 ? histVols.reduce((a, b) => a + b, 0) / histVols.length : Math.max(1, vol24h);
      const varVol =
        histVols.length > 1
          ? histVols.reduce((acc, v) => acc + (v - avgVol30d) ** 2, 0) / histVols.length
          : 1;
      const stdVol = Math.sqrt(Math.max(varVol, 1e-9));
      const rvol24h = avgVol30d > 0 ? vol24h / avgVol30d : 1.0;
      const zScore = stdVol > 0 ? (vol24h - avgVol30d) / stdVol : 0;

      const hVols = hourly.map((r) => parseFloat(r[5])).filter(Number.isFinite);
      const hMean = hVols.length > 0 ? hVols.reduce((a, b) => a + b, 0) / hVols.length : 1;
      const intradayRvolSeries = hVols.map((v) => Number((hMean > 0 ? v / hMean : 1).toFixed(2)));
      const rvolIntraday =
        intradayRvolSeries.length > 0 ? intradayRvolSeries[intradayRvolSeries.length - 1] : rvol24h;

      const rvol = Number((0.6 * rvol24h + 0.4 * rvolIntraday).toFixed(2));
      const marketScore = Number(
        Math.min(1, Math.max(0, 0.45 * (rvol / 3.0) + 0.35 * (Math.abs(zScore) / 4.0) + 0.2 * (Math.abs(priceChangePct) / 6.0))).toFixed(3)
      );

      return {
        symbol: meta.symbol,
        baseAsset: meta.baseAsset,
        name: meta.name,
        sector: meta.sector,
        lastPrice: Number(lastClose.toFixed(lastClose > 10 ? 2 : 4)),
        priceChangePct: Number(priceChangePct.toFixed(2)),
        rvol,
        rvol24h: Number(rvol24h.toFixed(2)),
        rvolIntraday: Number(rvolIntraday.toFixed(2)),
        zScore: Number(zScore.toFixed(2)),
        volume24h: Number(vol24h.toFixed(2)),
        quoteVolume24h: Number(quoteVol24h.toFixed(0)),
        avgVolume30d: Number(avgVol30d.toFixed(2)),
        marketScore,
        regime: classifyRegime(zScore, rvol),
        sparkline: closes.slice(-14),
        intradayRvolSeries: intradayRvolSeries.slice(-12),
        source: base.includes('vision') ? 'Binance Public Vision' : 'Binance Public Spot',
        updatedAtMs: Date.now(),
      };
    } catch {
      // try next mirror
    }
  }
  return null;
}

export interface TickerRelationEdge {
  sourceSymbol: string;
  targetSymbol: string;
  returnCorrelation: number; // -1..+1 Pearson correlation on daily returns
  cosineSimilarity: number;  // 0..1 feature-space similarity
  combinedStrength: number;  // 0..1
  relationType: 'CO_SURGE' | 'COUPLED_DRIFT' | 'DIVERGENT_HEDGE' | 'WEAK_LINK';
}

function computeReturns(closes: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    out.push(prev > 0 ? (closes[i] - prev) / prev : 0);
  }
  return out;
}

function pearsonCorrelation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  const xs = a.slice(-n);
  const ys = b.slice(-n);
  const meanX = xs.reduce((s, v) => s + v, 0) / n;
  const meanY = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den > 1e-12 ? Math.max(-1, Math.min(1, num / den)) : 0;
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const den = Math.sqrt(na * nb);
  return den > 1e-12 ? Math.max(0, Math.min(1, (dot / den + 1) * 0.5)) : 0.5;
}

function buildSubSubSwarmRelations(assets: RvolScanAsset[]): TickerRelationEdge[] {
  const edges: TickerRelationEdge[] = [];
  for (let i = 0; i < assets.length; i++) {
    const a = assets[i];
    const retA = computeReturns(a.sparkline);
    const vecA = [a.rvol / 3.0, a.zScore / 4.0, a.priceChangePct / 8.0, a.marketScore];
    for (let j = i + 1; j < assets.length; j++) {
      const b = assets[j];
      const retB = computeReturns(b.sparkline);
      const vecB = [b.rvol / 3.0, b.zScore / 4.0, b.priceChangePct / 8.0, b.marketScore];
      const corr = pearsonCorrelation(retA, retB);
      const cos = cosineSimilarity(vecA, vecB);
      const strength = Number((0.6 * Math.abs(corr) + 0.4 * cos).toFixed(3));
      let relationType: TickerRelationEdge['relationType'] = 'WEAK_LINK';
      if (corr >= 0.55 && a.rvol >= 1.2 && b.rvol >= 1.2) {
        relationType = 'CO_SURGE';
      } else if (corr >= 0.45) {
        relationType = 'COUPLED_DRIFT';
      } else if (corr <= -0.35) {
        relationType = 'DIVERGENT_HEDGE';
      }
      edges.push({
        sourceSymbol: a.symbol,
        targetSymbol: b.symbol,
        returnCorrelation: Number(corr.toFixed(3)),
        cosineSimilarity: Number(cos.toFixed(3)),
        combinedStrength: strength,
        relationType,
      });
    }
  }
  edges.sort((x, y) => y.combinedStrength - x.combinedStrength);
  return edges.slice(0, 18);
}

export async function GET(req: NextRequest) {
  if (TRADE_EXECUTION_ENABLED) {
    return NextResponse.json({ error: 'Trading disabled' }, { status: 403 });
  }

  const query = (req.nextUrl.searchParams.get('q') ?? '').trim();
  const minRvol = Number(req.nextUrl.searchParams.get('minRvol') ?? '0') || 0;
  const nowMs = Date.now();

  let assets: RvolScanAsset[] = [];
  let activeSources: string[] = [];
  let isCached = false;

  if (cachedScan && nowMs - cachedScan.tsMs < SCAN_TTL_MS) {
    assets = cachedScan.assets;
    activeSources = cachedScan.activeSources;
    isCached = true;
  } else {
    const results = await Promise.all(DEFAULT_UNIVERSE.map((m) => scanBinanceSymbol(m)));
    assets = results.filter((a): a is RvolScanAsset => a !== null);
    assets.sort((a, b) => b.rvol - a.rvol);
    activeSources = Array.from(new Set(assets.map((a) => a.source)));
    if (assets.length > 0) {
      cachedScan = { tsMs: nowMs, assets, activeSources };
    }
  }

  // Optional custom symbol lookup if query looks like a ticker not in default universe
  const qUpper = query.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (
    qUpper.length >= 2 &&
    qUpper.length <= 12 &&
    !assets.some((a) => a.symbol === qUpper || a.baseAsset === qUpper)
  ) {
    const candidateSym = qUpper.endsWith('USDT') ? qUpper : `${qUpper}USDT`;
    const custom = await scanBinanceSymbol({
      symbol: candidateSym,
      baseAsset: qUpper.replace(/USDT$/, ''),
      name: `${qUpper.replace(/USDT$/, '')} Spot`,
      sector: 'Custom Ticker',
    });
    if (custom) {
      assets = [custom, ...assets];
    }
  }

  const qLower = query.toLowerCase();
  const filtered = assets.filter((a) => {
    if (a.rvol < minRvol) return false;
    if (!qLower) return true;
    return (
      a.symbol.toLowerCase().includes(qLower) ||
      a.baseAsset.toLowerCase().includes(qLower) ||
      a.name.toLowerCase().includes(qLower) ||
      a.sector.toLowerCase().includes(qLower)
    );
  });

  const subSubSwarmRelations = buildSubSubSwarmRelations(assets);

  return NextResponse.json({
    tradeExecutionEnabled: false,
    query,
    minRvol,
    totalScanned: assets.length,
    matchedCount: filtered.length,
    assets: filtered,
    subSubSwarmRelations,
    swarmHierarchy: {
      mainSwarmNodes: 9,
      tickerSubswarmCount: assets.length,
      crossRelationEdges: subSubSwarmRelations.length,
    },
    activeSources,
    cached: isCached,
    scannedAtMs: nowMs,
  });
}
