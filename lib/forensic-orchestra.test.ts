import test from 'node:test';
import assert from 'node:assert/strict';
import {
  diagnoseBitLanes,
  PaperOrchestraForensicWriter,
  TRADE_EXECUTION_ENABLED,
  FORENSIC_EPSILON,
  LANE_SPECS,
} from './forensic-orchestra';

test('TRADE_EXECUTION_ENABLED is permanently locked false', () => {
  assert.equal(TRADE_EXECUTION_ENABLED, false);
});

test('diagnoseBitLanes correctly diagnoses WIN and FAIL bit shifts', () => {
  // Same state: zero flips, passed
  const preWord = BigInt('0x8080808080808080');
  const postWord = BigInt('0x8080808080808080');
  const winDiag = diagnoseBitLanes(preWord, postWord, true, 0.002);
  assert.equal(winDiag.xorBits, 0);
  assert.equal(winDiag.maxShift, 0);
  assert.match(winDiag.diagnosis, /stayed aligned/);

  // Divergent state: RVOL lane shifted by 0x40 (64)
  const shiftedPost = BigInt('0xc080808080808080');
  const failDiag = diagnoseBitLanes(preWord, shiftedPost, false, 0.035);
  assert.equal(failDiag.dominantLane, 'RVOL_LANE');
  assert.ok(failDiag.maxShift > 0);
  assert.ok(failDiag.xorBits > 0);
  assert.match(failDiag.diagnosis, /over-projected upside/);
});

test('PaperOrchestraForensicWriter reviews settled predictions, accumulates wins/fails and attributes bit lanes', () => {
  const writer = new PaperOrchestraForensicWriter();
  assert.equal(writer.noTrading, false);
  assert.equal(writer.wins, 0);
  assert.equal(writer.fails, 0);

  // Review a winning case within epsilon
  const winCase = writer.reviewSettledPrediction({
    timestampMs: 1700000000000,
    country: 'United States',
    windowTier: '1y',
    predMove: 0.012,
    actualMove: 0.010,
    preWord64: BigInt('0x5040302010000000'),
    postWord64: BigInt('0x5040302010000000'),
    scoreAfter: 99.2,
    punishmentDelta: 0,
    epsilon: FORENSIC_EPSILON,
  });

  assert.equal(winCase.passed, true);
  assert.equal(writer.wins, 1);
  assert.equal(writer.fails, 0);

  // Review a failing case outside epsilon
  const failCase = writer.reviewSettledPrediction({
    timestampMs: 1700000005000,
    country: 'Japan',
    windowTier: '2y',
    predMove: -0.045,
    actualMove: 0.010,
    preWord64: BigInt('0x5040302010000000'),
    postWord64: BigInt('0x9040302010000000'),
    scoreAfter: 92.5,
    punishmentDelta: 6.7,
    epsilon: FORENSIC_EPSILON,
  });

  assert.equal(failCase.passed, false);
  assert.equal(writer.wins, 1);
  assert.equal(writer.fails, 1);
  assert.ok(writer.laneFailCounts['RVOL_LANE'] >= 1);
});

test('PaperOrchestraForensicWriter produces SKILLS.md and RESEARCH_PAPER.md with guardrails', () => {
  const writer = new PaperOrchestraForensicWriter();
  writer.reviewSettledPrediction({
    timestampMs: Date.now(),
    country: 'United Kingdom',
    windowTier: '1y',
    predMove: 0.005,
    actualMove: 0.007,
    preWord64: BigInt('0x1234567890abcdef'),
    postWord64: BigInt('0x1234567890abcdef'),
    scoreAfter: 98.4,
    punishmentDelta: 0,
  });

  const skillsMd = writer.generateSkillsMarkdown({
    rollbacks: 1,
    activeHex64: '1234567890abcdef',
    score: 98.4,
  });
  assert.match(skillsMd, /TRADE_EXECUTION_ENABLED = false/);
  assert.match(skillsMd, /Bit-Lane Reliability Attribution/);
  assert.match(skillsMd, /What Went Right/);
  assert.match(skillsMd, /What Went Wrong/);

  const researchPaperMd = writer.generateResearchPaperMarkdown({
    rollbacks: 1,
    symbol: 'BTCUSDT',
    horizonTier: '1y',
  });
  assert.match(researchPaperMd, /Empirical Summary/);
  assert.match(researchPaperMd, /Policy Statement/);
  assert.match(researchPaperMd, /TRADE_EXECUTION_ENABLED = false/);
});

test('composeSelfAuthoredArticle outputs complete journalistic article with non-directional integrity', () => {
  const writer = new PaperOrchestraForensicWriter();
  const art = writer.composeSelfAuthoredArticle({
    country: 'Saudi Arabia',
    symbol: 'BTCUSDT',
    windowTier: '1y',
    rvol: 2.15,
    newsScore: 0.58,
    predMove: 0.014,
    score: 96.8,
    hex64: 'feedbeef01020304',
    stance: 'ACCUMULATION',
    failsInLast8: 0,
    nowMs: 1700000000000,
  });

  assert.equal(art.category, 'FORENSIC_INTELLIGENCE');
  assert.equal(art.templateId, 'FORENSIC_INTELLIGENCE');
  assert.ok(art.headline.includes('Saudi Arabia'));
  assert.ok(art.headline.includes('BTCUSDT') || art.headline.includes('1y'));
  assert.equal(art.bodyParagraphs.length, 4);
  assert.ok(art.bodyParagraphs[0].includes('INTELLIGENCE REPORT'));
  assert.ok(art.bodyParagraphs[1].includes('WHAT WENT RIGHT'));
  assert.ok(art.bodyParagraphs[2].includes('WHAT WENT WRONG'));
  assert.ok(art.bodyParagraphs[3].includes('NEXT-MOVE SYNTHESIS'));
  assert.ok(art.talkScript.length > 20);
  assert.ok(art.importanceScore >= 15 && art.importanceScore <= 100);
  assert.ok(art.likelihoodPct >= 10 && art.likelihoodPct <= 100);
  assert.ok(art.sources.length >= 3);
});
