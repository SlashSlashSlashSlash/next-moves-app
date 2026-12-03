import { NextRequest, NextResponse } from 'next/server';
import {
  MultiSourceNewsPool,
  SOURCE_RELIABILITY,
  getCountryProfile,
  getGoogleNewsEditionParams,
  scoreGeopoliticalEvents,
  type RawGeoArticle,
} from '@/lib/geopolitics';

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&apos;/g, "'")
    .trim();
}

function parseRssXml(
  xml: string,
  defaultSource: string,
  origin: RawGeoArticle['origin']
): Array<{ title: string; url: string; source: string; publishedAtMs: number }> {
  const items: Array<{ title: string; url: string; source: string; publishedAtMs: number }> = [];
  const itemMatches = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? [];

  for (const itemXml of itemMatches.slice(0, 24)) {
    const titleMatch = itemXml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch =
      itemXml.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i) ||
      itemXml.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const pubDateMatch =
      itemXml.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) ||
      itemXml.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i) ||
      itemXml.match(/<published[^>]*>([\s\S]*?)<\/published>/i);
    const sourceMatch = itemXml.match(/<source[^>]*>([\s\S]*?)<\/source>/i);

    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    const url = linkMatch ? decodeXmlEntities(linkMatch[1]) : '';
    const source = sourceMatch ? decodeXmlEntities(sourceMatch[1]) : defaultSource;
    const parsedDate = pubDateMatch ? Date.parse(pubDateMatch[1].trim()) : NaN;

    if (title && (url || origin === 'UN_NEWS' || origin === 'WIKIMEDIA_EVENTS')) {
      items.push({
        title,
        url: url || '#',
        source,
        publishedAtMs: Number.isFinite(parsedDate) ? parsedDate : Date.now(),
      });
    }
  }

  return items;
}

function parseGdeltDate(seendate?: string): number {
  if (!seendate) return Date.now();
  const m = seendate.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!m) {
    const t = Date.parse(seendate);
    return Number.isFinite(t) ? t : Date.now();
  }
  return Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6])
  );
}

function matchesCountryContext(
  title: string,
  countryName: string,
  keywords: string[]
): boolean {
  const lower = title.toLowerCase();
  if (lower.includes(countryName.toLowerCase())) return true;
  let hits = 0;
  for (const kw of keywords) {
    if (kw.length >= 4 && lower.includes(kw.toLowerCase())) {
      hits += 1;
      if (hits >= 1) return true;
    }
  }
  return false;
}

interface CacheEntry {
  tsMs: number;
  pool: MultiSourceNewsPool;
  feeds: Record<string, unknown>;
}

const geoCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 75_000;

export async function GET(req: NextRequest) {
  const countryCode = req.nextUrl.searchParams.get('country') ?? 'US';
  const profile = getCountryProfile(countryCode);
  const edition = getGoogleNewsEditionParams(profile.code);
  const nowMs = Date.now();

  const cached = geoCache.get(profile.code);
  if (cached && nowMs - cached.tsMs < CACHE_TTL_MS) {
    const assessment = scoreGeopoliticalEvents(cached.pool.articles, profile.name, nowMs);
    return NextResponse.json({
      assessment,
      feeds: cached.feeds,
      cached: true,
    });
  }

  const pool = new MultiSourceNewsPool(1800.0);
  const errors: string[] = [];
  const feedFlags: Record<string, boolean> = {
    gdeltOk: false,
    googleNewsOk: false,
    googlePredictiveOk: false,
    greenEnergyOk: false,
    reliefWebOk: false,
    unNewsOk: false,
    bbcWorldOk: false,
    alJazeeraOk: false,
    dwWorldOk: false,
    france24Ok: false,
    euronewsOk: false,
    nhkWorldOk: false,
    cnaAsiaOk: false,
    kyivIndependentOk: false,
    defenseFeedOk: false,
    usgsQuakeOk: false,
    wikimediaOk: false,
    redditWorldOk: false,
  };

  const fetchTasks: Array<Promise<void>> = [];

  const addRssFeed = (params: {
    key: string;
    url: string;
    defaultSource: string;
    origin: RawGeoArticle['origin'];
    weight: number;
    requireCountryMatch?: boolean;
    limit?: number;
  }) => {
    fetchTasks.push(
      (async () => {
        try {
          const res = await fetch(params.url, {
            signal: AbortSignal.timeout(3000),
            headers: {
              Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
              'User-Agent': 'NextMoves/2.0',
            },
            cache: 'no-store',
          });
          if (!res.ok) return;
          const xml = await res.text();
          const items = parseRssXml(xml, params.defaultSource, params.origin);
          if (items.length === 0) return;

          feedFlags[params.key] = true;
          const sliced = typeof params.limit === 'number' ? items.slice(0, params.limit) : items;
          for (const it of sliced) {
            if (
              params.requireCountryMatch &&
              !matchesCountryContext(it.title, profile.name, profile.keywords)
            ) {
              continue;
            }
            pool.ingestItem({
              sourceName: it.source,
              sourceWeight: params.weight,
              title: it.title,
              url: it.url,
              publishedAtMs: it.publishedAtMs,
              origin: params.origin,
            });
          }
        } catch (err) {
          errors.push(
            err instanceof Error ? `${params.key}: ${err.message}` : `${params.key} failed`
          );
        }
      })()
    );
  };

  // 1. Country-localized Google News RSS (Security & Geopolitics)
  addRssFeed({
    key: 'googleNewsOk',
    url: `https://news.google.com/rss/search?q=${encodeURIComponent(
      profile.rssQuery
    )}&hl=${encodeURIComponent(edition.hl)}&gl=${encodeURIComponent(
      edition.gl
    )}&ceid=${encodeURIComponent(edition.ceid)}`,
    defaultSource: `Google News (${edition.gl})`,
    origin: 'GOOGLE_NEWS_RSS',
    weight: SOURCE_RELIABILITY.google_news_rss,
  });

  // 1b. Country-localized Google News RSS (Developing / Unconfirmed / Predictive Signals)
  addRssFeed({
    key: 'googlePredictiveOk',
    url: `https://news.google.com/rss/search?q=${encodeURIComponent(
      `${profile.name} (may OR could OR warns OR expected OR talks OR preparing OR risk)`
    )}&hl=${encodeURIComponent(edition.hl)}&gl=${encodeURIComponent(
      edition.gl
    )}&ceid=${encodeURIComponent(edition.ceid)}`,
    defaultSource: `Google Developing (${edition.gl})`,
    origin: 'GOOGLE_NEWS_RSS',
    weight: SOURCE_RELIABILITY.google_news_country,
    limit: 12,
  });

  // 1c. Country-localized Green Energy, Solar Panels & Clean Grid RSS
  addRssFeed({
    key: 'greenEnergyOk',
    url: `https://news.google.com/rss/search?q=${encodeURIComponent(
      `${profile.name} (solar panels OR renewable energy OR clean energy OR power grid)`
    )}&hl=${encodeURIComponent(edition.hl)}&gl=${encodeURIComponent(
      edition.gl
    )}&ceid=${encodeURIComponent(edition.ceid)}`,
    defaultSource: 'Clean Energy Wire',
    origin: 'GOOGLE_GREEN_ENERGY',
    weight: SOURCE_RELIABILITY.google_green_energy,
    limit: 10,
  });

  // 2. GDELT DOC 2.0 API (country-specific JSON)
  fetchTasks.push(
    (async () => {
      try {
        const gdeltUrl = new URL('https://api.gdeltproject.org/api/v2/doc/doc');
        gdeltUrl.searchParams.set('query', profile.gdeltQuery);
        gdeltUrl.searchParams.set('mode', 'artlist');
        gdeltUrl.searchParams.set('maxrecords', '20');
        gdeltUrl.searchParams.set('timespan', '72h');
        gdeltUrl.searchParams.set('format', 'json');

        const res = await fetch(gdeltUrl.toString(), {
          signal: AbortSignal.timeout(4500),
          headers: { Accept: 'application/json', 'User-Agent': 'NextMoves/2.0' },
          cache: 'no-store',
        });
        if (res.ok) {
          const text = await res.text();
          if (text.trim().startsWith('{')) {
            const json = JSON.parse(text) as {
              articles?: Array<{
                title?: string;
                url?: string;
                domain?: string;
                seendate?: string;
              }>;
            };
            if (Array.isArray(json.articles)) {
              feedFlags.gdeltOk = true;
              for (const a of json.articles) {
                if (a.title && a.url) {
                  pool.ingestItem({
                    sourceName: a.domain ?? 'GDELT',
                    sourceWeight: SOURCE_RELIABILITY.gdelt_doc2,
                    title: a.title,
                    url: a.url,
                    publishedAtMs: parseGdeltDate(a.seendate),
                    origin: 'GDELT',
                  });
                }
              }
            }
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? `GDELT: ${err.message}` : 'GDELT failed');
      }
    })()
  );

  // 3. ReliefWeb API v1 (Keyless humanitarian & crisis reports filtered by country)
  fetchTasks.push(
    (async () => {
      try {
        const rwUrl = `https://api.reliefweb.int/v1/reports?appname=nextmoves&limit=10&query[value]=${encodeURIComponent(
          profile.name
        )}&fields[include][]=title&fields[include][]=url&fields[include][]=date.created&fields[include][]=source.shortname`;
        const res = await fetch(rwUrl, {
          signal: AbortSignal.timeout(4500),
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        });
        if (res.ok) {
          const json = (await res.json()) as {
            data?: Array<{
              fields?: {
                title?: string;
                url?: string;
                date?: { created?: string };
                source?: Array<{ shortname?: string }>;
              };
            }>;
          };
          if (Array.isArray(json.data) && json.data.length > 0) {
            feedFlags.reliefWebOk = true;
            for (const item of json.data) {
              const f = item.fields;
              if (!f?.title) continue;
              const ts = f.date?.created ? Date.parse(f.date.created) : NaN;
              pool.ingestItem({
                sourceName: f.source?.[0]?.shortname || 'ReliefWeb',
                sourceWeight: SOURCE_RELIABILITY.reliefweb,
                title: f.title,
                url: f.url || 'https://reliefweb.int/',
                publishedAtMs: Number.isFinite(ts) ? ts : Date.now(),
                origin: 'RELIEFWEB',
              });
            }
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? `ReliefWeb: ${err.message}` : 'ReliefWeb failed');
      }
    })()
  );

  // 4. Global & Regional Keyless RSS Wires (strictly country-filtered against selected country!)
  addRssFeed({
    key: 'unNewsOk',
    url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml',
    defaultSource: 'UN News',
    origin: 'UN_NEWS',
    weight: SOURCE_RELIABILITY.un_news,
    requireCountryMatch: true,
  });
  addRssFeed({
    key: 'bbcWorldOk',
    url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
    defaultSource: 'BBC World',
    origin: 'BBC_WORLD',
    weight: SOURCE_RELIABILITY.bbc_world,
    requireCountryMatch: true,
  });
  addRssFeed({
    key: 'alJazeeraOk',
    url: 'https://www.aljazeera.com/xml/rss/all.xml',
    defaultSource: 'Al Jazeera',
    origin: 'ALJAZEERA',
    weight: SOURCE_RELIABILITY.aljazeera,
    requireCountryMatch: true,
  });
  addRssFeed({
    key: 'dwWorldOk',
    url: 'https://rss.dw.com/xml/rss-en-world',
    defaultSource: 'DW World',
    origin: 'DW_WORLD',
    weight: SOURCE_RELIABILITY.dw_world,
    requireCountryMatch: true,
  });
  addRssFeed({
    key: 'france24Ok',
    url: 'https://www.france24.com/en/rss',
    defaultSource: 'France 24',
    origin: 'FRANCE24',
    weight: SOURCE_RELIABILITY.france24,
    requireCountryMatch: true,
  });
  addRssFeed({
    key: 'euronewsOk',
    url: 'https://www.euronews.com/rss?level=theme&name=news',
    defaultSource: 'Euronews',
    origin: 'EURONEWS',
    weight: SOURCE_RELIABILITY.euronews,
    requireCountryMatch: true,
  });
  addRssFeed({
    key: 'nhkWorldOk',
    url: 'https://www3.nhk.or.jp/rss/news/cat6.xml',
    defaultSource: 'NHK World',
    origin: 'NHK_WORLD',
    weight: SOURCE_RELIABILITY.nhk_world,
    requireCountryMatch: true,
  });
  addRssFeed({
    key: 'cnaAsiaOk',
    url: 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml',
    defaultSource: 'CNA Asia',
    origin: 'CNA_ASIA',
    weight: SOURCE_RELIABILITY.cna_asia,
    requireCountryMatch: true,
  });
  addRssFeed({
    key: 'kyivIndependentOk',
    url: 'https://kyivindependent.com/feed/',
    defaultSource: 'Kyiv Independent',
    origin: 'KYIV_INDEPENDENT',
    weight: SOURCE_RELIABILITY.kyiv_independent,
    requireCountryMatch: true,
  });
  addRssFeed({
    key: 'defenseFeedOk',
    url: 'https://www.longwarjournal.org/feed',
    defaultSource: 'Long War Journal',
    origin: 'DEFENSE_FEED',
    weight: SOURCE_RELIABILITY.long_war_journal,
    requireCountryMatch: true,
  });
  addRssFeed({
    key: 'redditWorldOk',
    url: `https://www.reddit.com/r/worldnews/search.rss?q=${encodeURIComponent(
      profile.name
    )}&restrict_sr=1&sort=new`,
    defaultSource: 'Reddit WorldNews',
    origin: 'REDDIT_WORLD',
    weight: SOURCE_RELIABILITY.reddit_world,
    limit: 8,
  });

  // 5. Wikimedia Featured / News API (keyless)
  fetchTasks.push(
    (async () => {
      try {
        const d = new Date();
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        const wikiUrl = `https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${yyyy}/${mm}/${dd}`;
        const res = await fetch(wikiUrl, {
          signal: AbortSignal.timeout(4000),
          headers: { Accept: 'application/json', 'User-Agent': 'NextMoves/2.0' },
          cache: 'no-store',
        });
        if (res.ok) {
          const json = (await res.json()) as {
            news?: Array<{
              story?: string;
              links?: Array<{ titles?: { normalized?: string }; content_urls?: { desktop?: { page?: string } } }>;
            }>;
          };
          if (Array.isArray(json.news)) {
            feedFlags.wikimediaOk = true;
            for (const item of json.news) {
              const rawStory = (item.story || '').replace(/<[^>]+>/g, '').trim();
              if (!rawStory || !matchesCountryContext(rawStory, profile.name, profile.keywords)) {
                continue;
              }
              const link = item.links?.[0]?.content_urls?.desktop?.page || 'https://en.wikipedia.org/wiki/Portal:Current_events';
              pool.ingestItem({
                sourceName: 'Wikimedia Current Events',
                sourceWeight: SOURCE_RELIABILITY.wikimedia_events,
                title: rawStory,
                url: link,
                publishedAtMs: Date.now(),
                origin: 'WIKIMEDIA_EVENTS',
              });
            }
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? `Wikimedia: ${err.message}` : 'Wikimedia failed');
      }
    })()
  );

  // 6. USGS M4.5+ Earthquake GeoJSON
  fetchTasks.push(
    (async () => {
      try {
        const res = await fetch(
          'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson',
          {
            signal: AbortSignal.timeout(4500),
            headers: { Accept: 'application/json' },
            cache: 'no-store',
          }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            features?: Array<{
              properties?: {
                mag?: number;
                place?: string;
                time?: number;
                url?: string;
                title?: string;
                alert?: string | null;
              };
            }>;
          };
          const feats = Array.isArray(data.features) ? data.features : [];
          if (feats.length > 0) {
            feedFlags.usgsQuakeOk = true;
            for (const f of feats.slice(0, 12)) {
              const p = f.properties;
              if (!p?.title) continue;
              const mag = Number(p.mag ?? 4.5);
              if (mag < 5.0 && !String(p.place ?? '').toLowerCase().includes(profile.name.toLowerCase())) {
                continue;
              }
              pool.ingestItem({
                sourceName: 'USGS Seismic Monitor',
                sourceWeight: SOURCE_RELIABILITY.usgs_quake,
                title: `Seismic Physical Anomaly: ${p.title}${
                  p.alert ? ` (Alert ${p.alert.toUpperCase()})` : ''
                }`,
                url: p.url ?? 'https://earthquake.usgs.gov/',
                publishedAtMs: typeof p.time === 'number' ? p.time : Date.now(),
                origin: 'USGS_QUAKE',
              });
            }
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? `USGS: ${err.message}` : 'USGS failed');
      }
    })()
  );

  await Promise.allSettled(fetchTasks);

  const feedsStatus = {
    ...feedFlags,
    edition: `${edition.gl}/${edition.hl}`,
    errors,
  };

  geoCache.set(profile.code, {
    tsMs: nowMs,
    pool,
    feeds: feedsStatus,
  });

  const assessment = scoreGeopoliticalEvents(pool.articles, profile.name, nowMs);

  return NextResponse.json({
    assessment,
    feeds: feedsStatus,
    cached: false,
  });
}
