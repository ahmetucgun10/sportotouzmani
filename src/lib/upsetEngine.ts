/**
 * 🧨 SÜRPRİZ MOTORU (v3) — Ajan katmanı
 *  1) 📉 Oran Okuyucu: kaynaklardan 1X2 ondalık oranlarını çıkarır (marj kodda temizlenir)
 *  2) 🔬 Sinyal Çıkarıcı: her takım için kanıtlı sinyaller (0/1/2) — kanıtsız sinyal sayılmaz
 *  3) 🧮 Hesap: piyasa sürpriz olasılığı + öğrenilmiş ağırlıklarla düzeltme (upsetMath.ts)
 */
import { analyzeJSON } from "./openai";
import { todayLabel } from "./tavily";
import {
  ExtractedSignals,
  MATCH_SIGNALS,
  Side,
  TEAM_SIGNALS,
  TeamSignalKey,
  Triple,
  UpsetComputation,
  Weights,
  computeUpset,
  normTriple,
  validOdds,
  DecimalOdds,
  toFeatures,
  FeatureKey,
} from "./upsetMath";

export interface UpsetEngineResult extends UpsetComputation {
  homeTeam: string;
  awayTeam: string;
  favoriteTeam: string;
  underdogTeam: string;
  odds: DecimalOdds | null;
  features: Record<FeatureKey, number>;
  signals: ExtractedSignals;
  weightsVersion: string;
  headline: string;
}

const lvl = (v: unknown): 0 | 1 | 2 => {
  const n = Math.round(Number(v) || 0);
  return (n <= 0 ? 0 : n >= 2 ? 2 : 1) as 0 | 1 | 2;
};

function parseSignal(v: unknown) {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  return { s: lvl(o.s), why: String(o.why ?? "").slice(0, 220) };
}

function parseSide(v: unknown): Side | null {
  return v === "home" || v === "away" ? v : null;
}

function parseTeam(v: unknown): ExtractedSignals["home"] {
  const out: ExtractedSignals["home"] = {};
  if (!v || typeof v !== "object") return out;
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(TEAM_SIGNALS) as TeamSignalKey[]) {
    const s = parseSignal(o[k]);
    if (s) out[k] = s;
  }
  return out;
}

const teamSchema = Object.entries(TEAM_SIGNALS)
  .map(([k, d]) => `   "${k}": {"s":0|1|2,"why":string}   // ${d}`)
  .join("\n");
const matchSchema = Object.entries(MATCH_SIGNALS)
  .map(([k, d]) =>
    k === "oddsDrift" || k === "h2hEdge"
      ? ` "${k}": {"side":"home"|"away"|null,"s":0|1|2,"why":string}   // ${d}`
      : ` "${k}": {"s":0|1|2,"why":string}   // ${d}`
  )
  .join(",\n");

/** 📉🔬 Oranları ve sinyalleri tek çağrıda yapılandırır. */
export async function extractUpsetInputs(
  homeTeam: string,
  awayTeam: string,
  evidenceText: string,
  oddsText: string
): Promise<{ odds: DecimalOdds | null; estimate: Triple | null; signals: ExtractedSignals }> {
  const raw = await analyzeJSON<Record<string, unknown>>(
    `Sen sürpriz futbol sonuçlarını yakalamak için kanıt toplayan titiz bir analistsin. Bugün: ${todayLabel()}.
KURALLAR:
- Yalnızca kaynaklarda AÇIKÇA yazan bilgiyi kullan. Tahmin, genel kanı ya da eski sezon bilgisi sinyal DEĞİLDİR.
- Her sinyal için s: 0 = yok/kanıt yok, 1 = orta, 2 = güçlü. s>0 ise "why" alanına somut kanıt yaz (oyuncu adı, tarih, rakam). Kanıt yazamıyorsan s=0.
- "keyAbsences" yalnızca İLK 11 oyuncuları için geçerlidir (yedek oyuncu eksikliği sayılmaz).
- Oranlar: 1X2 ondalık oranlarını (ör. 1.85 / 3.60 / 4.20) kaynakta nasıl yazıyorsa aynen aktar; uydurma. Birden fazla büro varsa en güncel/ortalama olanı al. Bulamazsan null.
- Yalnızca geçerli JSON döndür.`,
    `Maç: ${homeTeam} (EV SAHİBİ = "home") vs ${awayTeam} (DEPLASMAN = "away")

═══ ORAN KAYNAKLARI ═══
${oddsText || "—"}

═══ MAÇ KANITLARI ═══
${evidenceText}

Şema:
{
 "odds": {"home":number,"draw":number,"away":number} | null,
 "estimate": {"home":number,"draw":number,"away":number} | null   // oran yoksa kaynaklardaki uzman/model olasılıkları (%), yoksa null
 "home": {
${teamSchema}
 },
 "away": { ...aynı alanlar... },
${matchSchema}
}`,
    { maxTokens: 1700, temperature: 0 }
  );

  const signals: ExtractedSignals = {
    home: parseTeam(raw.home),
    away: parseTeam(raw.away),
  };
  for (const k of ["oddsDrift", "h2hEdge"] as const) {
    const o = raw[k] as Record<string, unknown> | undefined;
    if (o && typeof o === "object") signals[k] = { side: parseSide(o.side), s: lvl(o.s), why: String(o.why ?? "").slice(0, 220) };
  }
  for (const k of ["lowTempo", "adverseConditions", "derby"] as const) {
    const s = parseSignal(raw[k]);
    if (s) signals[k] = s;
  }
  return { odds: validOdds(raw.odds), estimate: normTriple(raw.estimate), signals };
}

/** 🧨 Tek maç için Sürpriz Motoru'nu çalıştırır. */
export async function runUpsetEngine(params: {
  homeTeam: string;
  awayTeam: string;
  evidenceText: string;
  oddsText: string;
  weights?: Weights;
  weightsVersion?: string;
  /** Doğrulanmış oranlar (The Odds API) — verilirse metinden çıkarılan oranların yerine kullanılır. */
  verifiedOdds?: DecimalOdds | null;
  /** Lig taban oranı (0–1) — oran da tahmin de yoksa son çare. */
  base?: Triple | null;
}): Promise<UpsetEngineResult & { estimate: Triple | null }> {
  const { homeTeam, awayTeam } = params;
  const inp = await extractUpsetInputs(homeTeam, awayTeam, params.evidenceText, params.oddsText);
  const odds = params.verifiedOdds ?? inp.odds;
  const c = computeUpset({ odds, estimate: inp.estimate, signals: inp.signals, weights: params.weights, base: params.base ?? undefined });
  const favoriteTeam = c.favorite === "home" ? homeTeam : awayTeam;
  const underdogTeam = c.favorite === "home" ? awayTeam : homeTeam;
  const pct = (n: number) => `%${Math.round(n * 100)}`;
  const sText = c.surpriseOutcome === "X" ? "beraberlik" : `${underdogTeam} galibiyeti`;
  const headline =
    c.level === "YÜKSEK" || c.level === "ORTA"
      ? `⚡ Sürpriz alarmı (${c.level}): ${favoriteTeam} kazanamayabilir — piyasa ${pct(c.marketUpset)}, motor ${pct(c.upset)}. En olası sürpriz: ${sText}.`
      : c.level === "DÜŞÜK"
      ? `Hafif sürpriz sinyali: motor ${pct(c.upset)} (piyasa ${pct(c.marketUpset)}). ${favoriteTeam} yine favori.`
      : `Sürpriz sinyali yok: ${favoriteTeam} favori (kazanma ${pct(1 - c.upset)}).`;
  return {
    ...c,
    homeTeam,
    awayTeam,
    favoriteTeam,
    underdogTeam,
    odds,
    estimate: inp.estimate,
    features: toFeatures(inp.signals, c.favorite),
    signals: inp.signals,
    weightsVersion: params.weightsVersion || "prior",
    headline,
  };
}

/** Diğer ajanlara (Sürpriz Karar Ajanı vb.) verilecek kısa özet. */
export function upsetEngineNote(r: UpsetEngineResult): string {
  const pct = (n: number) => `%${Math.round(n * 100)}`;
  return [
    r.headline,
    `Piyasa (${r.marketSource === "odds" ? "oranlardan" : "tahmini"}): 1 ${pct(r.market.home)} / X ${pct(r.market.draw)} / 2 ${pct(r.market.away)}`,
    `Motor: 1 ${pct(r.model.home)} / X ${pct(r.model.draw)} / 2 ${pct(r.model.away)}`,
    ...r.contributions.slice(0, 6).map((c) => `• ${c.label} (${c.effect > 0 ? "+" : ""}${c.effect}): ${c.why}`),
  ].join("\n");
}
