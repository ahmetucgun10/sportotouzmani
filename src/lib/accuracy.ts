/**
 * İSABET TAKİP SİSTEMİ (v2.0)
 * - 🧾 Tahmin Yapılandırma: eski/yeni tahmin metnini ölçülebilir JSON'a çevirir
 * - ✅ Sonuç Doğrulama Ajanı: oynanmış maçın gerçek skorunu web'den bulur
 * - 📊 İsabet hesaplayıcı: MS (1X2), kesin skor, 2.5 alt/üst, KG, güvenli tercih, sürpriz
 * - 🗂️ Geçmiş Sicil: kendi hit oranlarını yeni analizlere geri besler
 */
import { analyzeJSON } from "./openai";
import { searchWeb, SearchResult, todayLabel } from "./tavily";
import { condense, sourcesToText } from "./agents";

export type Outcome = "1" | "X" | "2";

export interface StructuredPrediction {
  pick: Outcome | null; // Tahmin Komutanı ana tahmini
  calibratedPick?: Outcome | null; // Piyasa Uzlaşı & Kalibrasyon Ajanı kararı
  probs?: { home: number; draw: number; away: number } | null;
  calibratedProbs?: { home: number; draw: number; away: number } | null;
  score: string | null; // "2-1"
  over25: boolean | null; // true = 2.5 ÜST, false = ALT (tahmin yönü)
  btts: boolean | null; // true = KG VAR
  safePick: string | null; // serbest metin (ör. "1X", "1.5 Üst")
  surprise?: { result: string; score: string | null } | null;
}

export interface ActualResult {
  found: boolean;
  homeGoals: number | null;
  awayGoals: number | null;
  status: "played" | "not_played" | "unknown";
  date?: string | null;
  sources?: SearchResult[];
  checkedAt: string;
}

export interface Evaluation {
  ms: boolean | null;
  calibratedMs: boolean | null;
  exactScore: boolean | null;
  over25: boolean | null;
  btts: boolean | null;
  safePick: boolean | null;
  surprise: boolean | null; // sürpriz tahmini yapıldıysa tuttu mu
}

export function outcomeOf(h: number, a: number): Outcome {
  return h > a ? "1" : h < a ? "2" : "X";
}

function normOutcome(v: unknown): Outcome | null {
  const s = String(v ?? "").trim().toUpperCase();
  if (s === "1" || s === "X" || s === "2") return s;
  if (s === "0") return "X";
  return null;
}

function normScore(v: unknown): string | null {
  const m = String(v ?? "").match(/(\d+)\s*[-:–]\s*(\d+)/);
  return m ? `${parseInt(m[1])}-${parseInt(m[2])}` : null;
}

function normBool(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}

/** 🧾 Tahmin metnini ölçülebilir hale getirir (eski kayıtlar için de çalışır). */
export async function extractPrediction(
  homeTeam: string,
  awayTeam: string,
  finalPrediction: string
): Promise<StructuredPrediction> {
  const raw = await analyzeJSON<Record<string, unknown>>(
    "Bir futbol tahmin metnini ölçülebilir JSON'a çeviren bir ayrıştırıcısın. Metinde ne yazıyorsa onu aktar; yorum ekleme. Yalnızca geçerli JSON.",
    `Ev sahibi: ${homeTeam} | Deplasman: ${awayTeam}

TAHMİN METNİ:
${condense(finalPrediction, 3500)}

Şema:
{"pick":"1"|"X"|"2"|null  (Ana Tahmin: ev kazanır=1, beraberlik=X, deplasman=2),
 "probs":{"home":number,"draw":number,"away":number}|null (MS yüzdeleri),
 "score":"E-D"|null (Tahmini Skor, ev golü önce),
 "over25":true|false|null (2.5 ÜST yüzdesi ALT'tan büyükse true),
 "btts":true|false|null (KG VAR yüzdesi KG YOK'tan büyükse true),
 "safePick":string|null (En Yüksek İsabetli / Güvenli Tercih metni, kısa)}`,
    { maxTokens: 400, temperature: 0 }
  );
  const probs = raw.probs as { home?: number; draw?: number; away?: number } | null;
  return {
    pick: normOutcome(raw.pick),
    probs:
      probs && [probs.home, probs.draw, probs.away].every((n) => typeof n === "number")
        ? { home: probs.home!, draw: probs.draw!, away: probs.away! }
        : null,
    score: normScore(raw.score),
    over25: normBool(raw.over25),
    btts: normBool(raw.btts),
    safePick: raw.safePick ? String(raw.safePick).slice(0, 120) : null,
  };
}

/** ✅ Sonuç Doğrulama Ajanı: maçın gerçek skorunu bulur. */
export async function verifyMatchResult(
  homeTeam: string,
  awayTeam: string,
  league: string | null,
  matchDate: string | null,
  analysedAt: Date
): Promise<ActualResult> {
  const dateHint = matchDate || analysedAt.toISOString().slice(0, 10);
  const res = await searchWeb(
    `${homeTeam} vs ${awayTeam} ${league || ""} final score result ${dateHint} maç sonucu skor`,
    { maxResults: 7, topic: "general", searchDepth: "advanced", days: 60 }
  );
  const raw = await analyzeJSON<{
    status?: string;
    homeGoals?: number | null;
    awayGoals?: number | null;
    date?: string | null;
  }>(
    `Sen titiz bir maç sonucu doğrulayıcısısın. Bugün: ${todayLabel()}. Yalnızca kaynaklarda AÇIKÇA geçen, analiz tarihinden (${analysedAt
      .toISOString()
      .slice(0, 10)}) sonra veya o gün oynanmış ${homeTeam} - ${awayTeam} maçının NORMAL SÜRE (90 dk) skorunu verirsin. Eski sezonların maçlarını, kupa/rövanş karışıklığını ve tahmin sitelerinin 'predicted score' değerlerini ASLA sonuç sayma. Emin değilsen status="unknown". Yalnızca geçerli JSON.`,
    `Maç: ${homeTeam} (ev) vs ${awayTeam} (deplasman) | Lig: ${league || "?"} | Beklenen tarih: ${
      matchDate || "belirtilmemiş (analizden sonraki ilk karşılaşma)"
    }

KAYNAKLAR:
${condense(sourcesToText(res.results, res.answer), 4000)}

Şema: {"status":"played"|"not_played"|"unknown","homeGoals":number|null,"awayGoals":number|null,"date":string|null}
Not: homeGoals her zaman ${homeTeam} golüdür.`,
    { maxTokens: 200, temperature: 0 }
  );
  const status =
    raw.status === "played" || raw.status === "not_played" ? raw.status : "unknown";
  const hg = typeof raw.homeGoals === "number" ? raw.homeGoals : null;
  const ag = typeof raw.awayGoals === "number" ? raw.awayGoals : null;
  const found = status === "played" && hg !== null && ag !== null;
  return {
    found,
    homeGoals: found ? hg : null,
    awayGoals: found ? ag : null,
    status: found ? "played" : status === "played" ? "unknown" : status,
    date: raw.date ?? null,
    sources: res.results.slice(0, 4),
    checkedAt: new Date().toISOString(),
  };
}

/** Güvenli tercih metnini skora göre değerlendirir (yaygın kalıplar). */
export function evaluateSafePick(
  safePick: string | null,
  h: number,
  a: number,
  homeTeam: string,
  awayTeam: string
): boolean | null {
  if (!safePick) return null;
  const s = safePick.toLocaleLowerCase("tr-TR");
  const total = h + a;
  const out = outcomeOf(h, a);
  const ou = s.match(/(\d(?:[.,]5))\s*(üst|ust|over|alt|under)/);
  if (ou) {
    const line = parseFloat(ou[1].replace(",", "."));
    const over = /üst|ust|over/.test(ou[2]);
    return over ? total > line : total < line;
  }
  if (/kg\s*var|karşılıklı gol var|btts/.test(s)) return h > 0 && a > 0;
  if (/kg\s*yok/.test(s)) return !(h > 0 && a > 0);
  if (/\b1x\b|1-x/.test(s)) return out !== "2";
  if (/\bx2\b|x-2/.test(s)) return out !== "1";
  if (/\b12\b|1-2/.test(s)) return out !== "X";
  const hn = homeTeam.toLocaleLowerCase("tr-TR");
  const an = awayTeam.toLocaleLowerCase("tr-TR");
  if (/yenilmez|kaybetmez/.test(s)) {
    if (s.includes(hn)) return out !== "2";
    if (s.includes(an)) return out !== "1";
  }
  if (/beraberlik/.test(s)) return out === "X";
  if (/kazan/.test(s)) {
    if (s.includes(hn)) return out === "1";
    if (s.includes(an)) return out === "2";
  }
  return null; // değerlendirilemedi
}

export function evaluate(
  p: StructuredPrediction,
  r: ActualResult,
  homeTeam: string,
  awayTeam: string
): Evaluation | null {
  if (!r.found || r.homeGoals === null || r.awayGoals === null) return null;
  const h = r.homeGoals;
  const a = r.awayGoals;
  const out = outcomeOf(h, a);
  let surprise: boolean | null = null;
  if (p.surprise?.result) {
    const s = p.surprise.result.toLocaleLowerCase("tr-TR");
    const sOut: Outcome | null = /beraber/.test(s)
      ? "X"
      : s.includes(homeTeam.toLocaleLowerCase("tr-TR"))
      ? "1"
      : s.includes(awayTeam.toLocaleLowerCase("tr-TR"))
      ? "2"
      : null;
    surprise = sOut ? sOut === out : null;
  }
  return {
    ms: p.pick ? p.pick === out : null,
    calibratedMs: p.calibratedPick ? p.calibratedPick === out : null,
    exactScore: p.score ? p.score === `${h}-${a}` : null,
    over25: p.over25 === null ? null : p.over25 === h + a > 2.5,
    btts: p.btts === null ? null : p.btts === (h > 0 && a > 0),
    safePick: evaluateSafePick(p.safePick, h, a, homeTeam, awayTeam),
    surprise,
  };
}

export interface MarketStat {
  key: keyof Evaluation;
  label: string;
  hits: number;
  total: number;
  rate: number | null;
}

export const MARKET_LABELS: Record<keyof Evaluation, string> = {
  ms: "Maç Sonucu (Ana Tahmin)",
  calibratedMs: "Maç Sonucu (Kalibre Karar)",
  safePick: "Güvenli Tercih",
  over25: "2.5 Alt/Üst",
  btts: "Karşılıklı Gol",
  exactScore: "Kesin Skor",
  surprise: "Sürpriz Tahmini",
};

export function computeStats(evals: Evaluation[]): MarketStat[] {
  return (Object.keys(MARKET_LABELS) as (keyof Evaluation)[]).map((key) => {
    const vals = evals.map((e) => e[key]).filter((v): v is boolean => v !== null);
    const hits = vals.filter(Boolean).length;
    return {
      key,
      label: MARKET_LABELS[key],
      hits,
      total: vals.length,
      rate: vals.length ? Math.round((hits / vals.length) * 1000) / 10 : null,
    };
  });
}

/**
 * Genel tutturma oranı: değerlendirilebilen tüm temel pazarlardaki (MS, güvenli tercih,
 * 2.5, KG) tahminlerin toplam isabeti. Kesin skor ve sürpriz ayrı raporlanır.
 */
export function overallRate(evals: Evaluation[]): { hits: number; total: number; rate: number | null } {
  let hits = 0;
  let total = 0;
  for (const e of evals) {
    for (const k of ["ms", "safePick", "over25", "btts"] as const) {
      if (e[k] !== null) {
        total++;
        if (e[k]) hits++;
      }
    }
  }
  return { hits, total, rate: total ? Math.round((hits / total) * 1000) / 10 : null };
}

/**
 * 🗂️ Geçmiş Sicil: doğrulanmış kayıtlardan, yeni analizlerde kullanılacak kısa bir
 * kalibrasyon notu üretir (ör. "beraberlikleri az tahmin ediyorsun").
 */
export function buildTrackRecordNote(
  rows: { prediction: StructuredPrediction; actual: ActualResult; evaluation: Evaluation }[]
): string | null {
  const done = rows.filter((r) => r.actual.found);
  if (done.length < 5) return null;
  const stats = computeStats(done.map((r) => r.evaluation));
  const pickCounts = { "1": 0, X: 0, "2": 0 } as Record<Outcome, number>;
  const realCounts = { "1": 0, X: 0, "2": 0 } as Record<Outcome, number>;
  const pickHits = { "1": [0, 0], X: [0, 0], "2": [0, 0] } as Record<Outcome, [number, number]>;
  for (const r of done) {
    const real = outcomeOf(r.actual.homeGoals!, r.actual.awayGoals!);
    realCounts[real]++;
    const p = r.prediction.pick;
    if (p) {
      pickCounts[p]++;
      pickHits[p][1]++;
      if (p === real) pickHits[p][0]++;
    }
  }
  const pct = (a: number, b: number) => (b ? `%${Math.round((a / b) * 100)}` : "—");
  const lines = [
    `Sistemin doğrulanmış ${done.length} maçlık geçmiş sicili:`,
    ...stats.filter((s) => s.total > 0).map((s) => `• ${s.label}: ${s.hits}/${s.total} (%${s.rate})`),
    `• Tahmin dağılımı (1/X/2): ${pickCounts["1"]}/${pickCounts.X}/${pickCounts["2"]} — Gerçekleşen: ${realCounts["1"]}/${realCounts.X}/${realCounts["2"]}`,
    `• Ev sahibi tahmini isabeti ${pct(...pickHits["1"])}, beraberlik ${pct(...pickHits.X)}, deplasman ${pct(...pickHits["2"])}`,
  ];
  if (realCounts.X > pickCounts.X * 2 && realCounts.X >= 2)
    lines.push("⚠️ Beraberlikler sistematik olarak az tahmin ediliyor — yakın maçlarda X olasılığını yükselt.");
  if (pickHits["1"][1] >= 4 && pickHits["1"][0] / pickHits["1"][1] < 0.45)
    lines.push("⚠️ Ev sahibi favori seçimlerinde aşırı güven var — iç saha avantajını abartma.");
  return lines.join("\n");
}
