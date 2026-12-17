/**
 * 📐 KANTİTATİF MODEL — Dixon-Coles düzeltmeli Poisson gol modeli (saf matematik).
 *
 * λ (beklenen gol) iki kaynaktan gelir:
 *   1) İstatistik: iç/dış saha hücum-savunma güçleri × lig ortalaması (Maher yöntemi)
 *   2) Piyasa: 1X2 ve 2.5 Alt/Üst oranlarına en iyi uyan λ çifti (ters çözüm)
 * İkisi de varsa log-uzayda harmanlanır (piyasa %60). Sonra kanıtlı eksik/yorgunluk
 * sinyalleriyle küçük düzeltme yapılır ve skor matrisi hesaplanır.
 */
import type { DecimalOdds, ExtractedSignals, Triple } from "./upsetMath";
import { impliedProbs } from "./upsetMath";

const MAX_GOALS = 10;
/** Dixon-Coles düşük skor düzeltmesi (literatürde tipik -0.03…-0.13). */
export const DEFAULT_RHO = -0.08;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function pmfRow(l: number): number[] {
  const out: number[] = [];
  let p = Math.exp(-l);
  for (let k = 0; k <= MAX_GOALS; k++) {
    out.push(p);
    p = (p * l) / (k + 1);
  }
  return out;
}

/** Skor matrisi m[i][j] = P(ev i gol, deplasman j gol). */
export function scoreMatrix(lh: number, la: number, rho = DEFAULT_RHO): number[][] {
  const ph = pmfRow(lh);
  const pa = pmfRow(la);
  const m: number[][] = [];
  let total = 0;
  for (let i = 0; i <= MAX_GOALS; i++) {
    m.push([]);
    for (let j = 0; j <= MAX_GOALS; j++) {
      let tau = 1;
      if (i === 0 && j === 0) tau = 1 - lh * la * rho;
      else if (i === 0 && j === 1) tau = 1 + lh * rho;
      else if (i === 1 && j === 0) tau = 1 + la * rho;
      else if (i === 1 && j === 1) tau = 1 - rho;
      const v = Math.max(0, ph[i] * pa[j] * tau);
      m[i].push(v);
      total += v;
    }
  }
  for (const row of m) for (let j = 0; j < row.length; j++) row[j] /= total;
  return m;
}

export interface MatrixSummary {
  probs: Triple;
  over25: number;
  btts: number;
  topScores: { score: string; p: number }[];
}

export function summarize(m: number[][]): MatrixSummary {
  let home = 0, draw = 0, away = 0, over = 0, btts = 0;
  const scores: { score: string; p: number }[] = [];
  for (let i = 0; i < m.length; i++) {
    for (let j = 0; j < m[i].length; j++) {
      const p = m[i][j];
      if (i > j) home += p;
      else if (i === j) draw += p;
      else away += p;
      if (i + j > 2) over += p;
      if (i > 0 && j > 0) btts += p;
      scores.push({ score: `${i}-${j}`, p });
    }
  }
  scores.sort((a, b) => b.p - a.p);
  return {
    probs: { home: r3(home), draw: r3(draw), away: r3(away) },
    over25: r3(over),
    btts: r3(btts),
    topScores: scores.slice(0, 5).map((s) => ({ score: s.score, p: r3(s.p) })),
  };
}

// ───────────── λ kaynakları ─────────────

export interface SplitStats {
  homeFor: number; homeAgainst: number; homePlayed: number; // ev sahibinin İÇ saha toplamları
  awayFor: number; awayAgainst: number; awayPlayed: number; // deplasmanın DIŞ saha toplamları
  leagueHome?: number | null; // lig maç başı ev sahibi golü
  leagueAway?: number | null;
}

/**
 * Maher tipi hücum/savunma gücü. Az maçlı örneklemde değerler lig ortalamasına doğru çekilir
 * (6 maçlık önsel) — sezon başında aşırı uç λ üretmeyi önler.
 */
export function lambdasFromStats(s: SplitStats): { lh: number; la: number } | null {
  if (s.homePlayed < 2 || s.awayPlayed < 2) return null;
  const LH = s.leagueHome && s.leagueHome > 0.3 ? s.leagueHome : 1.45;
  const LA = s.leagueAway && s.leagueAway > 0.3 ? s.leagueAway : 1.15;
  const K = 6;
  const shrink = (total: number, n: number, prior: number) => (total + K * prior) / (n + K);
  const hAtt = shrink(s.homeFor, s.homePlayed, LH) / LH;      // evde hücum gücü
  const hDef = shrink(s.homeAgainst, s.homePlayed, LA) / LA;  // evde savunma zaafı
  const aAtt = shrink(s.awayFor, s.awayPlayed, LA) / LA;      // dışarıda hücum gücü
  const aDef = shrink(s.awayAgainst, s.awayPlayed, LH) / LH;  // dışarıda savunma zaafı
  return { lh: clamp(hAtt * aDef * LH, 0.2, 4.5), la: clamp(aAtt * hDef * LA, 0.15, 4) };
}

/** Piyasa olasılıklarına (1X2 + varsa 2.5 Üst) en iyi uyan λ çifti — kaba ızgara + ince ayar. */
export function lambdasFromMarket(p: Triple, over25?: number | null): { lh: number; la: number } {
  const err = (lh: number, la: number) => {
    const s = summarize(scoreMatrix(lh, la));
    let e = (s.probs.home - p.home) ** 2 + (s.probs.away - p.away) ** 2 + (s.probs.draw - p.draw) ** 2;
    if (over25 != null) e += 0.7 * (s.over25 - over25) ** 2;
    return e;
  };
  let best = { lh: 1.4, la: 1.1, e: Infinity };
  for (let lh = 0.2; lh <= 4; lh += 0.1) {
    for (let la = 0.15; la <= 3.5; la += 0.1) {
      const e = err(lh, la);
      if (e < best.e) best = { lh, la, e };
    }
  }
  const c = { ...best };
  for (let lh = c.lh - 0.1; lh <= c.lh + 0.1; lh += 0.01) {
    for (let la = c.la - 0.1; la <= c.la + 0.1; la += 0.01) {
      if (lh <= 0.05 || la <= 0.05) continue;
      const e = err(lh, la);
      if (e < best.e) best = { lh, la, e };
    }
  }
  return { lh: best.lh, la: best.la };
}

/** 2.5 Üst/Alt oranlarından marjsız Üst olasılığı. */
export function overProbFromOdds(over?: number | null, under?: number | null): number | null {
  if (!over || !under || over < 1.01 || under < 1.01) return null;
  const io = 1 / over, iu = 1 / under;
  return io / (io + iu);
}

// ───────────── Ana model ─────────────

export interface QuantInputs {
  stats?: SplitStats | null;
  odds?: (DecimalOdds & { over25?: number | null; under25?: number | null }) | null;
  /** Oranların kaynağı: API (doğrulanmış) ya da web metninden okunmuş. */
  oddsOrigin?: "api" | "web";
  /** Oran yoksa: web raporlarından çıkarılmış tahmini 1X2 olasılığı (0–1, en zayıf kaynak). */
  estimate?: Triple | null;
  signals?: ExtractedSignals | null;
}

export interface QuantResult extends MatrixSummary {
  lambdaHome: number;
  lambdaAway: number;
  source: "piyasa+istatistik" | "piyasa" | "istatistik" | "metin" | "lig-ortalaması";
  adjustments: string[];
  marketProbs: Triple | null;
  oddsOrigin: "api" | "web" | null;
  value: { outcome: "1" | "X" | "2" | "Üst 2.5" | "Alt 2.5"; odds: number; ev: number }[];
}

export function runQuantModel(inp: QuantInputs): QuantResult {
  const fromStats = inp.stats ? lambdasFromStats(inp.stats) : null;
  const marketProbs = inp.odds ? impliedProbs(inp.odds) : null;
  const pOver = overProbFromOdds(inp.odds?.over25, inp.odds?.under25);
  const fromMarket = marketProbs ? lambdasFromMarket(marketProbs, pOver) : null;

  let lh: number, la: number, source: QuantResult["source"];
  if (fromMarket && fromStats) {
    lh = Math.exp(0.6 * Math.log(fromMarket.lh) + 0.4 * Math.log(fromStats.lh));
    la = Math.exp(0.6 * Math.log(fromMarket.la) + 0.4 * Math.log(fromStats.la));
    source = "piyasa+istatistik";
  } else if (fromMarket) {
    ({ lh, la } = fromMarket);
    source = "piyasa";
  } else if (fromStats) {
    ({ lh, la } = fromStats);
    source = "istatistik";
  } else if (inp.estimate) {
    ({ lh, la } = lambdasFromMarket(inp.estimate));
    source = "metin";
  } else {
    lh = 1.45;
    la = 1.15;
    source = "lig-ortalaması";
  }

  // Kanıtlı sinyallerle küçük düzeltmeler (piyasa zaten bilinen bilgiyi fiyatladığı için ölçülü).
  const adjustments: string[] = [];
  const sig = inp.signals;
  const priced = !!fromMarket || !!inp.estimate; // piyasa/tahmin zaten bilgiyi içeriyorsa etkiyi yarıya indir
  const k = priced ? 0.5 : 1;
  const adj = (side: "home" | "away", factor: number, why: string) => {
    if (side === "home") lh *= factor;
    else la *= factor;
    adjustments.push(`${side === "home" ? "Ev" : "Dep"} λ ×${factor.toFixed(2)} — ${why}`);
  };
  if (sig) {
    for (const side of ["home", "away"] as const) {
      const t = sig[side];
      const abs = t.keyAbsences?.s ?? 0;
      if (abs) adj(side, 1 - 0.07 * abs * k, `önemli eksikler: ${t.keyAbsences?.why || ""}`);
      const fat = Math.max(t.fatigue?.s ?? 0, t.rotationRisk?.s ?? 0);
      if (fat) adj(side, 1 - 0.04 * fat * k, "yorgunluk/rotasyon");
      const other = side === "home" ? "away" : "home";
      if (abs >= 2) {
        // Eksik savunma/kaleci varsa rakibin λ'sı az da olsa artabilir — sadece güçlü kanıtta
        if (/kaleci|stoper|defans|savunma|goalkeeper|defender/i.test(t.keyAbsences?.why || "")) adj(other, 1 + 0.05 * k, "rakipte savunma eksikleri");
      }
    }
    if ((sig.lowTempo?.s ?? 0) > 0) {
      const f = 1 - 0.04 * (sig.lowTempo!.s) * k;
      lh *= f; la *= f;
      adjustments.push(`İki λ ×${f.toFixed(2)} — düşük tempo beklentisi`);
    }
    if ((sig.adverseConditions?.s ?? 0) > 0) {
      const f = 1 - 0.03 * (sig.adverseConditions!.s) * k;
      lh *= f; la *= f;
      adjustments.push(`İki λ ×${f.toFixed(2)} — zorlu saha/hava`);
    }
  }

  const summary = summarize(scoreMatrix(lh, la));
  const value: QuantResult["value"] = [];
  if (inp.odds) {
    const pairs: [QuantResult["value"][number]["outcome"], number, number | null | undefined][] = [
      ["1", summary.probs.home, inp.odds.home],
      ["X", summary.probs.draw, inp.odds.draw],
      ["2", summary.probs.away, inp.odds.away],
      ["Üst 2.5", summary.over25, inp.odds.over25],
      ["Alt 2.5", 1 - summary.over25, inp.odds.under25],
    ];
    for (const [o, p, od] of pairs) {
      if (!od) continue;
      const ev = p * od - 1;
      if (ev > 0.04) value.push({ outcome: o, odds: od, ev: r3(ev) });
    }
  }
  return {
    ...summary,
    lambdaHome: r3(lh),
    lambdaAway: r3(la),
    source,
    adjustments,
    oddsOrigin: inp.odds ? inp.oddsOrigin ?? "api" : null,
    marketProbs: marketProbs ? { home: r3(marketProbs.home), draw: r3(marketProbs.draw), away: r3(marketProbs.away) } : null,
    value,
  };
}

const pct = (n: number) => `%${Math.round(n * 100)}`;

/** UI ve diğer ajanlar için okunur rapor. */
export function quantModelText(q: QuantResult, homeTeam: string, awayTeam: string): string {
  const src: Record<QuantResult["source"], string> = {
    "piyasa+istatistik": "bahis oranları (%60) + iç/dış saha istatistikleri (%40)",
    piyasa: "bahis oranları (ters çözüm)",
    istatistik: "iç/dış saha hücum-savunma istatistikleri",
    metin: "web raporlarından çıkarılan gol ortalamaları (düşük güven)",
    "lig-ortalaması": "veri yok — lig ortalaması (çok düşük güven)",
  };
  return [
    `**Model:** Dixon-Coles düzeltmeli Poisson — kodla hesaplandı (λ kaynağı: ${src[q.source]}${q.oddsOrigin === "web" ? "; oranlar web metninden okundu, doğrulanmadı" : ""})`,
    `**Beklenen Gol (λ):** ${homeTeam} ${q.lambdaHome.toFixed(2)} | ${awayTeam} ${q.lambdaAway.toFixed(2)}`,
    ...(q.adjustments.length ? ["**Düzeltmeler:**", ...q.adjustments.map((a) => `• ${a}`)] : []),
    `**Maç Sonucu:** 1 ${pct(q.probs.home)} | X ${pct(q.probs.draw)} | 2 ${pct(q.probs.away)}`,
    q.marketProbs ? `**Piyasa (marjsız):** 1 ${pct(q.marketProbs.home)} | X ${pct(q.marketProbs.draw)} | 2 ${pct(q.marketProbs.away)}` : "",
    `**Gol Piyasası:** 2.5 Üst ${pct(q.over25)} / Alt ${pct(1 - q.over25)} | KG Var ${pct(q.btts)}`,
    `**En Olası Skorlar:** ${q.topScores.map((s) => `${s.score} (${pct(s.p)})`).join(", ")}`,
    q.value.length
      ? `**Değer (Value) Sinyali:** ${q.value.map((v) => `${v.outcome} @${v.odds} (+%${Math.round(v.ev * 100)} beklenen değer)`).join(", ")}`
      : q.marketProbs
      ? "**Değer (Value) Sinyali:** Belirgin değer yok — model piyasayla uyumlu."
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}
