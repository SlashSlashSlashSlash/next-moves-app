import { clamp01 } from './adaptive-engine';

export interface CountryProfile {
  code: string;
  name: string;
  gdeltQuery: string;
  rssQuery: string;
  hl?: string;
  gl?: string;
  ceid?: string;
  keywords: string[];
}

export const SUPPORTED_COUNTRIES: CountryProfile[] = [
  {
    code: 'US',
    name: 'United States',
    gdeltQuery: '(United States OR Pentagon OR NORAD) (conflict OR military OR sanctions OR airspace OR cyberattack)',
    rssQuery: 'United States military security conflict sanctions emergency',
    keywords: ['united states', 'u.s.', 'pentagon', 'nato', 'sanctions', 'missile', 'cyberattack', 'airspace', 'conflict', 'war'],
  },
  {
    code: 'UA',
    name: 'Ukraine',
    gdeltQuery: '(Ukraine OR Kyiv OR Black Sea) (missile OR drone OR strike OR frontline OR mobilization)',
    rssQuery: 'Ukraine war missile strike frontline security',
    keywords: ['ukraine', 'kyiv', 'missile', 'drone', 'strike', 'air raid', 'frontline', 'artillery', 'war', 'black sea'],
  },
  {
    code: 'IL',
    name: 'Israel',
    gdeltQuery: '(Israel OR Tel Aviv OR Red Sea) (missile OR strike OR alert OR ceasefire OR mobilization)',
    rssQuery: 'Israel security conflict missile alert regional',
    keywords: ['israel', 'tel aviv', 'missile', 'strike', 'airspace', 'alert', 'mobilization', 'conflict', 'red sea', 'war'],
  },
  {
    code: 'TW',
    name: 'Taiwan',
    gdeltQuery: '(Taiwan OR Taipei OR Taiwan Strait) (airspace OR naval OR drill OR blockade OR military)',
    rssQuery: 'Taiwan Strait military airspace naval security',
    keywords: ['taiwan', 'taipei', 'strait', 'airspace', 'naval', 'blockade', 'military', 'drill', 'escalation', 'defense'],
  },
  {
    code: 'SA',
    name: 'Saudi Arabia',
    gdeltQuery: '(Saudi Arabia OR Riyadh OR Aramco OR Persian Gulf) (oil OR drone OR missile OR security OR OPEC)',
    rssQuery: 'Saudi Arabia security oil Aramco missile regional conflict',
    keywords: ['saudi arabia', 'riyadh', 'aramco', 'persian gulf', 'oil', 'opec', 'houthi', 'red sea', 'security', 'drone'],
  },
  {
    code: 'CN',
    name: 'China',
    gdeltQuery: '(China OR Beijing OR South China Sea) (military OR naval OR sanctions OR Taiwan Strait OR drill)',
    rssQuery: 'China military naval security South China Sea sanctions',
    keywords: ['china', 'beijing', 'pla', 'south china sea', 'taiwan strait', 'naval', 'sanctions', 'military', 'airspace', 'security'],
  },
  {
    code: 'RU',
    name: 'Russia',
    gdeltQuery: '(Russia OR Moscow OR Kremlin) (military OR sanctions OR missile OR nuclear OR energy)',
    rssQuery: 'Russia military sanctions security missile energy conflict',
    keywords: ['russia', 'moscow', 'kremlin', 'sanctions', 'missile', 'nuclear', 'mobilization', 'energy', 'oil', 'military'],
  },
  {
    code: 'IR',
    name: 'Iran',
    gdeltQuery: '(Iran OR Tehran OR Strait of Hormuz) (nuclear OR missile OR drone OR sanctions OR IRGC)',
    rssQuery: 'Iran nuclear missile drone Strait of Hormuz sanctions IRGC',
    keywords: ['iran', 'tehran', 'strait of hormuz', 'hormuz', 'nuclear', 'missile', 'drone', 'irgc', 'sanctions', 'red sea'],
  },
  {
    code: 'GB',
    name: 'United Kingdom',
    gdeltQuery: '(United Kingdom OR Britain OR Royal Navy) (defense OR security OR sanctions OR threat OR cyber)',
    rssQuery: 'United Kingdom defense security conflict threat',
    keywords: ['uk', 'britain', 'british', 'royal navy', 'raf', 'sanctions', 'defense', 'cyber', 'security', 'conflict'],
  },
  {
    code: 'PL',
    name: 'Poland',
    gdeltQuery: '(Poland OR Warsaw OR NATO eastern flank) (airspace OR border OR military OR alert)',
    rssQuery: 'Poland NATO airspace border security military',
    keywords: ['poland', 'warsaw', 'nato', 'airspace', 'border', 'scramble', 'missile', 'defense', 'alert'],
  },
  {
    code: 'KR',
    name: 'South Korea',
    gdeltQuery: '(South Korea OR Seoul OR Korean Peninsula) (missile OR drill OR alert OR military)',
    rssQuery: 'South Korea missile defense security peninsula',
    keywords: ['south korea', 'seoul', 'peninsula', 'missile', 'launch', 'ballistic', 'alert', 'military', 'defense'],
  },
  {
    code: 'JP',
    name: 'Japan',
    gdeltQuery: '(Japan OR Tokyo OR East China Sea) (missile OR airspace OR maritime OR defense)',
    rssQuery: 'Japan defense maritime missile airspace security',
    keywords: ['japan', 'tokyo', 'maritime', 'missile', 'airspace', 'defense', 'self-defense', 'eez', 'security'],
  },
  {
    code: 'DE',
    name: 'Germany',
    gdeltQuery: '(Germany OR Berlin OR Bundeswehr) (defense OR infrastructure OR cyber OR sanctions)',
    rssQuery: 'Germany defense security infrastructure cyber conflict',
    keywords: ['germany', 'berlin', 'bundeswehr', 'sabotage', 'cyber', 'sanctions', 'defense', 'nato', 'energy'],
  },
  {
    code: 'FR',
    name: 'France',
    gdeltQuery: '(France OR Paris OR French Armed Forces) (military OR defense OR Sahel OR security OR naval)',
    rssQuery: 'France military defense security conflict Mediterranean',
    keywords: ['france', 'paris', 'french military', 'sahel', 'nato', 'defense', 'nuclear', 'security', 'naval'],
  },
  {
    code: 'IN',
    name: 'India',
    gdeltQuery: '(India OR New Delhi OR Indian Ocean) (border OR military OR maritime OR security)',
    rssQuery: 'India border maritime defense security alert',
    keywords: ['india', 'new delhi', 'border', 'lac', 'maritime', 'indian ocean', 'defense', 'security', 'alert'],
  },
  {
    code: 'TR',
    name: 'Turkey',
    gdeltQuery: '(Turkey OR Ankara OR Turkish Armed Forces) (Syria OR Black Sea OR Bosphorus OR military OR drone)',
    rssQuery: 'Turkey security military Bosphorus Black Sea drone conflict',
    keywords: ['turkey', 'ankara', 'bosphorus', 'black sea', 'syria', 'drone', 'bayraktar', 'military', 'nato', 'security'],
  },
  {
    code: 'EG',
    name: 'Egypt',
    gdeltQuery: '(Egypt OR Cairo OR Suez Canal) (Red Sea OR Sinai OR security OR military OR maritime)',
    rssQuery: 'Egypt Suez Canal security Red Sea military maritime',
    keywords: ['egypt', 'cairo', 'suez canal', 'suez', 'red sea', 'sinai', 'maritime', 'military', 'security', 'border'],
  },
  {
    code: 'YE',
    name: 'Yemen',
    gdeltQuery: '(Yemen OR Sanaa OR Houthi OR Bab el-Mandeb) (missile OR drone OR shipping OR airstrike OR Red Sea)',
    rssQuery: 'Yemen Houthi missile drone Red Sea shipping Bab el-Mandeb',
    keywords: ['yemen', 'sanaa', 'houthi', 'bab el-mandeb', 'red sea', 'missile', 'drone', 'shipping', 'airstrike', 'blockade'],
  },
  {
    code: 'SY',
    name: 'Syria',
    gdeltQuery: '(Syria OR Damascus OR Golan Heights) (airstrike OR military OR conflict OR security OR foreign forces)',
    rssQuery: 'Syria conflict airstrike military security Damascus',
    keywords: ['syria', 'damascus', 'airstrike', 'military', 'golan heights', 'conflict', 'drone', 'forces', 'war', 'security'],
  },
  {
    code: 'LB',
    name: 'Lebanon',
    gdeltQuery: '(Lebanon OR Beirut OR Southern Lebanon) (border OR strike OR artillery OR ceasefire OR alert)',
    rssQuery: 'Lebanon Beirut border conflict strike security alert',
    keywords: ['lebanon', 'beirut', 'southern lebanon', 'border', 'strike', 'artillery', 'ceasefire', 'unifil', 'alert', 'conflict'],
  },
  {
    code: 'AE',
    name: 'United Arab Emirates',
    gdeltQuery: '(UAE OR Abu Dhabi OR Dubai OR Persian Gulf) (security OR maritime OR airspace OR energy OR defense)',
    rssQuery: 'UAE Abu Dhabi security maritime defense energy Persian Gulf',
    keywords: ['uae', 'emirates', 'abu dhabi', 'dubai', 'persian gulf', 'airspace', 'maritime', 'energy', 'security', 'defense'],
  },
  {
    code: 'QA',
    name: 'Qatar',
    gdeltQuery: '(Qatar OR Doha OR Al Udeid) (diplomacy OR gas OR ceasefire OR security OR airspace)',
    rssQuery: 'Qatar Doha diplomacy security gas energy mediator',
    keywords: ['qatar', 'doha', 'al udeid', 'gas', 'lng', 'ceasefire', 'diplomacy', 'security', 'airspace', 'energy'],
  },
  {
    code: 'IQ',
    name: 'Iraq',
    gdeltQuery: '(Iraq OR Baghdad OR Kurdistan) (drone OR base OR airstrike OR militia OR oil)',
    rssQuery: 'Iraq Baghdad security base drone militia oil',
    keywords: ['iraq', 'baghdad', 'kurdistan', 'drone', 'airstrike', 'militia', 'base', 'oil', 'security', 'conflict'],
  },
  {
    code: 'PK',
    name: 'Pakistan',
    gdeltQuery: '(Pakistan OR Islamabad OR Gwadar) (border OR military OR security OR Kashmir OR missile)',
    rssQuery: 'Pakistan border military security alert Balochistan',
    keywords: ['pakistan', 'islamabad', 'gwadar', 'border', 'loc', 'kashmir', 'missile', 'military', 'security', 'alert'],
  },
  {
    code: 'BR',
    name: 'Brazil',
    gdeltQuery: '(Brazil OR Brasilia OR Amazon) (security OR energy OR border OR military OR commodities)',
    rssQuery: 'Brazil security energy border trade commodities defense',
    keywords: ['brazil', 'brasilia', 'commodities', 'energy', 'border', 'security', 'trade', 'military', 'amazon', 'defense'],
  },
  {
    code: 'CA',
    name: 'Canada',
    gdeltQuery: '(Canada OR Ottawa OR Arctic) (NORAD OR defense OR security OR airspace OR sanctions)',
    rssQuery: 'Canada defense security Arctic NORAD airspace sanctions',
    keywords: ['canada', 'ottawa', 'arctic', 'norad', 'defense', 'security', 'airspace', 'sanctions', 'nato', 'military'],
  },
  {
    code: 'AU',
    name: 'Australia',
    gdeltQuery: '(Australia OR Canberra OR Indo-Pacific) (AUKUS OR maritime OR defense OR naval OR security)',
    rssQuery: 'Australia AUKUS defense maritime security Indo-Pacific naval',
    keywords: ['australia', 'canberra', 'aukus', 'indo-pacific', 'maritime', 'naval', 'defense', 'security', 'submarine'],
  },
  {
    code: 'MX',
    name: 'Mexico',
    gdeltQuery: '(Mexico OR Mexico City OR Border) (security OR military OR cartels OR trade OR energy)',
    rssQuery: 'Mexico security border military trade energy infrastructure',
    keywords: ['mexico', 'mexico city', 'border', 'security', 'military', 'energy', 'pemex', 'infrastructure', 'trade'],
  },
  {
    code: 'ID',
    name: 'Indonesia',
    gdeltQuery: '(Indonesia OR Jakarta OR Malacca Strait) (maritime OR naval OR security OR energy OR ASEAN)',
    rssQuery: 'Indonesia Malacca Strait maritime security naval ASEAN',
    keywords: ['indonesia', 'jakarta', 'malacca strait', 'maritime', 'naval', 'security', 'energy', 'asean', 'south china sea'],
  },
  {
    code: 'ZA',
    name: 'South Africa',
    gdeltQuery: '(South Africa OR Pretoria OR Cape Sea Route) (maritime OR shipping OR security OR energy OR BRICS)',
    rssQuery: 'South Africa maritime shipping security energy BRICS Cape route',
    keywords: ['south africa', 'pretoria', 'cape route', 'maritime', 'shipping', 'energy', 'brics', 'security', 'trade'],
  },
];

export interface RawGeoArticle {
  id?: string;
  title: string;
  url: string;
  source: string;
  publishedAtMs: number;
  origin:
    | 'GDELT'
    | 'GOOGLE_NEWS_RSS'
    | 'GOOGLE_GREEN_ENERGY'
    | 'MANUAL_HEADLINE'
    | 'UN_NEWS'
    | 'BBC_WORLD'
    | 'ALJAZEERA'
    | 'DW_WORLD'
    | 'DEFENSE_FEED'
    | 'RELIEFWEB'
    | 'USGS_QUAKE'
    | 'FRANCE24'
    | 'EURONEWS'
    | 'NHK_WORLD'
    | 'CNA_ASIA'
    | 'KYIV_INDEPENDENT'
    | 'WIKIMEDIA_EVENTS'
    | 'REDDIT_WORLD';
  corroborations?: number;
  sourceWeight?: number;
}

export type SentimentLabel = 'ESCALATION' | 'MIXED' | 'STABLE';

export interface ScoredGeoEvent {
  id: string;
  title: string;
  url: string;
  source: string;
  publishedAtMs: number;
  origin: RawGeoArticle['origin'];
  matchedTerms: string[];
  matchedStabilizing: string[];
  greenEnergyTerms?: string[];
  sentimentLabel: SentimentLabel;
  recencyWeight: number;
  corroborations: number;
  sourceWeight: number;
  eventScore: number; // 0 to 1
}

export const SOURCE_RELIABILITY: Record<string, number> = {
  un_news: 0.95,
  bbc_world: 0.90,
  aljazeera: 0.90,
  reliefweb: 0.90,
  google_news_country: 0.88,
  google_news_rss: 0.88,
  google_green_energy: 0.89,
  usgs_quake: 0.88,
  dw_world: 0.85,
  france24: 0.86,
  euronews: 0.85,
  nhk_world: 0.88,
  cna_asia: 0.86,
  kyiv_independent: 0.84,
  wikimedia_events: 0.82,
  reddit_world: 0.72,
  long_war_journal: 0.85,
  defense_feed: 0.85,
  gdelt_doc2: 0.82,
  gdelt_doc: 0.82,
};

export function tokenizeText(text: string): Set<string> {
  const clean = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'over', 'after', 'amid',
    'are', 'was', 'were', 'will', 'been', 'have', 'has', 'had', 'about', 'under', 'between'
  ]);
  const words = clean.split(/\s+/).filter((w) => w.length > 2 && !stopWords.has(w));
  return new Set(words);
}

export function computeJaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export class MultiSourceNewsPool {
  public readonly halfLifeSecs: number;
  public articles: RawGeoArticle[] = [];

  constructor(halfLifeSecs = 1800.0) {
    this.halfLifeSecs = halfLifeSecs;
  }

  public ingestItem(params: {
    sourceName: string;
    sourceWeight: number;
    title: string;
    url: string;
    publishedAtMs: number;
    origin: RawGeoArticle['origin'];
  }): boolean {
    const { sourceName, sourceWeight, title, url, publishedAtMs, origin } = params;
    const cleanTitle = title.trim();
    if (!cleanTitle) return false;
    const toks = tokenizeText(cleanTitle);
    if (toks.size === 0) return false;

    for (const existing of this.articles.slice(-150)) {
      const existingToks = tokenizeText(existing.title);
      const sim = computeJaccardSimilarity(toks, existingToks);
      if (sim >= 0.58) {
        existing.corroborations = (existing.corroborations ?? 1) + 1;
        existing.sourceWeight = Math.max(existing.sourceWeight ?? 0.75, sourceWeight);
        existing.publishedAtMs = Math.max(existing.publishedAtMs, publishedAtMs);
        return false;
      }
    }

    this.articles.push({
      id: `${origin}-${publishedAtMs}-${this.articles.length}`,
      title: cleanTitle,
      url,
      source: sourceName,
      publishedAtMs,
      origin,
      corroborations: 1,
      sourceWeight,
    });
    if (this.articles.length > 500) {
      this.articles = this.articles.slice(-500);
    }
    return true;
  }

  public computeNewsPressure(country: string, nowMs = Date.now()): number {
    const target = country.toLowerCase();
    let total = 0;
    for (const ev of this.articles) {
      const ageSec = Math.max(0, (nowMs - ev.publishedAtMs) / 1000);
      const decay = Math.pow(0.5, ageSec / this.halfLifeSecs);
      const countryMult = ev.title.toLowerCase().includes(target) ? 1.4 : 0.7;
      const weight = ev.sourceWeight ?? 0.8;
      const corrMult = 1.0 + 0.15 * Math.min(5, (ev.corroborations ?? 1) - 1);
      total += 0.25 * weight * decay * countryMult * corrMult;
    }
    return clamp01(total);
  }
}

export type ThreatSeverity = 'NOMINAL' | 'ELEVATED' | 'SEVERE' | 'CRITICAL';

export interface GeopoliticalAssessment {
  countryCode: string;
  countryName: string;
  newsScore: number; // Daily News Score 0 to 1
  sentimentLabel: SentimentLabel;
  severity: ThreatSeverity;
  matchedCount: number;
  excludedConfirmedCount: number;
  countryMatchedCount?: number;
  topThemes: string[];
  events: ScoredGeoEvent[];
  evaluatedAtMs: number;
}

const HIGH_SEVERITY_TERMS: Record<string, number> = {
  war: 0.28,
  missile: 0.26,
  strike: 0.24,
  nuclear: 0.34,
  invasion: 0.32,
  mobilization: 0.26,
  blockade: 0.28,
  airspace: 0.2,
  cyberattack: 0.22,
  escalation: 0.22,
  emergency: 0.22,
  sanctions: 0.16,
  conflict: 0.18,
  attack: 0.22,
  alert: 0.18,
  naval: 0.15,
  drone: 0.18,
  embargo: 0.18,
  sabotage: 0.22,
  retaliation: 0.24,
};

const STABILIZING_TERMS: Record<string, number> = {
  ceasefire: 0.22,
  truce: 0.2,
  peace: 0.16,
  diplomatic: 0.12,
  accord: 0.14,
  agreement: 0.12,
  reopens: 0.12,
  stabilizes: 0.14,
  humanitarian: 0.08,
};

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
}

const GREEN_ENERGY_TERMS = [
  'solar',
  'photovoltaic',
  'solar panel',
  'renewable',
  'green energy',
  'clean energy',
  'battery',
  'grid',
  'wind',
  'gigawatt',
  'microgrid',
  'energy transition',
];

const COUNTRY_COORDS: Record<string, { lat: number; lon: number }> = {
  US: { lat: 39.8, lon: -98.6 },
  UA: { lat: 48.4, lon: 31.2 },
  IL: { lat: 31.0, lon: 34.8 },
  TW: { lat: 23.7, lon: 121.0 },
  SA: { lat: 23.9, lon: 45.1 },
  CN: { lat: 35.9, lon: 104.2 },
  RU: { lat: 55.7, lon: 37.6 },
  IR: { lat: 32.4, lon: 53.7 },
  GB: { lat: 51.5, lon: -0.1 },
  PL: { lat: 52.2, lon: 21.0 },
  KR: { lat: 37.5, lon: 127.0 },
  JP: { lat: 35.7, lon: 139.7 },
  DE: { lat: 52.5, lon: 13.4 },
  FR: { lat: 48.9, lon: 2.3 },
  IN: { lat: 28.6, lon: 77.2 },
  TR: { lat: 39.9, lon: 32.9 },
  EG: { lat: 30.0, lon: 31.2 },
  YE: { lat: 15.4, lon: 44.2 },
  SY: { lat: 33.5, lon: 36.3 },
  LB: { lat: 33.9, lon: 35.5 },
  AE: { lat: 24.5, lon: 54.4 },
  QA: { lat: 25.3, lon: 51.5 },
  IQ: { lat: 33.3, lon: 44.4 },
  PK: { lat: 33.7, lon: 73.0 },
  BR: { lat: -15.8, lon: -47.9 },
  CA: { lat: 45.4, lon: -75.7 },
  AU: { lat: -35.3, lon: 149.1 },
  MX: { lat: 19.4, lon: -99.1 },
  ID: { lat: -6.2, lon: 106.8 },
  ZA: { lat: -25.7, lon: 28.2 },
};

export function getCountryCoordinates(countryInput: string): { lat: number; lon: number } {
  const profile = getCountryProfile(countryInput);
  return COUNTRY_COORDS[profile.code] ?? COUNTRY_COORDS.US;
}

export function getCountryProfile(countryInput: string): CountryProfile {
  const trimmed = countryInput.trim();
  const lower = trimmed.toLowerCase();
  const matched = SUPPORTED_COUNTRIES.find(
    (c) => c.code.toLowerCase() === lower || c.name.toLowerCase() === lower
  );
  if (matched) return matched;

  const fallbackName = trimmed || 'United States';
  return {
    code: fallbackName.slice(0, 3).toUpperCase(),
    name: fallbackName,
    gdeltQuery: `${fallbackName} (conflict OR military OR security OR sanctions)`,
    rssQuery: `${fallbackName} security conflict military sanctions`,
    keywords: [fallbackName.toLowerCase(), 'conflict', 'military', 'sanctions', 'security'],
  };
}

export function analyzeHeadlineSentiment(
  title: string,
  countryInput: string
): {
  rawScore: number;
  sentimentLabel: SentimentLabel;
  matchedTerms: string[];
  matchedStabilizing: string[];
  greenEnergyTerms: string[];
  countryMatched: boolean;
} {
  const profile = getCountryProfile(countryInput);
  const lower = title.toLowerCase();
  const matchedTerms: string[] = [];
  const matchedStabilizing: string[] = [];
  const greenEnergyTerms: string[] = [];
  let escalationWeight = 0;
  let stabilizingWeight = 0;
  let countryMatched = false;

  if (lower.includes(profile.name.toLowerCase())) {
    countryMatched = true;
    escalationWeight += 0.16;
  }

  for (const kw of profile.keywords) {
    if (lower.includes(kw)) {
      if (!matchedTerms.includes(kw)) matchedTerms.push(kw);
      if (kw === profile.name.toLowerCase()) countryMatched = true;
      escalationWeight += 0.09;
    }
  }

  for (const [term, weight] of Object.entries(HIGH_SEVERITY_TERMS)) {
    if (lower.includes(term)) {
      if (!matchedTerms.includes(term)) matchedTerms.push(term);
      escalationWeight += weight;
    }
  }

  for (const [term, weight] of Object.entries(STABILIZING_TERMS)) {
    if (lower.includes(term)) {
      matchedStabilizing.push(term);
      stabilizingWeight += weight;
    }
  }

  for (const term of GREEN_ENERGY_TERMS) {
    if (lower.includes(term)) {
      greenEnergyTerms.push(term);
      if (!matchedTerms.includes(term)) matchedTerms.push(term);
    }
  }

  const net = clamp01(0.14 + escalationWeight - stabilizingWeight + (greenEnergyTerms.length > 0 ? 0.08 : 0));
  let sentimentLabel: SentimentLabel = 'MIXED';
  if (net >= 0.42) sentimentLabel = 'ESCALATION';
  else if (stabilizingWeight > escalationWeight || net < 0.24) sentimentLabel = 'STABLE';

  return {
    rawScore: net,
    sentimentLabel,
    matchedTerms: matchedTerms.slice(0, 5),
    matchedStabilizing: matchedStabilizing.slice(0, 3),
    greenEnergyTerms: greenEnergyTerms.slice(0, 4),
    countryMatched,
  };
}

const COUNTRY_GOOGLE_EDITION: Record<string, { hl: string; gl: string; ceid: string }> = {
  US: { hl: 'en-US', gl: 'US', ceid: 'US:en' },
  GB: { hl: 'en-GB', gl: 'GB', ceid: 'GB:en' },
  CA: { hl: 'en-CA', gl: 'CA', ceid: 'CA:en' },
  AU: { hl: 'en-AU', gl: 'AU', ceid: 'AU:en' },
  IN: { hl: 'en-IN', gl: 'IN', ceid: 'IN:en' },
  IL: { hl: 'en-IL', gl: 'IL', ceid: 'IL:en' },
  AE: { hl: 'en-AE', gl: 'AE', ceid: 'AE:en' },
  ZA: { hl: 'en-ZA', gl: 'ZA', ceid: 'ZA:en' },
  ID: { hl: 'en-ID', gl: 'ID', ceid: 'ID:en' },
  SG: { hl: 'en-SG', gl: 'SG', ceid: 'SG:en' },
  UA: { hl: 'en-US', gl: 'UA', ceid: 'UA:en' },
  JP: { hl: 'en-US', gl: 'JP', ceid: 'JP:en' },
  KR: { hl: 'en-US', gl: 'KR', ceid: 'KR:en' },
  TW: { hl: 'en-US', gl: 'TW', ceid: 'TW:en' },
  DE: { hl: 'en-US', gl: 'DE', ceid: 'DE:en' },
  FR: { hl: 'en-US', gl: 'FR', ceid: 'FR:en' },
  PL: { hl: 'en-US', gl: 'PL', ceid: 'PL:en' },
  TR: { hl: 'en-US', gl: 'TR', ceid: 'TR:en' },
  SA: { hl: 'en-US', gl: 'SA', ceid: 'SA:en' },
  EG: { hl: 'en-US', gl: 'EG', ceid: 'EG:en' },
  BR: { hl: 'en-US', gl: 'BR', ceid: 'BR:en' },
  MX: { hl: 'en-US', gl: 'MX', ceid: 'MX:en' },
  PK: { hl: 'en-PK', gl: 'PK', ceid: 'PK:en' },
};

export function getGoogleNewsEditionParams(countryInput: string): {
  hl: string;
  gl: string;
  ceid: string;
} {
  const profile = getCountryProfile(countryInput);
  if (profile.hl && profile.gl && profile.ceid) {
    return { hl: profile.hl, gl: profile.gl, ceid: profile.ceid };
  }
  return COUNTRY_GOOGLE_EDITION[profile.code] ?? { hl: 'en-US', gl: 'US', ceid: 'US:en' };
}

const CONFIRMED_SETTLED_MARKERS = [
  'confirmed',
  'officially announced',
  'officials confirm',
  'report confirms',
  'signed into law',
  'was signed',
  'concluded',
  'has died',
  'were killed',
  'was killed',
  'won election',
  'passed bill',
  'finalized',
  'ratified',
  'took effect',
  'went into effect',
  'already happened',
  'results show',
  'inquest finds',
  'sentenced to',
];

const UNCONFIRMED_PREDICTIVE_MARKERS = [
  'may',
  'could',
  'might',
  'warns',
  'warning',
  'expected',
  'prepares',
  'preparing',
  'developing',
  'risk',
  'talks',
  'potential',
  'unconfirmed',
  'reportedly',
  'sources say',
  'draft',
  'mulls',
  'weighs',
  'threatens',
  'forecast',
  'projected',
  'plans to',
  'poised to',
  'on alert',
  'loom',
  'looming',
];

export function classifyConfirmationStatus(
  title: string,
  corroborations = 1
): { isConfirmed: boolean; isPredictiveSignal: boolean; reason: string } {
  if (corroborations >= 2) {
    return {
      isConfirmed: true,
      isPredictiveSignal: false,
      reason: `Multi-outlet corroborated (${corroborations} outlets)`,
    };
  }
  const lower = title.toLowerCase();
  const hasPredictive = UNCONFIRMED_PREDICTIVE_MARKERS.some((m) => lower.includes(m));
  const settledMarker = CONFIRMED_SETTLED_MARKERS.find((m) => lower.includes(m));
  if (settledMarker && !hasPredictive) {
    return {
      isConfirmed: true,
      isPredictiveSignal: false,
      reason: `Settled-fact marker "${settledMarker}"`,
    };
  }
  return {
    isConfirmed: false,
    isPredictiveSignal: hasPredictive,
    reason: hasPredictive ? 'Developing / predictive signal' : 'Single-source unconfirmed dispatch',
  };
}

export function isConfirmedEvent(title: string, corroborations = 1): boolean {
  return classifyConfirmationStatus(title, corroborations).isConfirmed;
}

export function scoreGeopoliticalEvents(
  rawArticles: RawGeoArticle[],
  countryInput: string,
  nowMs = Date.now()
): GeopoliticalAssessment {
  const profile = getCountryProfile(countryInput);
  const seen = new Set<string>();
  const themeCounts = new Map<string, number>();
  const scored: ScoredGeoEvent[] = [];
  let excludedConfirmedCount = 0;
  let countryMatchedCount = 0;

  const validTimes = rawArticles
    .map((a) => a.publishedAtMs)
    .filter((t) => Number.isFinite(t) && t > 0);
  const newestArticleMs = validTimes.length > 0 ? Math.max(...validTimes) : nowMs;
  const referenceNowMs =
    nowMs - newestArticleMs > 48 * 60 * 60 * 1000 ? newestArticleMs : nowMs;

  for (const article of rawArticles) {
    if (!article.title || !article.title.trim()) continue;
    const key = normalizeTitleKey(article.title);
    if (seen.has(key)) continue;
    seen.add(key);

    const corr = article.corroborations ?? 1;
    const confirmation = classifyConfirmationStatus(article.title, corr);
    if (confirmation.isConfirmed) {
      excludedConfirmedCount += 1;
      continue;
    }

    const sentiment = analyzeHeadlineSentiment(article.title, profile.name);
    if (sentiment.countryMatched) {
      countryMatchedCount += 1;
    }
    for (const term of sentiment.matchedTerms) {
      if (term in HIGH_SEVERITY_TERMS) {
        themeCounts.set(term, (themeCounts.get(term) ?? 0) + 1);
      }
    }

    // Daily 24h recency decay (~12h half-life)
    const ageHours = Math.max(0, (referenceNowMs - article.publishedAtMs) / (1000 * 60 * 60));
    const recencyWeight = Math.exp(-ageHours / 12);
    const srcWeight =
      article.sourceWeight ??
      SOURCE_RELIABILITY[article.origin.toLowerCase()] ??
      0.82;
    const predictiveBoost = confirmation.isPredictiveSignal ? 1.15 : 1.0;
    const countryMult = sentiment.countryMatched ? 1.45 : 0.42;

    const eventScore = clamp01(
      sentiment.rawScore *
        (0.35 + 0.65 * recencyWeight) *
        (srcWeight / 0.85) *
        predictiveBoost *
        countryMult
    );

    scored.push({
      id: article.id ?? `${article.origin}-${key.slice(0, 24)}-${article.publishedAtMs}`,
      title: article.title.trim(),
      url: article.url,
      source: article.source || article.origin,
      publishedAtMs: article.publishedAtMs,
      origin: article.origin,
      matchedTerms: sentiment.matchedTerms,
      matchedStabilizing: sentiment.matchedStabilizing,
      greenEnergyTerms: sentiment.greenEnergyTerms,
      sentimentLabel: sentiment.sentimentLabel,
      recencyWeight,
      corroborations: corr,
      sourceWeight: srcWeight,
      eventScore,
    });
  }

  scored.sort((a, b) => b.eventScore - a.eventScore);

  const topSlice = scored.slice(0, 10);
  const avgTop =
    topSlice.length > 0
      ? topSlice.reduce((acc, ev) => acc + ev.eventScore, 0) / topSlice.length
      : 0;
  const densityBoost = clamp01(scored.length / 18) * 0.25;
  const newsScore = clamp01(avgTop * 0.8 + densityBoost);

  let severity: ThreatSeverity = 'NOMINAL';
  if (newsScore >= 0.78) severity = 'CRITICAL';
  else if (newsScore >= 0.58) severity = 'SEVERE';
  else if (newsScore >= 0.36) severity = 'ELEVATED';

  let sentimentLabel: SentimentLabel = 'MIXED';
  if (newsScore >= 0.45) sentimentLabel = 'ESCALATION';
  else if (newsScore < 0.25) sentimentLabel = 'STABLE';

  const topThemes = Array.from(themeCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([term]) => term);

  return {
    countryCode: profile.code,
    countryName: profile.name,
    newsScore,
    sentimentLabel,
    severity,
    matchedCount: scored.length,
    excludedConfirmedCount,
    countryMatchedCount,
    topThemes,
    events: scored.slice(0, 24),
    evaluatedAtMs: nowMs,
  };
}

export interface CombinedAlertEvaluation {
  marketContribution: number; // 0.65 * S_mkt
  newsContribution: number; // 0.35 * S_news
  combinedScore: number; // Score_alert in [0, 1]
  threshold: number;
  isCritical: boolean;
  severity: ThreatSeverity;
  driver: string;
}

export function computeCombinedAlertScore(
  marketScore: number,
  newsScore: number,
  threshold = 0.7
): CombinedAlertEvaluation {
  const sMkt = clamp01(marketScore);
  const sNews = clamp01(newsScore);
  const marketContribution = 0.65 * sMkt;
  const newsContribution = 0.35 * sNews;
  const combinedScore = clamp01(marketContribution + newsContribution);
  const safeThreshold = clamp01(threshold);
  const isCritical = combinedScore >= safeThreshold;

  let severity: ThreatSeverity = 'NOMINAL';
  if (isCritical || combinedScore >= 0.75) severity = 'CRITICAL';
  else if (combinedScore >= 0.55) severity = 'SEVERE';
  else if (combinedScore >= 0.35) severity = 'ELEVATED';

  let driver = 'Baseline Nominal';
  if (sMkt >= 0.55 && sNews >= 0.55) {
    driver = 'Combined RVOL + News Shock';
  } else if (sNews >= 0.5 && newsContribution >= marketContribution) {
    driver = 'News-Driven Shock';
  } else if (sMkt >= 0.5) {
    driver = 'Microstructure RVOL Surge';
  }

  return {
    marketContribution,
    newsContribution,
    combinedScore,
    threshold: safeThreshold,
    isCritical,
    severity,
    driver,
  };
}

export interface EmergencyContact {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  source: 'GOOGLE_CONTACTS' | 'LOCAL_FILE';
  photoUrl?: string;
}

export function parseContactsFile(content: string, filename: string): EmergencyContact[] {
  const lower = filename.toLowerCase();
  const contacts: EmergencyContact[] = [];

  if (lower.endsWith('.vcf')) {
    const cards = content.split(/END:VCARD/i);
    cards.forEach((card, idx) => {
      if (!card.includes('BEGIN:VCARD')) return;
      const fnMatch = card.match(/^FN[^:]*:(.*)$/im);
      const emailMatch = card.match(/^EMAIL[^:]*:(.*)$/im);
      const telMatch = card.match(/^TEL[^:]*:(.*)$/im);
      const name = fnMatch?.[1]?.trim();
      if (name) {
        contacts.push({
          id: `vcf-${idx}-${name.toLowerCase().replace(/\s+/g, '-')}`,
          name,
          email: emailMatch?.[1]?.trim(),
          phone: telMatch?.[1]?.trim(),
          source: 'LOCAL_FILE',
        });
      }
    });
    return contacts;
  }

  // CSV parser (supports Google Contacts CSV or simple Name,Email,Phone CSV)
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return contacts;

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const nameIdx = headers.findIndex((h) => h === 'name' || h === 'full name' || h.includes('first name'));
  const lastNameIdx = headers.findIndex((h) => h.includes('last name') || h.includes('family name'));
  const emailIdx = headers.findIndex((h) => h.includes('e-mail') || h.includes('email'));
  const phoneIdx = headers.findIndex((h) => h.includes('phone') || h.includes('tel'));

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const first = nameIdx >= 0 ? cols[nameIdx] ?? '' : cols[0] ?? '';
    const last = lastNameIdx >= 0 ? cols[lastNameIdx] ?? '' : '';
    const name = `${first} ${last}`.trim();
    const email = emailIdx >= 0 ? cols[emailIdx] : cols[1];
    const phone = phoneIdx >= 0 ? cols[phoneIdx] : cols[2];
    if (name || email) {
      contacts.push({
        id: `csv-${i}-${(name || email || 'contact').toLowerCase().replace(/\s+/g, '-')}`,
        name: name || email || `Contact ${i}`,
        email: email || undefined,
        phone: phone || undefined,
        source: 'LOCAL_FILE',
      });
    }
  }

  return contacts;
}
