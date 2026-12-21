/**
 * 📊 API-Football (api-sports.io v3) istemcisi — yapılandırılmış istatistik.
 * Puan durumu, iç/dış saha gol ortalamaları, form, H2H, sakat/cezalı listesi, hakem.
 * Anahtar (API_FOOTBALL_KEY) yoksa null döner; sistem web araştırmasına geri düşer.
 * Maç başına ~8 istek kullanır (ücretsiz plan: günde 100 istek).
 */
import { getApiFootballKey } from "./env";
import { normalizeTeam, teamSimilarity, TEAM_MATCH_THRESHOLD } from "./teamNames";
import type { Triple } from "./upsetMath";

const BASE = "https://v3.football.api-sports.io";

async function call<T>(path: string, params: Record<string, string | number>): Promise<T[]> {
  const key = getApiFootballKey();
  if (!key) throw new Error("API_FOOTBALL_KEY yok");
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const res = await fetch(`${BASE}${path}?${qs}`, {
    headers: { "x-apisports-key": key },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`API-Football ${res.status}`);
  const json = (await res.json()) as { response?: T[]; errors?: unknown };
  const errs = json.errors;
  const hasErr = Array.isArray(errs) ? errs.length > 0 : errs && typeof errs === "object" && Object.keys(errs).length > 0;
  if (hasErr) throw new Error(`API-Football: ${JSON.stringify(errs).slice(0, 200)}`);
  return json.response ?? [];
}

// ───────────── Tipler ─────────────

interface ApiTeam { team: { id: number; name: string; national: boolean; country: string } }
interface ApiFixture {
  fixture: { id: number; date: string; referee: string | null; venue?: { name: string | null; city: string | null }; status: { short: string } };
  league: { id: number; name: string; season: number; round?: string };
  teams: { home: { id: number; name: string }; away: { id: number; name: string } };
  goals: { home: number | null; away: number | null };
}
interface ApiStanding {
  league: {
    standings: {
      rank: number; points: number; goalsDiff: number; form: string | null; description: string | null;
      team: { id: number; name: string };
      all: { played: number; win: number; draw: number; lose: number; goals: { for: number; against: number } };
      home: { played: number; win: number; draw: number; lose: number; goals: { for: number; against: number } };
      away: { played: number; win: number; draw: number; lose: number; goals: { for: number; against: number } };
    }[][];
  };
}
interface ApiInjury { player: { name: string; type: string; reason: string }; team: { id: number } }

export interface TeamSplit {
  id: number;
  name: string;
  rank: number | null;
  points: number | null;
  played: number | null;
  form: string | null; // "WWDLW" (en yeni sağda)
  description: string | null; // "Promotion - Champions League" vb.
  homePlayed: number; homeFor: number; homeAgainst: number;
  awayPlayed: number; awayFor: number; awayAgainst: number;
  lastResults: string[]; // "12 Ara: Galatasaray 2-1 X (İ)"
  injuries: { name: string; type: string; reason: string }[];
}

export interface StructuredMatchData {
  fixtureId: number | null;
  fixtureDate: string | null;
  leagueName: string;
  season: number;
  referee: string | null;
  venue: string | null;
  home: TeamSplit;
  away: TeamSplit;
  /** Lig ortalamaları (maç başı ev sahibi / deplasman golü) ve 1X2 taban oranı. */
  leagueHomeGoals: number | null;
  leagueAwayGoals: number | null;
  baseRates: Triple | null;
  h2h: string[];
}

// ───────────── Yardımcılar ─────────────

async function findTeam(name: string): Promise<{ id: number; name: string } | null> {
  const q = normalizeTeam(name).split(" ").sort((a, b) => b.length - a.length)[0] || name;
  if (q.length < 3) return null;
  const list = await call<ApiTeam>("/teams", { search: q });
  let best: { id: number; name: string; s: number } | null = null;
  for (const t of list) {
    if (t.team.national) continue;
    const s = teamSimilarity(name, t.team.name);
    if (!best || s > best.s) best = { id: t.team.id, name: t.team.name, s };
  }
  return best && best.s >= TEAM_MATCH_THRESHOLD ? { id: best.id, name: best.name } : null;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("tr-TR", { day: "numeric", month: "short", timeZone: "Europe/Istanbul" });

function resultLine(f: ApiFixture, teamId: number): string {
  const isHome = f.teams.home.id === teamId;
  const opp = isHome ? f.teams.away.name : f.teams.home.name;
  const gf = isHome ? f.goals.home : f.goals.away;
  const ga = isHome ? f.goals.away : f.goals.home;
  const r = gf == null || ga == null ? "?" : gf > ga ? "G" : gf === ga ? "B" : "M";
  return `${fmtDate(f.fixture.date)} ${r} ${gf}-${ga} vs ${opp} (${isHome ? "İç" : "Dış"}, ${f.league.name})`;
}

const FINISHED = new Set(["FT", "AET", "PEN"]);

// ───────────── Ana fonksiyon ─────────────

export async function fetchStructuredMatchData(
  homeTeam: string,
  awayTeam: string,
  matchDate?: string
): Promise<StructuredMatchData | null> {
  if (!getApiFootballKey()) return null;
  const [h, a] = await Promise.all([findTeam(homeTeam), findTeam(awayTeam)]);
  if (!h || !a) throw new Error(`Takım bulunamadı: ${!h ? homeTeam : awayTeam}`);

  // Yaklaşan maçlar → bu iki takımın maçını, ligi ve sezonu bul
  const [nextH, lastH, lastA] = await Promise.all([
    call<ApiFixture>("/fixtures", { team: h.id, next: 5 }),
    call<ApiFixture>("/fixtures", { team: h.id, last: 6 }),
    call<ApiFixture>("/fixtures", { team: a.id, last: 6 }),
  ]);
  // İki takımın yaklaşan maçı; tarih verildiyse yalnızca ±3 gün içindeki (en yakın) maç kabul edilir —
  // aksi halde başka tarihteki karşılaşmanın hakemi/eksikleri bu analize karışır.
  const target = matchDate ? Date.parse(matchDate) : NaN;
  const pairFixtures = nextH
    .filter((f) => [f.teams.home.id, f.teams.away.id].includes(a.id))
    .map((f) => ({ f, days: isNaN(target) ? 0 : Math.abs(Date.parse(f.fixture.date) - target) / 86_400_000 }))
    .filter((x) => x.days <= 3)
    .sort((x, y) => x.days - y.days);
  const fixture = pairFixtures[0]?.f ?? null;
  // Lig: eşleşmenin ligi; yoksa ev sahibinin en son oynadığı lig maçı
  const leagueSrc = fixture ?? lastH.find((f) => !/cup|kupa|friendl/i.test(f.league.name)) ?? lastH[0] ?? nextH[0];
  if (!leagueSrc) throw new Error("Lig/sezon belirlenemedi");
  const leagueId = leagueSrc.league.id;
  const season = leagueSrc.league.season;

  const [standingsRes, h2hRes, injuriesRes] = await Promise.all([
    call<ApiStanding>("/standings", { league: leagueId, season }).catch(() => [] as ApiStanding[]),
    call<ApiFixture>("/fixtures/headtohead", { h2h: `${h.id}-${a.id}`, last: 6 }).catch(() => [] as ApiFixture[]),
    fixture
      ? call<ApiInjury>("/injuries", { fixture: fixture.fixture.id }).catch(() => [] as ApiInjury[])
      : Promise.resolve([] as ApiInjury[]),
  ]);

  const table = standingsRes[0]?.league.standings.flat() ?? [];
  let lgHomeGoals = 0, lgAwayGoals = 0, lgHomePlayed = 0, hw = 0, d = 0, aw = 0;
  for (const row of table) {
    lgHomeGoals += row.home.goals.for;
    lgAwayGoals += row.away.goals.for;
    lgHomePlayed += row.home.played;
    hw += row.home.win;
    d += row.home.draw;
    aw += row.home.lose;
  }
  const hasLeague = lgHomePlayed >= 10;

  const split = (team: { id: number; name: string }, last: ApiFixture[]): TeamSplit => {
    const row = table.find((r) => r.team.id === team.id);
    return {
      id: team.id,
      name: team.name,
      rank: row?.rank ?? null,
      points: row?.points ?? null,
      played: row?.all.played ?? null,
      form: row?.form ?? null,
      description: row?.description ?? null,
      homePlayed: row?.home.played ?? 0,
      homeFor: row?.home.goals.for ?? 0,
      homeAgainst: row?.home.goals.against ?? 0,
      awayPlayed: row?.away.played ?? 0,
      awayFor: row?.away.goals.for ?? 0,
      awayAgainst: row?.away.goals.against ?? 0,
      lastResults: last.filter((f) => FINISHED.has(f.fixture.status.short)).map((f) => resultLine(f, team.id)),
      injuries: injuriesRes
        .filter((i) => i.team.id === team.id)
        .map((i) => ({ name: i.player.name, type: i.player.type, reason: i.player.reason })),
    };
  };

  return {
    fixtureId: fixture?.fixture.id ?? null,
    fixtureDate: fixture?.fixture.date ?? null,
    leagueName: leagueSrc.league.name,
    season,
    referee: fixture?.fixture.referee ?? null,
    venue: fixture?.fixture.venue?.name ?? null,
    home: split(h, lastH),
    away: split(a, lastA),
    leagueHomeGoals: hasLeague ? lgHomeGoals / lgHomePlayed : null,
    leagueAwayGoals: hasLeague ? lgAwayGoals / lgHomePlayed : null,
    baseRates: hasLeague ? { home: hw / lgHomePlayed, draw: d / lgHomePlayed, away: aw / lgHomePlayed } : null,
    h2h: h2hRes
      .filter((f) => FINISHED.has(f.fixture.status.short))
      .map((f) => `${fmtDate(f.fixture.date)} ${f.fixture.date.slice(0, 4)}: ${f.teams.home.name} ${f.goals.home}-${f.goals.away} ${f.teams.away.name}`),
  };
}

const avg = (g: number, n: number) => (n > 0 ? (g / n).toFixed(2) : "—");

function teamBlock(t: TeamSplit, role: string): string {
  return [
    `${role}: ${t.name}${t.rank ? ` — ${t.rank}. sıra, ${t.points} puan (${t.played} maç)` : ""}${t.description ? ` [${t.description}]` : ""}`,
    `  Form (son 5, en yeni sağda): ${t.form ?? "—"}`,
    `  İç saha: ${t.homePlayed} maç, maç başı ${avg(t.homeFor, t.homePlayed)} attı / ${avg(t.homeAgainst, t.homePlayed)} yedi`,
    `  Dış saha: ${t.awayPlayed} maç, maç başı ${avg(t.awayFor, t.awayPlayed)} attı / ${avg(t.awayAgainst, t.awayPlayed)} yedi`,
    `  Son maçlar: ${t.lastResults.slice(0, 6).join(" | ") || "—"}`,
    `  Resmi eksik listesi: ${t.injuries.length ? t.injuries.map((i) => `${i.name} (${i.type}: ${i.reason})`).join(", ") : "bildirilmemiş"}`,
  ].join("\n");
}

/** Ajan istemlerine eklenecek doğrulanmış veri özeti. */
export function structuredDataText(d: StructuredMatchData): string {
  const pct = (n: number) => `%${Math.round(n * 100)}`;
  return [
    `Kaynak: API-Football — ${d.leagueName} ${d.season}${d.fixtureDate ? ` | Maç: ${new Date(d.fixtureDate).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}` : ""}${d.venue ? ` | Stad: ${d.venue}` : ""}${d.referee ? ` | Hakem: ${d.referee}` : ""}`,
    teamBlock(d.home, "EV SAHİBİ"),
    teamBlock(d.away, "DEPLASMAN"),
    d.leagueHomeGoals != null
      ? `Lig ortalaması: ev sahibi maç başı ${d.leagueHomeGoals.toFixed(2)} gol, deplasman ${d.leagueAwayGoals!.toFixed(2)} gol`
      : "",
    d.baseRates ? `Lig taban oranı: 1 ${pct(d.baseRates.home)} / X ${pct(d.baseRates.draw)} / 2 ${pct(d.baseRates.away)}` : "",
    `H2H (son): ${d.h2h.join(" | ") || "—"}`,
  ]
    .filter(Boolean)
    .join("\n");
}
