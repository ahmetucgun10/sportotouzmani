/**
 * SÜRPRİZ MOTORU — SAYISAL ÇEKİRDEK (v3)
 *
 * Fikir: "Sürpriz" = piyasanın favorisinin KAZANAMAMASI (beraberlik ya da underdog galibiyeti).
 * Piyasa (bahis oranları) bu ihtimali zaten fiyatlar; amacımız piyasanın GÖZDEN KAÇIRDIĞI
 * sinyalleri bulup bu olasılığı yukarı/aşağı düzeltmek ve bunu zamanla ölçerek öğrenmektir.
 *
 *   logit(P_sürpriz) = logit(P_piyasa_sürpriz) + Σ ağırlık_i × sinyal_gücü_i
 *
 * Bu dosya saf matematiktir (ağ/AI çağrısı yok) — hem sunucu hem tarayıcı kullanabilir.
 */

export type Side = "home" | "away";
export type Outcome = "1" | "X" | "2";
export type Triple = { home: number; draw: number; away: number };

// ───────────────────────── Sinyaller ─────────────────────────

/** Takım bazlı sinyaller (her biri 0 = yok, 1 = orta, 2 = güçlü). */
export const TEAM_SIGNALS = {
  keyAbsences: "Önemli eksikler (sakat/cezalı as oyuncular)",
  fatigue: "Yorgunluk / yoğun fikstür (Avrupa, kupa, kısa dinlenme, uzun seyahat)",
  rotationRisk: "Rotasyon riski (daha önemli bir maç öncesi, kupaya öncelik)",
  highMotivation: "Yüksek motivasyon (küme düşme/şampiyonluk yarışı, derbi, yeni hoca etkisi)",
  lowMotivation: "Düşük motivasyon (hedefsiz, sezon sonu, hedefe ulaşmış)",
  turmoil: "İç karışıklık (hoca krizi, soyunma odası sorunu, yönetim/maaş krizi)",
  xgOverperf: "xG'nin üstünde performans (şanslı sonuçlar, geri dönüş riski)",
  xgUnderperf: "xG'nin altında performans (şanssız sonuçlar, toparlanma potansiyeli)",
  venueStrength: "Bu sahada güçlü sicil (ev sahibi iç sahada / deplasman takımı dışarıda)",
  venueWeakness: "Bu sahada zayıf sicil",
} as const;
export type TeamSignalKey = keyof typeof TEAM_SIGNALS;

export const MATCH_SIGNALS = {
  oddsDrift: "Oran kayması (hangi tarafa para giriyor)",
  h2hEdge: "Yakın dönem H2H üstünlüğü",
  lowTempo: "Düşük tempolu / az gollü maç beklentisi (kapanan underdog, iki temkinli takım)",
  adverseConditions: "Zorlu koşullar (kötü zemin, yağmur/kar, rüzgar, sıcak)",
  derby: "Derbi / rekabet maçı",
} as const;

export interface SignalValue {
  s: 0 | 1 | 2;
  why: string; // somut kanıt (kanıt yoksa s=0'a çekilir)
}

export interface ExtractedSignals {
  home: Partial<Record<TeamSignalKey, SignalValue>>;
  away: Partial<Record<TeamSignalKey, SignalValue>>;
  oddsDrift?: { side: Side | null; s: 0 | 1 | 2; why: string };
  h2hEdge?: { side: Side | null; s: 0 | 1 | 2; why: string };
  lowTempo?: SignalValue;
  adverseConditions?: SignalValue;
  derby?: SignalValue;
}

/**
 * Model özellikleri — FAVORİ/UNDERDOG'a göre. Pozitif ağırlık = sürpriz ihtimalini artırır.
 * Ağırlıklar bilinçli olarak küçüktür: piyasa kamuya açık bilgiyi zaten fiyatlıyor.
 */
export const FEATURES = {
  fav_absences: { label: "Favoride önemli eksikler", w: 0.22 },
  fav_fatigue: { label: "Favoride yorgunluk / yoğun fikstür", w: 0.15 },
  fav_rotation: { label: "Favoride rotasyon riski", w: 0.18 },
  fav_lowmot: { label: "Favoride düşük motivasyon", w: 0.15 },
  fav_turmoil: { label: "Favoride iç karışıklık", w: 0.12 },
  fav_overperf: { label: "Favori xG'nin üstünde (şanslı)", w: 0.1 },
  fav_venue_weak: { label: "Favori bu sahada zayıf", w: 0.12 },
  dog_motivation: { label: "Underdog'da yüksek motivasyon", w: 0.12 },
  dog_underperf: { label: "Underdog xG'nin altında (şanssız)", w: 0.08 },
  dog_venue_strong: { label: "Underdog bu sahada güçlü", w: 0.12 },
  drift_to_dog: { label: "Oranlar underdog lehine kayıyor", w: 0.15 },
  h2h_dog: { label: "H2H'de underdog üstün", w: 0.06 },
  low_tempo: { label: "Az gollü / kapalı maç beklentisi", w: 0.12 },
  adverse: { label: "Zorlu saha/hava koşulları", w: 0.08 },
  derby: { label: "Derbi / rekabet maçı", w: 0.1 },
  // Favoriyi güçlendiren (sürprizi azaltan) sinyaller
  dog_absences: { label: "Underdog'da önemli eksikler", w: -0.18 },
  dog_fatigue: { label: "Underdog'da yorgunluk", w: -0.1 },
  fav_motivation: { label: "Favoride yüksek motivasyon", w: -0.08 },
  drift_to_fav: { label: "Oranlar favori lehine kayıyor", w: -0.15 },
  fav_venue_strong: { label: "Favori bu sahada güçlü", w: -0.1 },
} as const;
export type FeatureKey = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];
export type Weights = Record<FeatureKey, number>;
export const PRIOR_WEIGHTS: Weights = Object.fromEntries(
  FEATURE_KEYS.map((k) => [k, FEATURES[k].w])
) as Weights;

/** Toplam düzeltmenin üst sınırı (log-odds). ±1.0 ≈ %30'luk olasılığı %13–%54 aralığına taşır. */
export const MAX_SHIFT = 1.0;

// ───────────────────────── Yardımcılar ─────────────────────────

export const logit = (p: number) => Math.log(p / (1 - p));
export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface DecimalOdds {
  home: number;
  draw: number;
  away: number;
}

export function validOdds(o: unknown): DecimalOdds | null {
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  const h = Number(r.home), d = Number(r.draw), a = Number(r.away);
  if (![h, d, a].every((n) => isFinite(n) && n >= 1.01 && n <= 60)) return null;
  const overround = 1 / h + 1 / d + 1 / a;
  // Gerçek bir 1X2 piyasasında toplam ima edilen olasılık ~%100-%115 arasıdır.
  if (overround < 0.98 || overround > 1.2) return null;
  return { home: h, draw: d, away: a };
}

/**
 * Oranlardan marjı temizlenmiş olasılık — "power" yöntemi: Σ (1/o_i)^k = 1 olacak k bulunur.
 * Orantılı yöntemden farkı: uzun oranlardaki (underdog) şişkinliği (favori-longshot yanlılığı)
 * daha doğru temizler; sürpriz olasılığını olduğundan büyük göstermez.
 */
export function impliedProbs(o: DecimalOdds): Triple {
  const inv = [1 / o.home, 1 / o.draw, 1 / o.away];
  const f = (k: number) => inv.reduce((s, x) => s + Math.pow(x, k), 0) - 1;
  let lo = 0.5, hi = 2.5;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid; else hi = mid;
  }
  const k = (lo + hi) / 2;
  const p = inv.map((x) => Math.pow(x, k));
  const s = p[0] + p[1] + p[2];
  return { home: p[0] / s, draw: p[1] / s, away: p[2] / s };
}

export function normTriple(t: unknown): Triple | null {
  if (!t || typeof t !== "object") return null;
  const o = t as Record<string, unknown>;
  const h = Number(o.home), d = Number(o.draw), a = Number(o.away);
  if (![h, d, a].every((n) => isFinite(n) && n >= 0)) return null;
  const s = h + d + a;
  if (s <= 0) return null;
  return { home: h / s, draw: d / s, away: a / s };
}

// ───────────────────────── Özellik çıkarımı ─────────────────────────

const sv = (v?: { s?: number; why?: string } | null): number =>
  v && v.why && String(v.why).trim().length >= 6 ? clamp(Math.round(Number(v.s) || 0), 0, 2) : 0;

export function toFeatures(sig: ExtractedSignals, favorite: Side): Record<FeatureKey, number> {
  const fav = favorite === "home" ? sig.home : sig.away;
  const dog = favorite === "home" ? sig.away : sig.home;
  const dog_side: Side = favorite === "home" ? "away" : "home";
  const drift = sig.oddsDrift;
  const h2h = sig.h2hEdge;
  return {
    fav_absences: sv(fav.keyAbsences),
    fav_fatigue: sv(fav.fatigue),
    fav_rotation: sv(fav.rotationRisk),
    fav_lowmot: sv(fav.lowMotivation),
    fav_turmoil: sv(fav.turmoil),
    fav_overperf: sv(fav.xgOverperf),
    fav_venue_weak: sv(fav.venueWeakness),
    dog_motivation: sv(dog.highMotivation),
    dog_underperf: sv(dog.xgUnderperf),
    dog_venue_strong: sv(dog.venueStrength),
    drift_to_dog: drift?.side === dog_side ? sv(drift) : 0,
    h2h_dog: h2h?.side === dog_side ? sv(h2h) : 0,
    low_tempo: sv(sig.lowTempo),
    adverse: sv(sig.adverseConditions),
    derby: sv(sig.derby) ? 2 : 0,
    dog_absences: sv(dog.keyAbsences),
    dog_fatigue: sv(dog.fatigue),
    fav_motivation: sv(fav.highMotivation),
    drift_to_fav: drift?.side === favorite ? sv(drift) : 0,
    fav_venue_strong: sv(fav.venueStrength),
  };
}

export function evidenceList(sig: ExtractedSignals, favorite: Side): { key: FeatureKey; s: number; why: string }[] {
  const fav = favorite === "home" ? sig.home : sig.away;
  const dog = favorite === "home" ? sig.away : sig.home;
  const dogSide: Side = favorite === "home" ? "away" : "home";
  const map: [FeatureKey, { s?: number; why?: string } | undefined][] = [
    ["fav_absences", fav.keyAbsences],
    ["fav_fatigue", fav.fatigue],
    ["fav_rotation", fav.rotationRisk],
    ["fav_lowmot", fav.lowMotivation],
    ["fav_turmoil", fav.turmoil],
    ["fav_overperf", fav.xgOverperf],
    ["fav_venue_weak", fav.venueWeakness],
    ["dog_motivation", dog.highMotivation],
    ["dog_underperf", dog.xgUnderperf],
    ["dog_venue_strong", dog.venueStrength],
    ["drift_to_dog", sig.oddsDrift?.side === dogSide ? sig.oddsDrift : undefined],
    ["h2h_dog", sig.h2hEdge?.side === dogSide ? sig.h2hEdge : undefined],
    ["low_tempo", sig.lowTempo],
    ["adverse", sig.adverseConditions],
    ["derby", sig.derby],
    ["dog_absences", dog.keyAbsences],
    ["dog_fatigue", dog.fatigue],
    ["fav_motivation", fav.highMotivation],
    ["drift_to_fav", sig.oddsDrift?.side === favorite ? sig.oddsDrift : undefined],
    ["fav_venue_strong", fav.venueStrength],
  ];
  return map
    .map(([key, v]) => ({ key, s: sv(v), why: String(v?.why || "").trim() }))
    .filter((e) => e.s > 0);
}

// ───────────────────────── Motor ─────────────────────────

export type AlarmLevel = "YOK" | "DÜŞÜK" | "ORTA" | "YÜKSEK";

export interface TotoAdvice {
  /** Spor Toto kolonu için öneri: "1", "X", "2", "1X", "X2", "12", "1X2" */
  column: string;
  kind: "BANKO" | "ÇİFT" | "ÜÇLÜ";
  coverage: number; // seçilen işaretlerin toplam olasılığı
  note: string;
}

export interface UpsetComputation {
  favorite: Side;
  favoriteOutcome: Outcome;
  marketSource: "odds" | "estimate" | "base";
  market: Triple; // piyasa (marjsız) olasılıkları
  model: Triple; // sinyallerle düzeltilmiş olasılıklar
  marketUpset: number; // piyasaya göre favorinin kazanamama olasılığı
  upset: number; // motorun favorinin kazanamama olasılığı
  lift: number; // upset - marketUpset
  dogWin: number; // underdog galibiyeti (büyük sürpriz)
  shift: number; // log-odds düzeltmesi
  level: AlarmLevel;
  surpriseOutcome: Outcome; // sürpriz olursa en olası şekli (X ya da underdog)
  contributions: { key: FeatureKey; label: string; s: number; w: number; effect: number; why: string }[];
  toto: TotoAdvice;
  value: { outcome: Outcome; odds: number; ev: number }[]; // pozitif beklenen değer (yalnızca bilgi)
}

export function outcomeOfSide(s: Side): Outcome {
  return s === "home" ? "1" : "2";
}

export function computeUpset(params: {
  odds: DecimalOdds | null;
  estimate: Triple | null; // oran yoksa kaynaklardan tahmini olasılık
  signals: ExtractedSignals;
  weights?: Weights;
  base?: Triple; // lig taban oranı (en son çare)
}): UpsetComputation {
  const weights = params.weights ?? PRIOR_WEIGHTS;
  let marketSource: UpsetComputation["marketSource"] = "base";
  let market: Triple = params.base ?? { home: 0.45, draw: 0.27, away: 0.28 };
  if (params.odds) {
    market = impliedProbs(params.odds);
    marketSource = "odds";
  } else if (params.estimate) {
    market = params.estimate;
    marketSource = "estimate";
  }

  const favorite: Side = market.home >= market.away ? "home" : "away";
  const pFav = favorite === "home" ? market.home : market.away;
  const pDog = favorite === "home" ? market.away : market.home;
  const marketUpset = clamp(1 - pFav, 0.03, 0.97);

  const feats = toFeatures(params.signals, favorite);
  const ev = evidenceList(params.signals, favorite);
  let shift = 0;
  const contributions: UpsetComputation["contributions"] = [];
  for (const k of FEATURE_KEYS) {
    const s = feats[k];
    if (!s) continue;
    const effect = weights[k] * s;
    shift += effect;
    contributions.push({
      key: k,
      label: FEATURES[k].label,
      s,
      w: r3(weights[k]),
      effect: r3(effect),
      why: ev.find((e) => e.key === k)?.why || "",
    });
  }
  // Piyasa oranı yoksa sinyallere daha az güven (tahmini olasılık zaten sinyallerden etkilenmiş olabilir)
  if (marketSource !== "odds") shift *= 0.6;
  shift = clamp(shift, -MAX_SHIFT, MAX_SHIFT);
  contributions.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));

  const upset = sigmoid(logit(marketUpset) + shift);

  // Sürprizin beraberlik / underdog galibiyeti arasında paylaşımı
  let drawShare = market.draw / (market.draw + pDog);
  drawShare += 0.04 * feats.low_tempo + 0.02 * (feats.derby ? 1 : 0) + 0.02 * feats.adverse;
  drawShare -= 0.03 * feats.dog_venue_strong + 0.02 * feats.drift_to_dog;
  drawShare = clamp(drawShare, 0.25, 0.85);

  const draw = upset * drawShare;
  const dogWin = upset * (1 - drawShare);
  const favWin = 1 - upset;
  const model: Triple =
    favorite === "home" ? { home: favWin, draw, away: dogWin } : { home: dogWin, draw, away: favWin };

  const lift = upset - marketUpset;
  const level: AlarmLevel =
    upset >= 0.5 && lift >= 0.07
      ? "YÜKSEK"
      : upset >= 0.38 && lift >= 0.05
      ? "ORTA"
      : lift >= 0.03
      ? "DÜŞÜK"
      : "YOK";
  const surpriseOutcome: Outcome = draw >= dogWin ? "X" : outcomeOfSide(favorite === "home" ? "away" : "home");

  const toto = totoAdvice(model, level);

  const value: UpsetComputation["value"] = [];
  if (params.odds) {
    const pairs: [Outcome, number, number][] = [
      ["1", model.home, params.odds.home],
      ["X", model.draw, params.odds.draw],
      ["2", model.away, params.odds.away],
    ];
    for (const [o, p, od] of pairs) {
      const e = p * od - 1;
      if (e > 0.03) value.push({ outcome: o, odds: od, ev: r3(e) });
    }
  }

  return {
    favorite,
    favoriteOutcome: outcomeOfSide(favorite),
    marketSource,
    market: { home: r3(market.home), draw: r3(market.draw), away: r3(market.away) },
    model: { home: r3(model.home), draw: r3(model.draw), away: r3(model.away) },
    marketUpset: r3(marketUpset),
    upset: r3(upset),
    lift: r3(lift),
    dogWin: r3(dogWin),
    shift: r3(shift),
    level,
    surpriseOutcome,
    contributions,
    toto,
    value,
  };
}

/** Spor Toto kolonu önerisi: tek işaret (banko), çift ya da üçlü. */
export function totoAdvice(p: Triple, level: AlarmLevel): TotoAdvice {
  const arr: [Outcome, number][] = [
    ["1", p.home],
    ["X", p.draw],
    ["2", p.away],
  ];
  arr.sort((a, b) => b[1] - a[1]);
  const order = (s: Outcome[]) => ["1", "X", "2"].filter((x) => s.includes(x as Outcome)).join("");
  const top = arr[0], two = arr[0][1] + arr[1][1];
  if (top[1] >= 0.6 && (level === "YOK" || level === "DÜŞÜK")) {
    return { column: top[0], kind: "BANKO", coverage: r3(top[1]), note: "Favori net; tek işaret yeterli." };
  }
  if (two >= 0.74) {
    const col = order([arr[0][0], arr[1][0]]);
    return {
      column: col,
      kind: "ÇİFT",
      coverage: r3(two),
      note:
        level === "ORTA" || level === "YÜKSEK"
          ? "Sürpriz alarmı var; sürpriz ihtimalini kapsayan çift işaret."
          : "Belirsizlik var; çift işaretle güvenceye al.",
    };
  }
  return { column: "1X2", kind: "ÜÇLÜ", coverage: 1, note: "Çok açık maç; kuponda üçlemek mantıklı." };
}

// ───────────────────────── Öğrenme ─────────────────────────

export interface TrainingRow {
  features: Record<FeatureKey, number>;
  marketUpset: number;
  upset: boolean; // gerçekleşti mi
}

/**
 * Ağırlıkları doğrulanmış sonuçlardan öğrenir: önsel (prior) ağırlıklara doğru çeken
 * L2 cezalı lojistik regresyon, piyasa olasılığı "offset" olarak sabit.
 *   kayıp = Σ logloss + λ·||w − w_prior||²
 * Az veriyle ağırlıklar öncele yakın kalır; veri arttıkça gerçek sinyal gücüne yaklaşır.
 */
export function learnWeights(rows: TrainingRow[], opts: { lambda?: number; iters?: number; lr?: number } = {}): Weights {
  const lambda = opts.lambda ?? 3;
  const iters = opts.iters ?? 600;
  const lr = opts.lr ?? 0.05;
  const w: Weights = { ...PRIOR_WEIGHTS };
  if (rows.length === 0) return w;
  for (let it = 0; it < iters; it++) {
    const grad = Object.fromEntries(FEATURE_KEYS.map((k) => [k, 0])) as Weights;
    for (const r of rows) {
      let z = logit(clamp(r.marketUpset, 0.03, 0.97));
      let shift = 0;
      for (const k of FEATURE_KEYS) shift += w[k] * (r.features[k] || 0);
      z += clamp(shift, -MAX_SHIFT, MAX_SHIFT);
      const err = sigmoid(z) - (r.upset ? 1 : 0);
      for (const k of FEATURE_KEYS) if (r.features[k]) grad[k] += err * r.features[k];
    }
    for (const k of FEATURE_KEYS) {
      const g = grad[k] / rows.length + (2 * lambda * (w[k] - PRIOR_WEIGHTS[k])) / rows.length;
      w[k] = clamp(w[k] - lr * g * 10, -0.6, 0.6);
    }
  }
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, r3(w[k])])) as Weights;
}

/** Brier skoru (düşük = daha iyi). */
export function brier(ps: number[], ys: boolean[]): number | null {
  if (!ps.length) return null;
  let s = 0;
  for (let i = 0; i < ps.length; i++) s += (ps[i] - (ys[i] ? 1 : 0)) ** 2;
  return r3(s / ps.length);
}
