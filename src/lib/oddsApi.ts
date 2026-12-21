/**
 * 📉 The Odds API istemcisi — gerçek bahis bürosu oranları (1X2 + 2.5 Alt/Üst).
 * Anahtar (ODDS_API_KEY) yoksa null döner; sistem web araştırmasına geri düşer.
 * Kota: her /odds çağrısı = 1 bölge × 2 market = 2 kredi. /sports çağrısı ücretsizdir.
 */
import { getOddsApiKey } from "./env";
import { teamSimilarity, TEAM_MATCH_THRESHOLD } from "./teamNames";
import type { DecimalOdds } from "./upsetMath";

const BASE = "https://api.the-odds-api.com/v4";

export interface MarketOdds extends DecimalOdds {
  over25: number | null;
  under25: number | null;
  bookmakers: number;
  source: "pinnacle" | "median";
  commenceTime: string;
  sportKey: string;
  sportTitle: string;
  eventHome: string;
  eventAway: string;
  /** Kullanıcı ev/deplasmanı API'dekinin tersine yazdıysa true (oranlar kullanıcının sırasına çevrilmiştir). */
  swapped: boolean;
}

/** Lig adındaki anahtar kelime → The Odds API spor anahtarı. */
const LEAGUE_HINTS: [RegExp, string][] = [
  [/s[üu]per\s*lig|t[üu]rkiye|turkey|trendyol/i, "soccer_turkey_super_league"],
  [/premier|ingiltere|england|epl/i, "soccer_epl"],
  [/championship/i, "soccer_efl_champ"],
  [/la\s*liga|laliga|ispanya|spain/i, "soccer_spain_la_liga"],
  [/serie\s*a|italya|italy/i, "soccer_italy_serie_a"],
  [/bundesliga|almanya|germany/i, "soccer_germany_bundesliga"],
  [/ligue\s*1|fransa|france/i, "soccer_france_ligue_one"],
  [/eredivisie|hollanda|netherlands/i, "soccer_netherlands_eredivisie"],
  [/primeira|portekiz|portugal/i, "soccer_portugal_primeira_liga"],
  [/[şs]ampiyonlar|champions/i, "soccer_uefa_champs_league"],
  [/avrupa\s*lig|europa\s*league/i, "soccer_uefa_europa_league"],
  [/konferans|conference/i, "soccer_uefa_europa_conference_league"],
];

const DEFAULT_KEYS = [
  "soccer_turkey_super_league",
  "soccer_epl",
  "soccer_spain_la_liga",
  "soccer_italy_serie_a",
  "soccer_germany_bundesliga",
  "soccer_france_ligue_one",
  "soccer_uefa_champs_league",
  "soccer_uefa_europa_league",
];

let sportsCache: { at: number; keys: Set<string> } | null = null;

async function getJSON(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`The Odds API ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

async function activeSoccerKeys(apiKey: string): Promise<Set<string>> {
  if (sportsCache && Date.now() - sportsCache.at < 6 * 3600_000) return sportsCache.keys;
  const data = (await getJSON(`${BASE}/sports?apiKey=${encodeURIComponent(apiKey)}`)) as { key: string; group: string; active: boolean }[];
  const keys = new Set(data.filter((s) => s.active && s.key.startsWith("soccer_")).map((s) => s.key));
  sportsCache = { at: Date.now(), keys };
  return keys;
}

export function candidateSportKeys(league: string | undefined, active: Set<string>): string[] {
  const hinted = league ? LEAGUE_HINTS.filter(([re]) => re.test(league)).map(([, k]) => k) : [];
  const list = hinted.length ? hinted : DEFAULT_KEYS;
  return [...new Set(list)].filter((k) => active.has(k)).slice(0, 6);
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

interface OddsEvent {
  id: string;
  sport_key: string;
  sport_title: string;
  commence_time: string;
  home_team: string;
  away_team: string;
  bookmakers: {
    key: string;
    markets: { key: string; outcomes: { name: string; price: number; point?: number }[] }[];
  }[];
}

/** Bir olayın büro oranlarını tek bir 1X2 + Alt/Üst setine indirger (Pinnacle varsa o, yoksa medyan). */
export function aggregateEvent(ev: OddsEvent): Omit<MarketOdds, "swapped" | "sportKey" | "sportTitle" | "commenceTime" | "eventHome" | "eventAway"> | null {
  const h2h: { key: string; h: number; d: number; a: number }[] = [];
  const over: number[] = [];
  const under: number[] = [];
  let pinOver: number | null = null;
  let pinUnder: number | null = null;
  for (const b of ev.bookmakers || []) {
    for (const m of b.markets || []) {
      if (m.key === "h2h") {
        const h = m.outcomes.find((o) => o.name === ev.home_team)?.price;
        const a = m.outcomes.find((o) => o.name === ev.away_team)?.price;
        const d = m.outcomes.find((o) => o.name === "Draw")?.price;
        if (h && d && a) h2h.push({ key: b.key, h, d, a });
      } else if (m.key === "totals") {
        const o = m.outcomes.find((x) => x.name === "Over" && x.point === 2.5)?.price;
        const u = m.outcomes.find((x) => x.name === "Under" && x.point === 2.5)?.price;
        if (o && u) {
          over.push(o);
          under.push(u);
          if (b.key === "pinnacle") {
            pinOver = o;
            pinUnder = u;
          }
        }
      }
    }
  }
  if (!h2h.length) return null;
  const pin = h2h.find((x) => x.key === "pinnacle");
  const pick = pin ?? { h: median(h2h.map((x) => x.h)), d: median(h2h.map((x) => x.d)), a: median(h2h.map((x) => x.a)) };
  return {
    home: r2(pick.h),
    draw: r2(pick.d),
    away: r2(pick.a),
    over25: pinOver ?? (over.length ? r2(median(over)) : null),
    under25: pinUnder ?? (under.length ? r2(median(under)) : null),
    bookmakers: h2h.length,
    source: pin ? "pinnacle" : "median",
  };
}

/** Kullanıcının yazdığı eşleşmeyi olaylar arasında bulur (ters yazılmış olabilir). */
export function findEvent(events: OddsEvent[], homeTeam: string, awayTeam: string, matchDate?: string) {
  let best: { ev: OddsEvent; score: number; swapped: boolean } | null = null;
  const target = matchDate ? Date.parse(matchDate) : NaN;
  for (const ev of events) {
    const straight = Math.min(teamSimilarity(homeTeam, ev.home_team), teamSimilarity(awayTeam, ev.away_team));
    const swapped = Math.min(teamSimilarity(homeTeam, ev.away_team), teamSimilarity(awayTeam, ev.home_team));
    const isSwap = swapped > straight;
    let score = Math.max(straight, swapped);
    if (score < TEAM_MATCH_THRESHOLD) continue;
    // Tarih verildiyse 3 günden uzak karşılaşmalar (aynı takımların başka maçı) kesinlikle elenir
    if (!isNaN(target) && Math.abs(Date.parse(ev.commence_time) - target) / 86_400_000 > 3) continue;
    if (!best || score > best.score) best = { ev, score, swapped: isSwap };
  }
  return best && best.score >= TEAM_MATCH_THRESHOLD ? best : null;
}

export async function fetchMarketOdds(
  homeTeam: string,
  awayTeam: string,
  league?: string,
  matchDate?: string
): Promise<MarketOdds | null> {
  const apiKey = getOddsApiKey();
  if (!apiKey) return null;
  const active = await activeSoccerKeys(apiKey);
  for (const key of candidateSportKeys(league, active)) {
    const events = (await getJSON(
      `${BASE}/sports/${key}/odds?apiKey=${encodeURIComponent(apiKey)}&regions=eu&markets=h2h,totals&oddsFormat=decimal&dateFormat=iso`
    )) as OddsEvent[];
    const hit = findEvent(events, homeTeam, awayTeam, matchDate);
    if (!hit) continue;
    const agg = aggregateEvent(hit.ev);
    if (!agg) continue;
    const base = {
      ...agg,
      commenceTime: hit.ev.commence_time,
      sportKey: hit.ev.sport_key,
      sportTitle: hit.ev.sport_title,
      eventHome: hit.ev.home_team,
      eventAway: hit.ev.away_team,
      swapped: hit.swapped,
    };
    // Oranları kullanıcının ev/deplasman sırasına çevir
    return hit.swapped ? { ...base, home: agg.away, away: agg.home } : base;
  }
  return null;
}

export function marketOddsText(o: MarketOdds): string {
  return [
    `Kaynak: The Odds API — ${o.sportTitle} (${o.eventHome} vs ${o.eventAway}, başlama ${o.commenceTime})`,
    `1X2 ondalık oran (${o.source === "pinnacle" ? "Pinnacle" : `${o.bookmakers} büro medyanı`}): 1 = ${o.home} | X = ${o.draw} | 2 = ${o.away}`,
    o.over25 && o.under25 ? `2.5 Gol: Üst = ${o.over25} | Alt = ${o.under25}` : "2.5 Gol oranı bulunamadı",
    o.swapped ? "Not: API'de ev/deplasman sırası ters; oranlar sizin yazdığınız sıraya çevrildi." : "",
  ]
    .filter(Boolean)
    .join("\n");
}
