import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

const TRADE_EXECUTION_ENABLED = false as const;
const LOCAL_MODEL_ID = 'next-moves-local-ml-v2';

interface InputEvent {
  id: string;
  title: string;
  source: string;
  url: string;
  publishedAtMs: number;
  eventScore: number;
  matchedTerms?: string[];
  greenEnergyTerms?: string[];
  corroborations?: number;
  origin?: string;
}

interface MlSignalInput {
  rvol: number;
  marketIndicator: string;
  horizonLabel: string;
  slopePct: number;
  forecastPct: number;
  likelihoodPct: number;
  newsPressure: number;
  stance: string;
  swarmAccuracyPct?: number;
  swarmGuessesCount?: number;
  horizonWindowSec?: string;
  expectedDate?: string;
  expectedTimeRange?: string;
  expectedBoomWindow?: string;
  rvolNote?: string;
  noiseNote?: string;
  slightIncreaseNote?: string;
  solarCorrelationNote?: string;
  solarAvgMjM2?: number;
  solarAnomalyPct?: number;
  sweetSpot?: Record<string, unknown>;
}

export interface ComposedAiArticle {
  id?: string;
  sourceEventId: string;
  templateId?: string;
  category?: string;
  headline: string;
  deck: string;
  section: string;
  readTimeMin: number;
  paragraphs: string[];
  pullQuote: string;
  forecastSummary: string;
  expectedDate: string;
  expectedTimeRange: string;
  expectedBoomNote: string;
  greenEnergyLink: string;
  likelihoodPct: number;
  importanceScore?: number;
  byAi: boolean;
  isAiPrediction?: boolean;
  stance?: string;
  tieBreakerRule?: string;
  sources?: string[];
}

interface ComposeCacheEntry {
  tsMs: number;
  articles: ComposedAiArticle[];
  scenarioArticles: ComposedAiArticle[];
  model: string;
}

const composeCache = new Map<string, ComposeCacheEntry>();
const COMPOSE_CACHE_TTL_MS = 180_000;

function sanitizeGreenEnergyLink(raw: unknown, fallback: string): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const isUrl =
    /^https?:\/\//i.test(text) ||
    text.includes('://') ||
    /www\./i.test(text) ||
    (text.length > 0 && !/\s/.test(text));
  return !text || isUrl ? fallback : text;
}

function runPythonComposer(payload: Record<string, unknown>): Promise<{
  articles: ComposedAiArticle[];
  scenarioArticles: ComposedAiArticle[];
  model?: string;
}> {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(process.cwd(), 'native', 'python_ml', 'local_article_composer.py');
    const pythonBin = process.env.PYTHON_BIN?.trim() || 'python';
    const child = spawn(pythonBin, [scriptPath], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Local Python article composer timed out.'));
    }, 20_000);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`local_article_composer.py exited with code ${code}: ${stderr.trim()}`));
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as {
          articles?: ComposedAiArticle[];
          scenarioArticles?: ComposedAiArticle[];
          model?: string;
        };
        resolve({
          articles: Array.isArray(parsed.articles) ? parsed.articles : [],
          scenarioArticles: Array.isArray(parsed.scenarioArticles) ? parsed.scenarioArticles : [],
          model: parsed.model,
        });
      } catch (err) {
        reject(
          new Error(
            `Failed to parse local_article_composer.py output: ${
              err instanceof Error ? err.message : String(err)
            }`
          )
        );
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

function cleanArticleList(
  items: ComposedAiArticle[],
  expectedDateFallback: string,
  expectedTimeFallback: string,
  fallbackSolarText: string
): ComposedAiArticle[] {
  return items
    .filter(
      (item) =>
        item &&
        typeof item.sourceEventId === 'string' &&
        typeof item.headline === 'string' &&
        Array.isArray(item.paragraphs) &&
        item.paragraphs.length > 0
    )
    .map((item) => ({
      ...item,
      expectedDate: item.expectedDate?.trim() || expectedDateFallback,
      expectedTimeRange: item.expectedTimeRange?.trim() || expectedTimeFallback,
      greenEnergyLink: sanitizeGreenEnergyLink(item.greenEnergyLink, fallbackSolarText),
      byAi: true,
    }));
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      countryName?: string;
      symbol?: string;
      events?: InputEvent[];
      mlSignals?: MlSignalInput;
      allSourcesSummary?: unknown;
      rvolAssets?: unknown[];
      subSubSwarmRelations?: unknown[];
      cycleSeq?: number;
    };

    const countryName = String(body.countryName ?? 'United States').trim();
    const symbol = String(body.symbol ?? 'BTCUSDT').trim();
    const events = Array.isArray(body.events) ? body.events.slice(0, 8) : [];
    const ml: MlSignalInput = body.mlSignals ?? {
      rvol: 1.0,
      marketIndicator: 'Steady',
      horizonLabel: 'Past 1 Year',
      slopePct: 0,
      forecastPct: 0,
      likelihoodPct: 58,
      newsPressure: 0.25,
      stance: 'HOLD',
    };
    const allSourcesSummary = body.allSourcesSummary ?? null;
    const rvolAssets = Array.isArray(body.rvolAssets) ? body.rvolAssets : [];
    const subSubSwarmRelations = Array.isArray(body.subSubSwarmRelations)
      ? body.subSubSwarmRelations
      : [];
    const cycleSeq = typeof body.cycleSeq === 'number' ? body.cycleSeq : 0;

    const expectedDateFallback =
      ml.expectedDate ||
      new Intl.DateTimeFormat('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date());
    const expectedTimeFallback = ml.expectedTimeRange || '14:00–15:30 UTC';

    const sigHash = crypto
      .createHash('sha1')
      .update(
        JSON.stringify({
          countryName,
          symbol,
          expectedDateFallback,
          rvol: Number((ml.rvol ?? 1).toFixed(2)),
          newsPressure: Number((ml.newsPressure ?? 0).toFixed(2)),
          eventIds: events.map((e) => e.id),
          rvolAssetsCount: rvolAssets.length,
          relationsCount: subSubSwarmRelations.length,
          cycleSeq,
          allSourcesSummary,
        })
      )
      .digest('hex')
      .slice(0, 16);

    const cacheKey = `local-v2::${countryName}::${symbol}::${sigHash}`;
    const cached = cycleSeq > 0 ? undefined : composeCache.get(cacheKey);
    if (cached && Date.now() - cached.tsMs < COMPOSE_CACHE_TTL_MS) {
      return NextResponse.json({
        articles: cached.articles,
        scenarioArticles: cached.scenarioArticles,
        cached: true,
        model: LOCAL_MODEL_ID,
        tradeExecutionEnabled: TRADE_EXECUTION_ENABLED,
      });
    }

    const result = await runPythonComposer({
      countryName,
      symbol,
      events,
      mlSignals: {
        ...ml,
        cycleSeq,
      },
      allSourcesSummary,
      rvolAssets,
      subSubSwarmRelations,
      nowMs: Date.now(),
    });

    const fallbackSolarText =
      ml.solarCorrelationNote && !/https?:\/\//i.test(ml.solarCorrelationNote)
        ? ml.solarCorrelationNote
        : `${countryName} clean-energy and solar panel grid output (${(
            ml.solarAvgMjM2 ?? 14.5
          ).toFixed(1)} MJ/m²) tracked alongside regional activity and relative volume shifts.`;

    const articles = cleanArticleList(
      result.articles,
      expectedDateFallback,
      expectedTimeFallback,
      fallbackSolarText
    );
    const scenarioArticles = cleanArticleList(
      result.scenarioArticles,
      expectedDateFallback,
      expectedTimeFallback,
      fallbackSolarText
    );

    if (composeCache.size > 40) {
      const oldestKey = composeCache.keys().next().value;
      if (oldestKey) composeCache.delete(oldestKey);
    }
    composeCache.set(cacheKey, {
      tsMs: Date.now(),
      articles,
      scenarioArticles,
      model: LOCAL_MODEL_ID,
    });

    return NextResponse.json({
      articles,
      scenarioArticles,
      cached: false,
      model: LOCAL_MODEL_ID,
      tradeExecutionEnabled: TRADE_EXECUTION_ENABLED,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to compose local ML articles.';
    return NextResponse.json(
      {
        error: message,
        tradeExecutionEnabled: TRADE_EXECUTION_ENABLED,
      },
      { status: 500 }
    );
  }
}
