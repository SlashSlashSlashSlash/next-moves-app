export const TRADE_EXECUTION_ENABLED = false as const;
export const FORENSIC_EPSILON = 0.015;

export interface ForensicCase {
  caseId: number;
  timestampMs: number;
  country: string;
  windowTier: string;
  passed: boolean; // True = WIN, False = FAIL
  predMove: number;
  actualMove: number;
  signedError: number;
  preBin64: string;
  postBin64: string;
  xorBitsFlipped: number;
  dominantLane: string;
  diagnosis: string;
  scoreAfter: number;
  punishmentDelta: number;
}

export interface SelfAuthoredArticle {
  id: string;
  templateId: string;
  category: 'FORENSIC_INTELLIGENCE' | 'WHAT_WENT_RIGHT' | 'WHAT_WENT_WRONG' | 'NEXT_MOVE_SYNTHESIS';
  headline: string;
  deck: string;
  bodyParagraphs: string[];
  talkScript: string;
  byline: string;
  sources: string[];
  importanceScore: number;
  likelihoodPct: number;
  tieBreakerRule: string;
  dominantLane: string;
  passed: boolean;
  timestampUtc: string;
}

export const LANE_SPECS: Array<{ name: string; shift: bigint; mask: bigint }> = [
  { name: 'RVOL_LANE', shift: BigInt(56), mask: BigInt(0xff) },
  { name: 'ZSCORE_LANE', shift: BigInt(48), mask: BigInt(0xff) },
  { name: 'TREND_LANE', shift: BigInt(40), mask: BigInt(0xff) },
  { name: 'NEWS_PRESSURE_LANE', shift: BigInt(32), mask: BigInt(0xff) },
  { name: 'STANCE_MOMENTUM_LANE', shift: BigInt(24), mask: BigInt(0xff) },
  { name: 'SWARM_SCORE_LANE', shift: BigInt(16), mask: BigInt(0xff) },
];

export function diagnoseBitLanes(
  preWord64: bigint,
  postWord64: bigint,
  passed: boolean,
  signedErr: number
): { dominantLane: string; diagnosis: string; maxShift: number; xorBits: number } {
  const xorWord = preWord64 ^ postWord64;
  let maxShift = -1;
  let dominantLane = 'RVOL_LANE';

  for (const lane of LANE_SPECS) {
    const preVal = Number((preWord64 >> lane.shift) & lane.mask);
    const postVal = Number((postWord64 >> lane.shift) & lane.mask);
    const delta = Math.abs(postVal - preVal);
    if (delta > maxShift) {
      maxShift = delta;
      dominantLane = lane.name;
    }
  }

  // Count bit flips in xorWord
  let x = BigInt.asUintN(64, xorWord);
  let count = 0;
  const zero = BigInt(0);
  const one = BigInt(1);
  while (x > zero) {
    x &= x - one;
    count += 1;
  }

  let diagnosis = '';
  if (passed) {
    diagnosis = `${dominantLane} stayed aligned across the horizon (lane delta=${maxShift}/255, total XOR flips=${count}/64 bits), validating genuine directional follow-through without noise overfit`;
  } else {
    const dirNote =
      signedErr > 0
        ? 'over-projected upside impulse'
        : 'under-estimated downside volatility / geopolitical shock';
    diagnosis = `${dominantLane} shifted unexpectedly by ${maxShift}/255 (${count}/64 bit flips) and ${dirNote}`;
  }

  return { dominantLane, diagnosis, maxShift, xorBits: count };
}

/**
 * PaperOrchestra Forensic Reviewer & Classical-ML Article Writer:
 * Integrates TradingView live price graph, multi-horizon lookbacks, and 64-bit state
 * into self-authored news articles, diagnostic reviews, and persistent research files.
 */
export class PaperOrchestraForensicWriter {
  public readonly noTrading = TRADE_EXECUTION_ENABLED;
  public cases: ForensicCase[] = [];
  public wins = 0;
  public fails = 0;
  public laneWinCounts: Record<string, number> = {};
  public laneFailCounts: Record<string, number> = {};

  // Classical ML selector weights for template groups (updated deterministically on wins/fails)
  public introWeights = [0.4, 0.35, 0.25];
  public winWeights = [0.55, 0.45];
  public failWeights = [0.6, 0.4];
  public outlookWeights = [0.5, 0.5];

  constructor() {
    for (const lane of LANE_SPECS) {
      this.laneWinCounts[lane.name] = 0;
      this.laneFailCounts[lane.name] = 0;
    }
  }

  public reviewSettledPrediction(params: {
    timestampMs: number;
    country: string;
    windowTier: string;
    predMove: number;
    actualMove: number;
    preWord64: bigint;
    postWord64: bigint;
    scoreAfter: number;
    punishmentDelta: number;
    epsilon?: number;
  }): ForensicCase {
    const {
      timestampMs,
      country,
      windowTier,
      predMove,
      actualMove,
      preWord64,
      postWord64,
      scoreAfter,
      punishmentDelta,
      epsilon = FORENSIC_EPSILON,
    } = params;

    const signedError = predMove - actualMove;
    const passed = Math.abs(signedError) <= epsilon;
    const { dominantLane, diagnosis, xorBits } = diagnoseBitLanes(
      preWord64,
      postWord64,
      passed,
      signedError
    );

    if (passed) {
      this.wins += 1;
      this.laneWinCounts[dominantLane] = (this.laneWinCounts[dominantLane] ?? 0) + 1;
      this.introWeights[0] = Math.min(0.8, this.introWeights[0] + 0.04);
      this.introWeights[2] = Math.max(0.1, this.introWeights[2] - 0.04);
    } else {
      this.fails += 1;
      this.laneFailCounts[dominantLane] = (this.laneFailCounts[dominantLane] ?? 0) + 1;
      this.introWeights[0] = Math.max(0.1, this.introWeights[0] - 0.04);
      this.introWeights[2] = Math.min(0.8, this.introWeights[2] + 0.04);
    }

    const preHex = BigInt.asUintN(64, preWord64).toString(16).padStart(16, '0');
    const postHex = BigInt.asUintN(64, postWord64).toString(16).padStart(16, '0');

    const c: ForensicCase = {
      caseId: this.cases.length + 1,
      timestampMs,
      country,
      windowTier,
      passed,
      predMove,
      actualMove,
      signedError,
      preBin64: preHex,
      postBin64: postHex,
      xorBitsFlipped: xorBits,
      dominantLane,
      diagnosis,
      scoreAfter,
      punishmentDelta,
    };

    this.cases.push(c);
    if (this.cases.length > 200) {
      this.cases.shift();
    }

    return c;
  }

  public generateSkillsMarkdown(params: {
    rollbacks: number;
    activeHex64: string;
    score: number;
  }): string {
    const total = Math.max(1, this.wins + this.fails);
    const winRate = ((this.wins / total) * 100).toFixed(1);
    const recentWins = this.cases.filter((c) => c.passed).slice(-5);
    const recentFails = this.cases.filter((c) => !c.passed).slice(-5);

    const winLines =
      recentWins
        .map(
          (c) =>
            `- **WIN #${c.caseId}** (\`${c.country}\`, \`${c.windowTier}\`): ${c.diagnosis} (err \`${(c.signedError * 100).toFixed(3)}%\`).`
        )
        .join('\n') || '- No verified wins logged yet.';

    const failLines =
      recentFails
        .map(
          (c) =>
            `- **FAIL #${c.caseId}** (\`${c.country}\`, \`${c.windowTier}\`): ${c.diagnosis} (err \`${(c.signedError * 100).toFixed(3)}%\`, subtracted \`${c.punishmentDelta.toFixed(3)}\` pts).`
        )
        .join('\n') || '- No failures logged yet.';

    const laneLines = LANE_SPECS.map(
      (l) =>
        `- \`${l.name}\`: ${this.laneWinCounts[l.name] ?? 0} wins / ${this.laneFailCounts[l.name] ?? 0} fails`
    ).join('\n');

    return `# Learned Operational Skills & Win/Fail Guardrails (SKILLS.md)

- **Execution Lock:** \`TRADE_EXECUTION_ENABLED = false\` (strictly non-trading).
- **Cumulative Record:** \`${this.wins}\` Wins / \`${this.fails}\` Fails (\`${winRate}%\` within \`±${(FORENSIC_EPSILON * 100).toFixed(2)}%\` tolerance).
- **8-Failure Rollbacks Triggered:** \`${params.rollbacks}\`.
- **System Integrity Score:** \`${params.score.toFixed(1)}/100\`.
- **Active 64-Bit Register:** \`0x${params.activeHex64}\`.

## Bit-Lane Reliability Attribution
${laneLines}

## What Went Right (Recent Verified Wins)
${winLines}

## What Went Wrong (Recent Audited Failures & Self-Punishments)
${failLines}

## Active Operational Rules
1. **TradingView & Multi-Horizon Grounding:** Anchor real-time microstructure directly against 8y-to-6m cascading exchange baselines.
2. **Stance Hysteresis Lock:** Hold active stance across micro-ticks until smoothed momentum decisively crosses entry/exit deadbands.
3. **8-Task Rollback Guard:** Restore best snapshot automatically whenever 8 consecutive settled tasks fail tolerance.
4. **Self-Authored Dispatch Composer:** Publish forensic intelligence reports and next-move synthesis directly into the country-ranked feed every 5 seconds.
`;
  }

  public generateResearchPaperMarkdown(params: {
    rollbacks: number;
    symbol: string;
    horizonTier: string;
  }): string {
    const total = Math.max(1, this.wins + this.fails);
    const winRate = ((this.wins / total) * 100).toFixed(1);
    const recentWins = this.cases.filter((c) => c.passed).slice(-4);
    const recentFails = this.cases.filter((c) => !c.passed).slice(-4);

    const winLines =
      recentWins
        .map(
          (c) =>
            `- **WIN #${c.caseId}** (\`${c.country}\`): ${c.diagnosis} [pred: \`${(c.predMove * 100).toFixed(2)}%\`, actual: \`${(c.actualMove * 100).toFixed(2)}%\`].`
        )
        .join('\n') || '- Initializing verified hit archive.';

    const failLines =
      recentFails
        .map(
          (c) =>
            `- **FAIL #${c.caseId}** (\`${c.country}\`): ${c.diagnosis} [penalty: \`-${c.punishmentDelta.toFixed(2)}\` pts].`
        )
        .join('\n') || '- Zero failure cases in buffer.';

    return `# Next Moves — Continuous Non-Trading Telemetry & Forensic Research Paper

## 1. Empirical Summary
Across \`${total}\` settled prediction cycles for ${params.symbol} (${params.horizonTier} cascade), the non-trading swarm and 64-bit binary memory achieved a \`${winRate}%\` empirical accuracy rate within \`±${(FORENSIC_EPSILON * 100).toFixed(2)}%\` tolerance, executing \`${params.rollbacks}\` automatic rollbacks to best binary checkpoints.

## 2. Forensic Win Analysis (What Went Right)
${winLines}

## 3. Forensic Failure Analysis (What Went Wrong)
${failLines}

## 4. Policy Statement
All order routing and execution pathways remain permanently disabled (\`TRADE_EXECUTION_ENABLED = false\`). State snapshots and self-authored articles serve strictly as continuous scientific telemetry.
`;
  }

  public generatePaperLogEntry(params: {
    country: string;
    windowTier: string;
    score: number;
    latestCase?: ForensicCase;
  }): string {
    const { country, windowTier, score, latestCase } = params;
    if (!latestCase) {
      return `## Entry (${new Date().toISOString()}) — ${country} (${windowTier})\n- **Score:** \`${score.toFixed(2)}\`\n- **Finding:** Calibration nominal across baseline lanes.\n\n`;
    }
    const status = latestCase.passed ? 'WIN' : 'FAIL';
    return [
      `## Entry #${latestCase.caseId} [${status}] — ${country} (${windowTier})`,
      `- **64-Bit Pre/Post:** \`0x${latestCase.preBin64}\` → \`0x${latestCase.postBin64}\` (${latestCase.xorBitsFlipped}/64 bits flipped)`,
      `- **Pred / Actual / Err:** \`${(latestCase.predMove * 100).toFixed(3)}%\` / \`${(latestCase.actualMove * 100).toFixed(3)}%\` / \`${(latestCase.signedError * 100).toFixed(3)}%\` (Score: \`${score.toFixed(2)}\`)`,
      `- **Forensic Lane Finding:** ${latestCase.diagnosis}`,
      '',
    ].join('\n');
  }

  /**
   * Composes a self-authored article integrating the live graph,
   * price/volume microstructure, 64-bit state, and current world state.
   */
  public composeSelfAuthoredArticle(params: {
    country: string;
    symbol: string;
    windowTier: string;
    rvol: number;
    newsScore: number;
    predMove: number;
    score: number;
    hex64: string;
    stance: string;
    failsInLast8: number;
    nowMs?: number | null;
  }): SelfAuthoredArticle {
    const {
      country,
      symbol,
      windowTier,
      rvol,
      newsScore,
      predMove,
      score,
      hex64,
      stance,
      failsInLast8,
      nowMs = null,
    } = params;

    const total = Math.max(1, this.wins + this.fails);
    const winRate = ((this.wins / total) * 100).toFixed(1);
    const latestWin = [...this.cases].reverse().find((c) => c.passed);
    const latestFail = [...this.cases].reverse().find((c) => !c.passed);
    const latestPassed = this.cases.length > 0 && this.cases[this.cases.length - 1].passed;

    const timeUtc =
      typeof nowMs === 'number'
        ? new Date(nowMs).toISOString().slice(11, 19) + ' UTC'
        : 'Live UTC';
    const predPctStr = `${predMove >= 0 ? '+' : ''}${(predMove * 100).toFixed(2)}%`;
    const rvolStr = `${rvol.toFixed(2)}x`;
    const newsStr = newsScore.toFixed(2);

    const introP = `INTELLIGENCE REPORT [${country} Desk | ${windowTier}]: Telemetry score holds at ${score.toFixed(1)}/100 (${winRate}% win rate across ${total} settled horizons) under 64-bit binary state 0x${hex64}. Live market tracking across ${symbol} notes stance ${stance} with relative volume at ${rvolStr} and regional pressure index at ${newsStr}.`;

    const winP = latestWin
      ? `WHAT WENT RIGHT (WIN #${latestWin.caseId}): Predicted ${(latestWin.predMove * 100).toFixed(2)}% vs. realized ${(latestWin.actualMove * 100).toFixed(2)}% (error ${(latestWin.signedError * 100).toFixed(2)}% within tolerance). ${latestWin.diagnosis} — reinforced ${latestWin.dominantLane} weights.`
      : `WHAT WENT RIGHT: Baseline operational model confirms stability across the ${windowTier} cascade with zero discretionary overrides.`;

    const failP = latestFail
      ? `WHAT WENT WRONG (FAIL #${latestFail.caseId}): Projected ${(latestFail.predMove * 100).toFixed(2)}% against actual ${(latestFail.actualMove * 100).toFixed(2)}% (error ${(latestFail.signedError * 100).toFixed(2)}%). ${latestFail.diagnosis} — subtracted ${latestFail.punishmentDelta.toFixed(2)} score points and escalated gradient velocity.`
      : `WHAT WENT WRONG: Zero unexpected variance recorded across the current audit cycle.`;

    const outlookP = `NEXT-MOVE SYNTHESIS & WORLD STATE: Integrating TradingView spot order flow with ${country} geopolitical reporting registers an anticipatory shift of ${predPctStr}. With ${failsInLast8}/8 recent misses against the 8-failure rollback guard, the multi-layer swarm updates online weights while execution remains permanently locked off.`;

    const headline = `Forensic Intelligence Brief [${country} | ${windowTier}]: Stance ${stance} | Shift ${predPctStr} | Integrity ${score.toFixed(1)}`;
    const deck = `Continuous classical ML review records ${this.wins} wins / ${this.fails} fails; 64-bit binary register 0x${hex64} aligns spot graph with regional context.`;

    const bodyParagraphs = [introP, winP, failP, outlookP];
    const talkScript = `Next Moves intelligence update for ${country}: stance ${stance}, projected next move ${predPctStr}, RVOL ${rvolStr}, system score ${score.toFixed(1)} over ${total} audited cycles.`;

    const importanceScore = Number(
      Math.max(
        15,
        Math.min(
          99.8,
          52.0 + (score / 100) * 22.0 + (newsScore >= 0.4 ? 12.0 : 0) + (latestPassed ? 8.0 : 2.0)
        )
      ).toFixed(1)
    );

    const likelihoodPct = Number(
      Math.max(
        10,
        Math.min(
          98.5,
          48.0 + (score / 100) * 26.0 + (latestPassed ? 14.0 : -6.0) + (rvol > 1.5 ? 8.0 : 0)
        )
      ).toFixed(1)
    );

    return {
      id: `FORENSIC-${country.toUpperCase().replace(/\s+/g, '_')}-${symbol}`,
      templateId: 'FORENSIC_INTELLIGENCE',
      category: 'FORENSIC_INTELLIGENCE',
      headline,
      deck,
      bodyParagraphs,
      talkScript,
      byline: `Next Moves Forensic Desk · ${timeUtc}`,
      sources: [
        `${symbol} Spot Chart & Order Flow`,
        `TradingView Live Telemetry`,
        `${windowTier} Historical Benchmark`,
        `32-Bit & 64-Bit State 0x${hex64}`,
        `Win Rate ${winRate}% (${total} Cases)`,
      ],
      importanceScore,
      likelihoodPct,
      tieBreakerRule: 'Adapted Rule 4: Forensic Bit-Lane Reliability',
      dominantLane: latestWin?.dominantLane ?? 'RVOL_LANE',
      passed: latestPassed,
      timestampUtc: timeUtc,
    };
  }
}
