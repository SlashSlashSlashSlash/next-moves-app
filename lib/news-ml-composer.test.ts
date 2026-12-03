import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AdaptiveMicrostructureEngine } from './adaptive-engine';
import { computeCombinedAlertScore, scoreGeopoliticalEvents } from './geopolitics';
import { summarizeHorizonBaselines } from './historical-horizons';
import { DeepReinforcedOnlineLearner } from './reinforcement-binary';
import {
  CALIBRATED_LIKELIHOOD_CAP,
  CALIBRATED_LIKELIHOOD_FLOOR,
  OPINION_SWITCH_MARGIN,
  RANK_SWAP_HYSTERESIS_PTS,
  TEMPLATE_CORPUS,
  composeMlNewsFeed,
  evaluateAdaptedLikelihood,
  rankTemplatesWithLinearMl,
  selectStableLeadTemplate,
} from './news-ml-composer';

describe('composeMlNewsFeed (Next Moves Reddit-Grid & Adapted Tie-Breaker)', () => {
  it('ranks entire article list strictly most-to-least important and applies adapted rules when scores hit 100', () => {
    const now = Date.UTC(2026, 6, 1, 12, 0, 0);
    const engine = new AdaptiveMicrostructureEngine('BTCUSDT');
    const snap = engine.updateTick({
      symbol: 'BTCUSDT',
      qty: 12.5,
      price: 94200,
      isBuyerMaker: false,
      exchangeTimeMs: now,
    });

    const learner = new DeepReinforcedOnlineLearner(7);
    const rl = learner.step({
      rvolNorm: 0.95,
      rvolRaw: 3.8,
      zScoreRaw: 3.1,
      slopePctRaw: 1.9,
      tierBitIndex: 0,
      tickVelocityNorm: 0.9,
      bookVacuumNorm: 0.85,
      macroHorizonNorm: 0.85,
      newsIntensity: 0.85,
      momentumEnergy: 0.92,
      realizedTarget01: 0.95,
      selectedTemplateId: 'NM_SURGE_01',
      timestampMs: now,
    });

    const eightYearsAgo = now - 2925 * 24 * 60 * 60 * 1000;
    const horizon = summarizeHorizonBaselines(
      'BTCUSDT',
      [
        { openTimeMs: eightYearsAgo, open: 6000, high: 6500, low: 5900, close: 6200, volume: 30000 },
        { openTimeMs: now - 30 * 86400_000, open: 90000, high: 95000, low: 89000, close: 94000, volume: 45000 },
      ],
      [{ openTimeMs: now - 86400_000, open: 93000, high: 94500, low: 92500, close: 94200, volume: 1800 }],
      now
    );

    const geo = scoreGeopoliticalEvents(
      [
        {
          id: 'g1',
          title: 'United States maritime shipping lanes remain under routine patrol',
          url: 'https://example.com/dispatch',
          source: 'Wire Desk',
          publishedAtMs: now - 3600_000,
          origin: 'GOOGLE_NEWS_RSS',
        },
        {
          id: 'g2',
          title: 'United States missile defense drill escalates regional alert status',
          url: 'https://example.com/alert',
          source: 'Defense Wire',
          publishedAtMs: now - 1200_000,
          origin: 'GOOGLE_NEWS_RSS',
        },
      ],
      'United States',
      now
    );

    const ranked = rankTemplatesWithLinearMl([0.9, 0.8, 0.2, 0.1, 0.1, 1.0]);
    assert.equal(ranked[0].tpl.category, 'SURGE_TELEMETRY');

    // Hysteresis holds opinion when challenger leads by less than OPINION_SWITCH_MARGIN
    const mockRanked = [
      { tpl: TEMPLATE_CORPUS[0], score: 1.5 },
      { tpl: TEMPLATE_CORPUS[2], score: 1.5 - (OPINION_SWITCH_MARGIN - 0.05) },
    ];
    assert.equal(selectStableLeadTemplate(mockRanked, TEMPLATE_CORPUS[2].id).id, TEMPLATE_CORPUS[2].id);

    // Switches opinion only when challenger leads decisively >= OPINION_SWITCH_MARGIN
    const decisiveRanked = [
      { tpl: TEMPLATE_CORPUS[0], score: 1.8 },
      { tpl: TEMPLATE_CORPUS[2], score: 1.5 },
    ];
    assert.equal(selectStableLeadTemplate(decisiveRanked, TEMPLATE_CORPUS[2].id).id, TEMPLATE_CORPUS[0].id);

    const combined = computeCombinedAlertScore(snap.marketScore, geo.newsScore, 0.72);

    // Adapted likelihood tie-breaker differentiates candidates saturated at score 100
    const surgeLikelihood = evaluateAdaptedLikelihood({
      category: 'SURGE_TELEMETRY',
      templateId: 'NM_SURGE_01',
      baseImportance: 100,
      telemetry: { ...snap, rvol: 3.4 },
      reinforcement: { ...rl, leadVelocity: 0.35, leadAcceleration: 0.15, shockMode: false },
      geopolitics: geo,
      combinedAlert: combined,
    });
    const driftLikelihood = evaluateAdaptedLikelihood({
      category: 'DRIFT_REGIME',
      templateId: 'NM_DRIFT_01',
      baseImportance: 100,
      telemetry: { ...snap, rvol: 3.4 },
      reinforcement: { ...rl, leadVelocity: 0.35, leadAcceleration: 0.15, shockMode: false },
      geopolitics: geo,
      combinedAlert: combined,
    });
    assert.ok(
      surgeLikelihood.likelihoodPct > driftLikelihood.likelihoodPct,
      'Adapted velocity rule should break a 100.0 tie in favor of SURGE_TELEMETRY'
    );

    // Locked champion incumbency keeps #1 pinned until a genuine challenger beats hysteresis margin
    const firstPass = composeMlNewsFeed({
      symbol: 'BTCUSDT',
      telemetry: snap,
      horizon,
      reinforcement: rl,
      geopolitics: geo,
      combinedAlert: combined,
      nowMs: now,
    });

    assert.ok(firstPass.length >= 5);
    assert.equal(firstPass[0].isLead, true);

    const secondPassLocked = composeMlNewsFeed({
      symbol: 'BTCUSDT',
      telemetry: snap,
      horizon,
      reinforcement: rl,
      geopolitics: geo,
      combinedAlert: combined,
      nowMs: now + 5000,
      lockedBestArticleId: firstPass[1].id,
    });
    assert.equal(secondPassLocked[0].id, firstPass[1].id);

    // Reddit-grid upvoting boosts user-endorsed article importance score
    const votedPass = composeMlNewsFeed({
      symbol: 'BTCUSDT',
      telemetry: snap,
      horizon,
      reinforcement: rl,
      geopolitics: geo,
      combinedAlert: combined,
      nowMs: now + 5000,
      articleVotes: { [firstPass[2].id]: 4 },
    });
    const boosted = votedPass.find((a) => a.id === firstPass[2].id);
    assert.ok(boosted && boosted.votes === 4);

    // Verify zero directional terms across composed templates
    const forbidden = /\b(rising|decreasing|will rise|will decrease|gonna rise|gonna decrease)\b/i;
    for (const art of firstPass.slice(0, 4)) {
      const fullText = [art.headline, art.deck, ...art.bodyParagraphs, art.talkScript ?? ''].join(' ');
      assert.equal(forbidden.test(fullText), false, `Found directional term in: ${fullText}`);
    }

    // Verify realEventsOnly mode drops synthetic templates and merges AI-composed full dispatches
    const realOnlyPass = composeMlNewsFeed({
      symbol: 'BTCUSDT',
      telemetry: snap,
      horizon,
      reinforcement: rl,
      geopolitics: geo,
      combinedAlert: combined,
      nowMs: now,
      realEventsOnly: true,
      aiComposedMap: {
        g2: {
          headline: 'Defense Drills Raise Regional Watch Across Maritime Corridors',
          deck: 'Officials monitored heightened air-defense readiness as market turnover picked up.',
          section: 'Security',
          readTimeMin: 4,
          paragraphs: [
            'Regional defense commands conducted coordinated readiness exercises near coastal corridors.',
            'Market activity climbed well above normal daily averages as institutional desks tracked shipping bulletins.',
          ],
          pullQuote: 'Coordinated drills kept regional shipping and market desks on heightened watch.',
          forecastSummary: 'Near-term activity remains elevated above the trailing monthly norm.',
        },
      },
    });
    assert.equal(realOnlyPass.length, 2);
    assert.ok(realOnlyPass.every((art) => art.templateId === 'WIRE_FEED'));
    const aiStory = realOnlyPass.find((art) => art.id === 'g2');
    assert.ok(aiStory);
    assert.equal(aiStory.byAi, true);
    assert.equal(aiStory.readTimeMin, 4);
    assert.equal(aiStory.headline, 'Defense Drills Raise Regional Watch Across Maritime Corridors');
  });

  it('keeps old ranks with RANK_SWAP_HYSTERESIS_PTS, calibrates likelihoodPct, ingests scenarioArticles (~75%+ AI), and avoids robotic titles', () => {
    const now = Date.UTC(2026, 6, 2, 14, 0, 0);
    const engine = new AdaptiveMicrostructureEngine('ETHUSDT');
    const snap = engine.updateTick({
      symbol: 'ETHUSDT',
      qty: 18,
      price: 3420,
      isBuyerMaker: false,
      exchangeTimeMs: now,
    });
    const learner = new DeepReinforcedOnlineLearner(11);
    const rl = learner.step({
      rvolNorm: 0.72,
      rvolRaw: 1.9,
      zScoreRaw: 1.6,
      slopePctRaw: 1.1,
      tierBitIndex: 1,
      tickVelocityNorm: 0.65,
      bookVacuumNorm: 0.55,
      macroHorizonNorm: 0.7,
      newsIntensity: 0.52,
      momentumEnergy: 0.62,
      realizedTarget01: 0.65,
      selectedTemplateId: 'NM_SURGE_01',
      timestampMs: now,
    });
    const horizon = summarizeHorizonBaselines(
      'ETHUSDT',
      [{ openTimeMs: now - 1500 * 86400_000, open: 1200, high: 1400, low: 1100, close: 1350, volume: 22000 }],
      [{ openTimeMs: now - 86400_000, open: 3300, high: 3450, low: 3280, close: 3420, volume: 18000 }],
      now
    );
    const geo = scoreGeopoliticalEvents(
      [
        {
          id: 'w1',
          title: 'Japan coast guard warns of potential maritime route disruption',
          url: 'https://example.com/w1',
          source: 'Kyodo Early Wire',
          publishedAtMs: now - 900_000,
          origin: 'GOOGLE_NEWS_RSS',
        },
        {
          id: 'w2',
          title: 'Tokyo grid operators prepare solar curtailment buffer ahead of peak heat',
          url: 'https://example.com/w2',
          source: 'NHK Energy Watch',
          publishedAtMs: now - 600_000,
          origin: 'GOOGLE_NEWS_RSS',
        },
        {
          id: 'w3',
          title: 'Regional energy talks may reshape LNG shipping insurance rates',
          url: 'https://example.com/w3',
          source: 'Asia Shipping Alert',
          publishedAtMs: now - 300_000,
          origin: 'GOOGLE_NEWS_RSS',
        },
      ],
      'Japan',
      now
    );
    const combined = computeCombinedAlertScore(snap.marketScore, geo.newsScore, 0.72);

    const scenarioArticles = [
      {
        id: 'SCENARIO_GEO_1',
        sourceEventId: 'SCENARIO_GEO_1',
        category: 'AI_PREDICTION',
        headline: 'Maritime Watch Signals Growing Attention Along Southern Shipping Lanes',
        deck: 'AI convergence model pairs Tokyo grid load with cross-asset relative volume.',
        section: 'Geopolitics & Security',
        readTimeMin: 4,
        paragraphs: ['Local ML synthesis across early wires and RVOL telemetry.'],
        likelihoodPct: 64.2,
        importanceScore: 86.0,
      },
      {
        id: 'SCENARIO_SOLAR_2',
        sourceEventId: 'SCENARIO_SOLAR_2',
        category: 'AI_PREDICTION',
        headline: 'Japan Solar Generation Buffer Aligns With Afternoon Liquidity Window',
        deck: 'Open-Meteo radiation anomaly feeds afternoon clean-grid outlook.',
        section: 'Clean Energy & Solar',
        readTimeMin: 4,
        paragraphs: ['Clean grid generation remains steady alongside ETHUSDT turnover.'],
        likelihoodPct: 58.4,
        importanceScore: 82.0,
      },
      {
        id: 'SCENARIO_RVOL_3',
        sourceEventId: 'SCENARIO_RVOL_3',
        category: 'AI_PREDICTION',
        headline: 'Ether Spot Turnover Diverges From Broad Crypto Baseline',
        deck: 'Cross-asset RVOL scanner detects selective participation expansion.',
        section: 'Cross-Asset RVOL',
        readTimeMin: 3,
        paragraphs: ['Cross-asset divergence brief computed locally without external AI.'],
        likelihoodPct: 61.5,
        importanceScore: 79.0,
      },
      {
        id: 'SCENARIO_AUDIT_4',
        sourceEventId: 'SCENARIO_AUDIT_4',
        category: 'AI_PREDICTION',
        headline: 'Walk-Forward Calibration Holds Confidence Inside Sweet-Spot Band',
        deck: 'Temperature scaling trims overconfident spikes across 60 short windows.',
        section: 'AI Model Audit',
        readTimeMin: 3,
        paragraphs: ['Model error remained bounded during recent volatility checks.'],
        likelihoodPct: 55.1,
        importanceScore: 74.0,
      },
    ];

    const firstFeed = composeMlNewsFeed({
      symbol: 'ETHUSDT',
      telemetry: snap,
      horizon,
      reinforcement: rl,
      geopolitics: geo,
      combinedAlert: combined,
      nowMs: now,
      realEventsOnly: false,
      scenarioArticles,
    });

    // Verify >= 75% AI predictions and calibrated likelihoods + clean titles
    const aiCount = firstFeed.filter((a) => a.articleKind === 'AI_PREDICTION').length;
    assert.ok(aiCount / firstFeed.length >= 0.75, `Expected >=75% AI predictions, got ${aiCount}/${firstFeed.length}`);
    for (const art of firstFeed) {
      assert.ok(
        art.likelihoodPct >= CALIBRATED_LIKELIHOOD_FLOOR && art.likelihoodPct <= CALIBRATED_LIKELIHOOD_CAP,
        `Expected calibrated likelihoodPct in [${CALIBRATED_LIKELIHOOD_FLOOR}, ${CALIBRATED_LIKELIHOOD_CAP}], got ${art.likelihoodPct}`
      );
      assert.equal(/\b0x[0-9a-f]{6,}\b|\bbinary register\b|\[.*\|.*\]/i.test(art.headline), false, `Robotic title: ${art.headline}`);
    }

    // Build previousRanks and test hysteresis: small vote (+1 => +2.5 pts < RANK_SWAP_HYSTERESIS_PTS=6.5) keeps old ranks
    const prevRanks: Record<string, number> = {};
    const dwellCounts: Record<string, number> = {};
    firstFeed.forEach((a) => {
      prevRanks[a.id] = a.importanceRank;
      dwellCounts[a.id] = 1;
    });

    const rank4Id = firstFeed[3].id;
    const heldFeed = composeMlNewsFeed({
      symbol: 'ETHUSDT',
      telemetry: snap,
      horizon,
      reinforcement: rl,
      geopolitics: geo,
      combinedAlert: combined,
      nowMs: now + 5000,
      realEventsOnly: false,
      scenarioArticles,
      previousRanks: prevRanks,
      rankDwellCounts: dwellCounts,
      articleVotes: { [rank4Id]: 1 }, // +2.5 pts < 6.5 hysteresis
    });

    const heldRank4 = heldFeed.find((a) => a.id === rank4Id);
    assert.ok(heldRank4);
    assert.equal(heldRank4.importanceRank, 4, 'Small score nudge below RANK_SWAP_HYSTERESIS_PTS should keep old rank');
    assert.equal(heldRank4.previousRank, 4);
    assert.equal(heldRank4.rankDelta, 0);

    // Now give rank4 a decisive score jump (+10 votes = +25 pts >= RANK_SWAP_HYSTERESIS_PTS)
    const promotedFeed = composeMlNewsFeed({
      symbol: 'ETHUSDT',
      telemetry: snap,
      horizon,
      reinforcement: rl,
      geopolitics: geo,
      combinedAlert: combined,
      nowMs: now + 10000,
      realEventsOnly: false,
      scenarioArticles: scenarioArticles.map((s) =>
        s.id === rank4Id ? { ...s, importanceScore: 99.0 } : s
      ),
      previousRanks: prevRanks,
      rankDwellCounts: dwellCounts,
      articleVotes: { [rank4Id]: 10 },
    });

    const promotedArt = promotedFeed.find((a) => a.id === rank4Id);
    assert.ok(promotedArt);
    assert.ok(promotedArt.importanceRank < 4, `Expected rank4 to climb above #4, got #${promotedArt.importanceRank}`);
    assert.equal(promotedArt.previousRank, 4);
    assert.equal(promotedArt.rankDelta, 4 - promotedArt.importanceRank);
    assert.ok(RANK_SWAP_HYSTERESIS_PTS >= 6.5);
  });
});
