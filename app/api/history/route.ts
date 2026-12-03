import { NextRequest, NextResponse } from 'next/server';
import { getCountryCoordinates } from '@/lib/geopolitics';
import {
  summarizeHorizonBaselines,
  type HistoricalKline,
} from '@/lib/historical-horizons';
import type { IntradayBar, SolarRadiationPoint } from '@/lib/swarm-warmup';

function parseBinanceKlines(
  rows: Array<[number, string, string, string, string, string]>
): HistoricalKline[] {
  return rows.map((r) => ({
    openTimeMs: Number(r[0]),
    open: parseFloat(r[1]),
    high: parseFloat(r[2]),
    low: parseFloat(r[3]),
    close: parseFloat(r[4]),
    volume: parseFloat(r[5]),
  }));
}

async function fetchBinanceSource(
  baseUrl: string,
  symbol: string
): Promise<{
  monthly: HistoricalKline[];
  daily: HistoricalKline[];
  intraday1m: IntradayBar[];
} | null> {
  try {
    const [mRes, dRes, minRes] = await Promise.all([
      fetch(`${baseUrl}/api/v3/klines?symbol=${symbol}&interval=1M&limit=120`, {
        signal: AbortSignal.timeout(4500),
        cache: 'no-store',
      }),
      fetch(`${baseUrl}/api/v3/klines?symbol=${symbol}&interval=1d&limit=365`, {
        signal: AbortSignal.timeout(4500),
        cache: 'no-store',
      }),
      fetch(`${baseUrl}/api/v3/klines?symbol=${symbol}&interval=1m&limit=240`, {
        signal: AbortSignal.timeout(4500),
        cache: 'no-store',
      }),
    ]);

    const monthly = mRes.ok
      ? parseBinanceKlines((await mRes.json()) as Array<[number, string, string, string, string, string]>)
      : [];
    const daily = dRes.ok
      ? parseBinanceKlines((await dRes.json()) as Array<[number, string, string, string, string, string]>)
      : [];
    const intraday1m = minRes.ok
      ? parseBinanceKlines((await minRes.json()) as Array<[number, string, string, string, string, string]>)
      : [];

    if (daily.length > 0 || monthly.length > 0 || intraday1m.length > 0) {
      return { monthly, daily, intraday1m };
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchCoinbaseDaily(product = 'BTC-USD'): Promise<HistoricalKline[]> {
  try {
    const res = await fetch(
      `https://api.exchange.coinbase.com/products/${product}/candles?granularity=86400`,
      { signal: AbortSignal.timeout(4500), cache: 'no-store' }
    );
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<[number, number, number, number, number, number]>;
    if (!Array.isArray(rows)) return [];

    return rows
      .map((r) => ({
        openTimeMs: Number(r[0]) * 1000,
        low: Number(r[1]),
        high: Number(r[2]),
        open: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5]),
      }))
      .sort((a, b) => a.openTimeMs - b.openTimeMs);
  } catch {
    return [];
  }
}

async function fetchCoinbase1m(product = 'BTC-USD'): Promise<IntradayBar[]> {
  try {
    const res = await fetch(
      `https://api.exchange.coinbase.com/products/${product}/candles?granularity=60`,
      { signal: AbortSignal.timeout(4500), cache: 'no-store' }
    );
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<[number, number, number, number, number, number]>;
    if (!Array.isArray(rows)) return [];

    return rows
      .slice(0, 240)
      .map((r) => ({
        openTimeMs: Number(r[0]) * 1000,
        low: Number(r[1]),
        high: Number(r[2]),
        open: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5]),
      }))
      .sort((a, b) => a.openTimeMs - b.openTimeMs);
  } catch {
    return [];
  }
}

async function fetchKrakenDaily(pair = 'XBTUSD'): Promise<HistoricalKline[]> {
  try {
    const res = await fetch(
      `https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=1440`,
      { signal: AbortSignal.timeout(4500), cache: 'no-store' }
    );
    if (!res.ok) return [];
    const payload = (await res.json()) as {
      result?: Record<string, Array<[number, string, string, string, string, string, string, number]>>;
    };
    const key = payload.result ? Object.keys(payload.result).find((k) => k !== 'last') : undefined;
    if (!key || !payload.result) return [];
    const rows = payload.result[key];
    if (!Array.isArray(rows)) return [];

    return rows.map((r) => ({
      openTimeMs: Number(r[0]) * 1000,
      open: parseFloat(r[1]),
      high: parseFloat(r[2]),
      low: parseFloat(r[3]),
      close: parseFloat(r[4]),
      volume: parseFloat(r[6]),
    }));
  } catch {
    return [];
  }
}

async function fetchOpenMeteoSolarDaily(countryName: string): Promise<SolarRadiationPoint[]> {
  try {
    const coords = getCountryCoordinates(countryName);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&daily=shortwave_radiation_sum&past_days=60&forecast_days=7&timezone=UTC`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4500), cache: 'no-store' });
    if (!res.ok) return [];
    const payload = (await res.json()) as {
      daily?: {
        time?: string[];
        shortwave_radiation_sum?: Array<number | null>;
      };
    };
    const times = payload.daily?.time ?? [];
    const vals = payload.daily?.shortwave_radiation_sum ?? [];
    if (times.length === 0 || vals.length === 0) return [];

    const validPairs = times
      .map((dateStr, idx) => ({
        openTimeMs: Date.parse(`${dateStr}T00:00:00Z`),
        radiation: Number(vals[idx] ?? NaN),
      }))
      .filter((p) => Number.isFinite(p.openTimeMs) && Number.isFinite(p.radiation));

    const mean =
      validPairs.length > 0
        ? validPairs.reduce((acc, p) => acc + p.radiation, 0) / validPairs.length
        : 1;

    return validPairs.map((p) => ({
      openTimeMs: p.openTimeMs,
      radiationMjM2: Number(p.radiation.toFixed(2)),
      anomalyPct: Number((mean > 0 ? ((p.radiation - mean) / mean) * 100 : 0).toFixed(1)),
    }));
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  const symbol = (req.nextUrl.searchParams.get('symbol') ?? 'BTCUSDT')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const countryName = (req.nextUrl.searchParams.get('country') ?? 'United States').trim();

  const activeSources: string[] = [];
  let monthly: HistoricalKline[] = [];
  let daily: HistoricalKline[] = [];
  let intraday1m: IntradayBar[] = [];
  let secondaryDailyRaw: HistoricalKline[] = [];

  // Query real keyless, free, unlimited public market & solar APIs in parallel
  const [visionData, coinbaseData, krakenData, solarDaily] = await Promise.all([
    fetchBinanceSource('https://data-api.binance.vision', symbol),
    fetchCoinbaseDaily('BTC-USD'),
    fetchKrakenDaily('XBTUSD'),
    fetchOpenMeteoSolarDaily(countryName),
  ]);

  let primaryBinance = visionData;
  if (primaryBinance) {
    activeSources.push('Binance Public Vision');
  } else {
    primaryBinance = await fetchBinanceSource('https://api.binance.com', symbol);
    if (primaryBinance) {
      activeSources.push('Binance Public Spot');
    }
  }

  if (primaryBinance) {
    monthly = primaryBinance.monthly;
    daily = primaryBinance.daily;
    intraday1m = primaryBinance.intraday1m;
  }

  if (coinbaseData.length > 0) {
    activeSources.push('Coinbase Exchange Public API');
    if (daily.length === 0) {
      daily = coinbaseData;
    } else {
      secondaryDailyRaw = coinbaseData;
    }
  }

  if (intraday1m.length < 55) {
    const cb1m = await fetchCoinbase1m('BTC-USD');
    if (cb1m.length > intraday1m.length) {
      intraday1m = cb1m;
    }
  }

  if (krakenData.length > 0) {
    activeSources.push('Kraken Public OHLC');
    if (daily.length === 0) {
      daily = krakenData;
    } else if (secondaryDailyRaw.length === 0) {
      secondaryDailyRaw = krakenData;
    }
  }

  if (solarDaily.length > 0) {
    activeSources.push('Open-Meteo Solar Energy Index');
  }

  const upstreamOk = daily.length > 0 || monthly.length > 0;
  const summary = summarizeHorizonBaselines(symbol, monthly, daily, Date.now());

  const recentSlice = daily.slice(-60);
  const volSlice = daily.slice(-90);
  const volMean =
    volSlice.length > 0
      ? volSlice.reduce((acc, row) => acc + row.volume, 0) / Math.max(1, volSlice.length)
      : 1;

  const recentDaily = recentSlice.map((bar) => ({
    openTimeMs: bar.openTimeMs,
    open: Number(bar.open.toFixed(2)),
    high: Number(bar.high.toFixed(2)),
    low: Number(bar.low.toFixed(2)),
    close: Number(bar.close.toFixed(2)),
    volume: Number(bar.volume.toFixed(2)),
    rvol: Number((volMean > 0 ? bar.volume / volMean : 1).toFixed(2)),
  }));

  const secondaryDaily = secondaryDailyRaw.slice(-60).map((bar) => ({
    openTimeMs: bar.openTimeMs,
    close: Number(bar.close.toFixed(2)),
  }));

  return NextResponse.json({
    summary,
    recentDaily,
    secondaryDaily,
    intraday1m: intraday1m.slice(-100),
    solarDaily,
    activeSources,
    upstreamOk,
  });
}
