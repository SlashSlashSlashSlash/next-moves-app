export type PrismTokenType =
  | 'plain'
  | 'rvol'
  | 'likelihood'
  | 'ticker'
  | 'solar'
  | 'time_window'
  | 'signal';

export interface PrismToken {
  type: PrismTokenType;
  value: string;
}

const TOKEN_RULES: Array<{ type: PrismTokenType; regex: RegExp }> = [
  { type: 'rvol', regex: /\b\d+(?:\.\d+)?x\s*(?:RVOL|normal pace|turnover)?|\bRVOL\b/i },
  { type: 'likelihood', regex: /\b\d{1,3}(?:\.\d+)?%\s*(?:Likely|accuracy|confidence)?/i },
  { type: 'ticker', regex: /\b(?:BTC|ETH|SOL|PAXG|XRP|BNB|ADA|AVAX|LINK|DOGE)USDT\b/ },
  { type: 'solar', regex: /\b(?:solar(?:\s+panels?)?|MJ\/m²|clean\s+energy|renewable|microgrid)\b/i },
  { type: 'time_window', regex: /\b\d{2}:\d{2}[–-]\d{2}:\d{2}\s*UTC\b/ },
  { type: 'signal', regex: /\b(?:ALERT|HOLD|CO_SURGE|COUPLED_DRIFT|DIVERGENT_HEDGE|AI Prediction)\b/ },
];

/**
 * Lightweight offline Prism-style tokenizer for highlighting telemetry,
 * likelihoods, solar ties, and UTC windows without external CDN dependencies.
 */
export function tokenizeWithPrism(text: string): PrismToken[] {
  if (!text) return [];
  const tokens: PrismToken[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    let bestIdx = -1;
    let bestLen = 0;
    let bestType: PrismTokenType = 'plain';

    for (const rule of TOKEN_RULES) {
      const m = rule.regex.exec(remaining);
      if (m && (bestIdx === -1 || m.index < bestIdx)) {
        bestIdx = m.index;
        bestLen = m[0].length;
        bestType = rule.type;
      }
    }

    if (bestIdx === -1 || bestLen === 0) {
      tokens.push({ type: 'plain', value: remaining });
      break;
    }

    if (bestIdx > 0) {
      tokens.push({ type: 'plain', value: remaining.slice(0, bestIdx) });
    }
    tokens.push({ type: bestType, value: remaining.slice(bestIdx, bestIdx + bestLen) });
    remaining = remaining.slice(bestIdx + bestLen);
  }

  return tokens;
}
