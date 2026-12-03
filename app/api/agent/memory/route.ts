import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

const MEMORY_DIR = path.join(process.cwd(), 'agent_memory');
const SKILLS_PATH = path.join(MEMORY_DIR, 'SKILLS.md');
const PAPER_PATH = path.join(MEMORY_DIR, 'RESEARCH_PAPER.md');
const PAPER_LOG_PATH = path.join(MEMORY_DIR, 'PAPER_LOG.md');

export async function GET() {
  try {
    const [skills, paper, paperLog] = await Promise.all([
      fs.readFile(SKILLS_PATH, 'utf8').catch(() => null),
      fs.readFile(PAPER_PATH, 'utf8').catch(() => null),
      fs.readFile(PAPER_LOG_PATH, 'utf8').catch(() => null),
    ]);
    return NextResponse.json({ skills, paper, paperLog });
  } catch {
    return NextResponse.json({ skills: null, paper: null, paperLog: null });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      symbol?: string;
      step?: number;
      reinforcementScore?: number;
      punishmentTotal?: number;
      preBinary?: string;
      postBinary?: string;
      preBinary32?: string;
      residualError?: number;
      weights?: number[];
      horizonTier?: string;
      countryName?: string;
      newsScore?: number;
      rvol?: number;
      forensicSkillsMd?: string;
      researchPaperMd?: string;
      paperLogEntry?: string;
    };

    await fs.mkdir(MEMORY_DIR, { recursive: true });

    const step = Number(body.step ?? 0);
    const score = Number(body.reinforcementScore ?? 100).toFixed(2);
    const punishmentTotal = Number(body.punishmentTotal ?? 0).toFixed(2);
    const weights = Array.isArray(body.weights) ? body.weights : [];
    const symbol = String(body.symbol ?? 'BTCUSDT');
    const horizonTier = String(body.horizonTier ?? '1Y');
    const countryName = String(body.countryName ?? 'United States');
    const newsScore = Number(body.newsScore ?? 0).toFixed(2);
    const rvol = Number(body.rvol ?? 1).toFixed(2);
    const preBinary = String(body.preBinary ?? '000000000000');
    const postBinary = String(body.postBinary ?? '000000000000');
    const preBinary32 = String(body.preBinary32 ?? '00000000000000000000000000000000');
    const residualError = Number(body.residualError ?? 0).toFixed(4);
    const nowIso = new Date().toISOString();

    const skillsContent =
      body.forensicSkillsMd && body.forensicSkillsMd.trim().length > 20
        ? body.forensicSkillsMd
        : [
            '# Next Moves — Learned Agent Skills (SKILLS.md)',
            `UPDATED_AT: ${nowIso}`,
            `SYMBOL: ${symbol}`,
            `HORIZON_ANCHOR: ${horizonTier}`,
            `STEP: ${step}`,
            `REINFORCEMENT_SCORE: ${score}`,
            `CUMULATIVE_PUNISHMENT: ${punishmentTotal}`,
            `PRE_BINARY_12: ${preBinary}`,
            `POST_BINARY_12: ${postBinary}`,
            `PRE_BINARY_32: ${preBinary32}`,
            `WEIGHTS: ${JSON.stringify(weights)}`,
            'POLICY: NO_TRADING_LOCK = true (Strictly non-executing observational agent).',
            'RULE: Save fused 32-bit pre-prediction binary numeral, compare post-observation error against tolerance 0.015, subtract punishment score on misses, and rank news/talk templates with zero AI models.',
          ].join('\n') + '\n';

    const paperContent =
      body.researchPaperMd && body.researchPaperMd.trim().length > 20
        ? body.researchPaperMd
        : [
            '# Next Moves — Continuous Non-Trading Adaptation Ledger',
            '',
            `## Snapshot at Step ${step} (${nowIso})`,
            `- **Asset & Cascading Horizon:** ${symbol} anchored at ${horizonTier}`,
            `- **Integrity Score:** ${score} / 100 (Cumulative Punishment: -${punishmentTotal}, Residual Error: ${residualError})`,
            `- **32-Bit Binary Pre-Snapshot:** \`${preBinary32}\``,
            `- **12-Bit Checkpoint:** Pre \`${preBinary}\` vs. Post \`${postBinary}\``,
            `- **Microstructure & Geopolitical Inputs:** RVOL ${rvol}x · ${countryName} Daily News Score ${newsScore}`,
            `- **Online Deep Feature Weights:** \`${JSON.stringify(weights)}\``,
            '- **Execution Policy:** Permanently disabled (`NO_TRADING_LOCK = true`).',
          ].join('\n') + '\n';

    const writeTasks: Array<Promise<unknown>> = [
      fs.writeFile(SKILLS_PATH, skillsContent, 'utf8'),
      fs.writeFile(PAPER_PATH, paperContent, 'utf8'),
    ];

    if (body.paperLogEntry && body.paperLogEntry.trim().length > 0) {
      writeTasks.push(
        fs.appendFile(PAPER_LOG_PATH, body.paperLogEntry.trimEnd() + '\n\n', 'utf8')
      );
    }

    await Promise.all(writeTasks);

    return NextResponse.json({ saved: true, step });
  } catch (err) {
    return NextResponse.json(
      { saved: false, error: err instanceof Error ? err.message : 'Write failed' },
      { status: 500 }
    );
  }
}
