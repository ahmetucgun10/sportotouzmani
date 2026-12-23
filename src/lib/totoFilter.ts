/**
 * 🎛️ Spor Toto Kolon Filtre Motoru (SportAgent AI)
 *
 * 15 maçlık Spor Toto kuponu için:
 *   1. Her maçta seçilen işaretlerden (1 / X / 2) tüm kolonları derinlik öncelikli üretir,
 *      kurallara uymayan dalları erkenden budar (14 milyon kolonu tek tek gezmeden).
 *   2. Kurallar: işaret sayısı, ardışık seri, senaryo grupları, model puanı,
 *      oynanma oranı ve sürpriz sayısı.
 *   3. Kalan kolonları istenen garantiye (15 / 14 / 13 / 12) göre açgözlü küme örtüsüyle azaltır:
 *      gerçek sonuç kalan kümedeyse, seçilen kolonlardan en az biri garanti kadar tutar.
 *   4. SportAgent AI olasılıklarıyla tam isabet olasılığını kesin, 14/13/12 isabet olasılığını
 *      Monte Carlo ile tahmin eder.
 *
 * Bu dosya saf TypeScript'tir; tarayıcıda ve sunucuda aynı şekilde çalışır.
 * Bilgi amaçlıdır, kazanç garantisi vermez.
 */

export type Sign = "1" | "X" | "2";
export const SIGNS: readonly Sign[] = ["1", "X", "2"] as const;
export const MATCH_COUNT = 15;

/** İşaret başına değer (olasılık ya da oynanma oranı). 0-1 veya 0-100 verilebilir. */
export type SignValues = Record<Sign, number>;

export interface MatchInput {
  /** Bu maç için kupona yazılan işaretler (en az bir tane). */
  picks: Sign[];
  /** Model olasılıkları (örn. SportAgent AI analizi). */
  prob?: SignValues;
  /** Türkiye geneli oynanma oranları. */
  playRate?: SignValues;
}

export interface Range {
  min?: number;
  max?: number;
}

/** Kolondaki belli bir işaretin sayısı. Örn. en az 6, en fazla 9 tane "1". */
export interface CountRule extends Range {
  sign: Sign;
}

/** Ardışık aynı işaret sınırı. sign verilmezse her işaret için geçerli. */
export interface StreakRule {
  sign?: Sign;
  max: number;
}

/**
 * Senaryo grubu: listedeki maçlardan kaçının belirtilen işaretlerle bitmesi gerektiği.
 * Örn. "3, 7 ve 11. maçlardan en az ikisi 1 olsun".
 */
export interface GroupRule extends Range {
  label?: string;
  items: { match: number; signs: Sign[] }[];
}

export interface FilterRules {
  counts?: CountRule[];
  streaks?: StreakRule[];
  groups?: GroupRule[];
  /** Model puanı: seçilen işaretlerin olasılık yüzdeleri toplamı (0-1500). */
  score?: Range;
  /** Oynanma puanı: seçilen işaretlerin oynanma yüzdeleri toplamı (0-1500). */
  play?: Range;
  /** Sürpriz sayısı: modelin en olası saymadığı işaretlerin kolondaki adedi. */
  surprises?: Range;
}

export interface GenerateOptions {
  /** Üretilecek en fazla kolon. Aşılırsa sonuç "truncated" işaretlenir. */
  maxColumns?: number;
}

export interface GenerateResult {
  /** Her kolon taban-3 kod olarak: 1 → 0, X → 1, 2 → 2, 1. maç en anlamlı basamak. */
  columns: Int32Array;
  /** Filtresiz toplam kolon sayısı (seçilen işaretlerin çarpımı). */
  total: number;
  truncated: boolean;
}

export interface ReduceResult {
  columns: Int32Array;
  guarantee: number;
}

export interface HitStats {
  /** Gerçek sonuç kolonlardan birine tam eşitse (15 bilme) olasılık, kesin değer. */
  p15: number;
  /** Monte Carlo tahminleri: en iyi kolonun en az k tutma olasılığı. */
  atLeast: Record<12 | 13 | 14 | 15, number>;
  simulations: number;
}

// ───────────────────────── Yardımcılar ─────────────────────────

const POW3: number[] = Array.from({ length: MATCH_COUNT }, (_, i) => 3 ** (MATCH_COUNT - 1 - i));
const SIGN_INDEX: Record<Sign, number> = { "1": 0, X: 1, "2": 2 };

function bounds(r: Range | undefined, lo: number, hi: number): [number, number] {
  return [r?.min ?? lo, r?.max ?? hi];
}

/** 0-1 ya da 0-100 verilmiş üçlüyü toplamı 1 olacak şekilde normalleştirir. */
export function normalize(v: SignValues): [number, number, number] {
  const a = [v["1"], v.X, v["2"]].map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  const s = a[0] + a[1] + a[2];
  if (s <= 0) return [1 / 3, 1 / 3, 1 / 3];
  return [a[0] / s, a[1] / s, a[2] / s];
}

/** "1X" gibi bir Toto önerisini işaret listesine çevirir (Sürpriz Motoru çıktısıyla uyumlu). */
export function picksFromString(s: string): Sign[] {
  const out = SIGNS.filter((g) => s.toUpperCase().replace(/0/g, "X").includes(g));
  return out.length ? [...out] : [...SIGNS];
}

export function decodeColumn(code: number): Sign[] {
  const out: Sign[] = [];
  for (let i = 0; i < MATCH_COUNT; i++) out.push(SIGNS[Math.floor(code / POW3[i]) % 3]);
  return out;
}

export function encodeColumn(signs: Sign[]): number {
  let c = 0;
  for (let i = 0; i < MATCH_COUNT; i++) c += SIGN_INDEX[signs[i]] * POW3[i];
  return c;
}

export function columnToString(code: number): string {
  return decodeColumn(code).join("");
}

function validateMatches(matches: MatchInput[]) {
  if (matches.length !== MATCH_COUNT) throw new Error(`Tam ${MATCH_COUNT} maç gerekli (gelen: ${matches.length}).`);
  matches.forEach((m, i) => {
    if (!m.picks?.length) throw new Error(`${i + 1}. maç için en az bir işaret seçin.`);
  });
}

// ───────────────────────── Üretim + filtre ─────────────────────────

/**
 * Seçilen işaretlerden kurallara uyan tüm kolonları üretir.
 * Derinlik öncelikli arama her adımda kalan maçların en iyi/en kötü katkısıyla sınır kontrolü yapar;
 * kurala uyması imkânsız dallar açılmadan atılır.
 */
export function generateColumns(matches: MatchInput[], rules: FilterRules = {}, opts: GenerateOptions = {}): GenerateResult {
  validateMatches(matches);
  const maxColumns = opts.maxColumns ?? 50_000;
  const n = MATCH_COUNT;

  // Maç başına seçili işaret indeksleri (tekrarsız)
  const picks: number[][] = matches.map((m) => [...new Set(m.picks.map((g) => SIGN_INDEX[g]))].sort());
  const total = picks.reduce((a, p) => a * p.length, 1);

  // Puan tabloları (tam sayı yüzde, toplamlar kesin kalsın)
  const hasProb = matches.every((m) => m.prob);
  const hasPlay = matches.every((m) => m.playRate);
  if ((rules.score || rules.surprises) && !hasProb) throw new Error("Model puanı ve sürpriz kuralı için 15 maçın olasılıkları gerekli.");
  if (rules.play && !hasPlay) throw new Error("Oynanma kuralı için 15 maçın oynanma oranları gerekli.");

  const probPct = matches.map((m) => (m.prob ? normalize(m.prob).map((x) => Math.round(x * 100)) : [0, 0, 0]));
  const playPct = matches.map((m) => (m.playRate ? normalize(m.playRate).map((x) => Math.round(x * 100)) : [0, 0, 0]));
  // Sürpriz: yuvarlanmamış olasılıkla, en olası işaretten küçük olan her işaret (yuvarlama eşitlik yaratmasın).
  const isSurprise = matches.map((m) => {
    if (!m.prob) return [0, 0, 0];
    const raw = normalize(m.prob);
    const best = Math.max(...raw);
    return raw.map((p) => (best - p > 1e-9 ? 1 : 0));
  });

  // Kalan maçların (i..n-1) seçili işaretler içinde alabileceği en küçük/en büyük değer
  const suffix = (tbl: number[][]) => {
    const lo = new Array(n + 1).fill(0), hi = new Array(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      const vals = picks[i].map((s) => tbl[i][s]);
      lo[i] = lo[i + 1] + Math.min(...vals);
      hi[i] = hi[i + 1] + Math.max(...vals);
    }
    return { lo, hi };
  };
  const scoreSuf = suffix(probPct);
  const playSuf = suffix(playPct);
  const surpSuf = suffix(isSurprise);

  const [scoreMin, scoreMax] = bounds(rules.score, -Infinity, Infinity);
  const [playMin, playMax] = bounds(rules.play, -Infinity, Infinity);
  const [surpMin, surpMax] = bounds(rules.surprises, -Infinity, Infinity);

  // İşaret sayısı kuralları → işaret başına [min, max]
  const cntMin = [0, 0, 0], cntMax = [n, n, n];
  for (const r of rules.counts ?? []) {
    const s = SIGN_INDEX[r.sign];
    cntMin[s] = Math.max(cntMin[s], r.min ?? 0);
    cntMax[s] = Math.min(cntMax[s], r.max ?? n);
  }
  // Kalan maçlarda işaret s'nin en fazla kaç kez seçilebileceği
  const canSign = [0, 1, 2].map((s) => {
    const a = new Array(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) a[i] = a[i + 1] + (picks[i].includes(s) ? 1 : 0);
    return a;
  });
  const mustSign = [0, 1, 2].map((s) => {
    const a = new Array(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) a[i] = a[i + 1] + (picks[i].length === 1 && picks[i][0] === s ? 1 : 0);
    return a;
  });

  // Ardışık seri sınırları işaret başına
  const streakMax = [n, n, n];
  for (const r of rules.streaks ?? []) {
    const targets = r.sign ? [SIGN_INDEX[r.sign]] : [0, 1, 2];
    for (const s of targets) streakMax[s] = Math.min(streakMax[s], Math.max(1, r.max));
  }

  // Gruplar: maç başına (grup, izinli işaret maskesi) listesi
  const groups = (rules.groups ?? []).map((g) => ({
    min: g.min ?? 0,
    max: g.max ?? g.items.length,
    mask: new Map(g.items.map((it) => [it.match, it.signs.reduce((m, s) => m | (1 << SIGN_INDEX[s]), 0)])),
  }));
  groups.forEach((g, gi) => {
    for (const k of g.mask.keys()) if (k < 0 || k >= n) throw new Error(`${gi + 1}. grupta geçersiz maç numarası.`);
  });
  const groupAt: { gi: number; mask: number }[][] = Array.from({ length: n }, () => []);
  groups.forEach((g, gi) => g.mask.forEach((mask, i) => groupAt[i].push({ gi, mask })));
  // Gruptaki kalan maçların en fazla / en az kaçı tutabilir
  const gCanHi = groups.map((g) => {
    const a = new Array(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      const m = g.mask.get(i);
      a[i] = a[i + 1] + (m !== undefined && picks[i].some((s) => m & (1 << s)) ? 1 : 0);
    }
    return a;
  });
  const gCanLo = groups.map((g) => {
    const a = new Array(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      const m = g.mask.get(i);
      a[i] = a[i + 1] + (m !== undefined && picks[i].every((s) => m & (1 << s)) ? 1 : 0);
    }
    return a;
  });

  const out: number[] = [];
  let truncated = false;
  const cnt = [0, 0, 0];
  const gHit = new Array(groups.length).fill(0);

  const feasible = (i: number, score: number, play: number, surp: number): boolean => {
    if (score + scoreSuf.hi[i] < scoreMin || score + scoreSuf.lo[i] > scoreMax) return false;
    if (play + playSuf.hi[i] < playMin || play + playSuf.lo[i] > playMax) return false;
    if (surp + surpSuf.hi[i] < surpMin || surp + surpSuf.lo[i] > surpMax) return false;
    for (let s = 0; s < 3; s++) {
      if (cnt[s] + mustSign[s][i] > cntMax[s]) return false;
      if (cnt[s] + canSign[s][i] < cntMin[s]) return false;
    }
    for (let g = 0; g < groups.length; g++) {
      if (gHit[g] + gCanHi[g][i] < groups[g].min) return false;
      if (gHit[g] + gCanLo[g][i] > groups[g].max) return false;
    }
    return true;
  };

  const dfs = (i: number, code: number, prev: number, run: number, score: number, play: number, surp: number) => {
    if (truncated) return;
    if (!feasible(i, score, play, surp)) return;
    if (i === n) {
      if (out.length >= maxColumns) {
        truncated = true;
        return;
      }
      out.push(code);
      return;
    }
    for (const s of picks[i]) {
      const r = s === prev ? run + 1 : 1;
      if (r > streakMax[s]) continue;
      cnt[s]++;
      for (const { gi, mask } of groupAt[i]) if (mask & (1 << s)) gHit[gi]++;
      dfs(i + 1, code + s * POW3[i], s, r, score + probPct[i][s], play + playPct[i][s], surp + isSurprise[i][s]);
      for (const { gi, mask } of groupAt[i]) if (mask & (1 << s)) gHit[gi]--;
      cnt[s]--;
      if (truncated) return;
    }
  };

  dfs(0, 0, -1, 0, 0, 0, 0);
  return { columns: Int32Array.from(out), total, truncated };
}

// ───────────────────────── Garantili azaltma ─────────────────────────

/** Bir kolonun ≤ d farklı maçla ulaşılabilen komşularını (kendisi dahil) dolaşır. */
function forEachBall(code: number, d: number, visit: (c: number) => void) {
  const digits = new Array(MATCH_COUNT);
  for (let i = 0; i < MATCH_COUNT; i++) digits[i] = Math.floor(code / POW3[i]) % 3;
  const rec = (start: number, left: number, c: number) => {
    visit(c);
    if (left === 0) return;
    for (let i = start; i < MATCH_COUNT; i++) {
      for (let s = 0; s < 3; s++) {
        if (s === digits[i]) continue;
        rec(i + 1, left - 1, c + (s - digits[i]) * POW3[i]);
      }
    }
  };
  rec(0, d, code);
}

const REDUCE_LIMIT: Record<number, number> = { 0: Infinity, 1: 100_000, 2: 20_000, 3: 4_000 };

/**
 * Kolon kümesini garantiye göre azaltır (açgözlü küme örtüsü, tembel öncelik kuyruğu).
 * guarantee = 14 → gerçek sonuç kümedeyse seçilenlerden biri en az 14 tutar.
 * Sonuç en küçük olmayabilir ama garanti her zaman sağlanır.
 */
export function reduceColumns(columns: Int32Array, guarantee: 12 | 13 | 14 | 15): ReduceResult {
  const d = MATCH_COUNT - guarantee;
  if (d === 0 || columns.length === 0) return { columns: Int32Array.from(columns), guarantee };
  if (columns.length > REDUCE_LIMIT[d]) {
    throw new Error(`${guarantee} garanti azaltma için en fazla ${REDUCE_LIMIT[d].toLocaleString("tr-TR")} kolon işlenebilir; önce filtreleri daraltın.`);
  }
  const index = new Map<number, number>();
  columns.forEach((c, i) => index.set(c, i));
  const covered = new Uint8Array(columns.length);
  let left = columns.length;

  const gain = (i: number) => {
    let g = 0;
    forEachBall(columns[i], d, (c) => {
      const j = index.get(c);
      if (j !== undefined && !covered[j]) g++;
    });
    return g;
  };

  // Maks-yığın: [kazanç, indeks]
  const heap: [number, number][] = [];
  const push = (x: [number, number]) => {
    heap.push(x);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heap[p][0] >= heap[k][0]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      k = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] > heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] > heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };

  for (let i = 0; i < columns.length; i++) push([gain(i), i]);
  const chosen: number[] = [];
  while (left > 0 && heap.length) {
    const [g, i] = pop();
    const fresh = gain(i);
    if (fresh === 0) continue;
    if (fresh < g && heap.length && heap[0][0] > fresh) {
      push([fresh, i]);
      continue;
    }
    chosen.push(columns[i]);
    forEachBall(columns[i], d, (c) => {
      const j = index.get(c);
      if (j !== undefined && !covered[j]) {
        covered[j] = 1;
        left--;
      }
    });
  }
  return { columns: Int32Array.from(chosen), guarantee };
}

/** Garantiyi doğrular: kümedeki her kolon, seçilenlerden birine en fazla (15 - garanti) uzaklıkta mı. */
export function verifyGuarantee(full: Int32Array, reduced: Int32Array, guarantee: number): boolean {
  const d = MATCH_COUNT - guarantee;
  const red = new Set(reduced);
  for (const c of full) {
    let ok = false;
    forEachBall(c, d, (x) => {
      if (!ok && red.has(x)) ok = true;
    });
    if (!ok) return false;
  }
  return true;
}

// ───────────────────────── İsabet olasılığı ─────────────────────────

/** Tekrarlanabilir sonuçlar için küçük, hızlı rastgele sayı üreteci (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Model olasılıklarına göre kolon setinin isabet dağılımı.
 * 15 bilme kesin hesaplanır (kolonlar farklı olduğu için olasılıklar toplanır);
 * 12-14 için maç sonuçları olasılıklardan örneklenip en iyi kolonun tuttuğu maç sayılır.
 */
export function hitStats(matches: MatchInput[], columns: Int32Array, opts: { simulations?: number; seed?: number } = {}): HitStats {
  validateMatches(matches);
  if (!matches.every((m) => m.prob)) throw new Error("İsabet olasılığı için 15 maçın olasılıkları gerekli.");
  const p = matches.map((m) => normalize(m.prob!));
  const n = MATCH_COUNT;
  const m = columns.length;

  let p15 = 0;
  const digits = new Uint8Array(m * n);
  for (let k = 0; k < m; k++) {
    let pr = 1;
    for (let i = 0; i < n; i++) {
      const s = Math.floor(columns[k] / POW3[i]) % 3;
      digits[k * n + i] = s;
      pr *= p[i][s];
    }
    p15 += pr;
  }

  const sims = opts.simulations ?? Math.max(200, Math.min(3000, Math.floor(30_000_000 / Math.max(1, m * n))));
  const rand = rng(opts.seed ?? 20261223);
  const hits = [0, 0, 0, 0]; // ≥12, ≥13, ≥14, ≥15
  const outcome = new Uint8Array(n);
  for (let t = 0; t < sims; t++) {
    for (let i = 0; i < n; i++) {
      const r = rand();
      outcome[i] = r < p[i][0] ? 0 : r < p[i][0] + p[i][1] ? 1 : 2;
    }
    let best = 0;
    for (let k = 0; k < m && best < n; k++) {
      let h = 0;
      const base = k * n;
      for (let i = 0; i < n; i++) if (digits[base + i] === outcome[i]) h++;
      if (h > best) best = h;
    }
    for (let j = 0; j < 4; j++) if (best >= 12 + j) hits[j]++;
  }
  return {
    p15,
    atLeast: { 12: hits[0] / sims, 13: hits[1] / sims, 14: hits[2] / sims, 15: hits[3] / sims },
    simulations: sims,
  };
}
