/**
 * 🗃️ Sürpriz Motoru — kayıt, doğrulama, öğrenme ve performans raporu (sunucu tarafı).
 * Her keşif/analiz tahmini kaydedilir; maç oynanınca sonucu doğrulanır; doğrulanmış
 * örneklerden sinyal ağırlıkları yeniden öğrenilir ve bir sonraki tahminde kullanılır.
 */
import { db, ensureSchema, hasDatabase } from "@/db";
import { appSettings, upsetPredictions } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { ActualResult, outcomeOf, verifyMatchResult } from "./accuracy";
import { runWithConcurrency } from "./agents";
import type { UpsetEngineResult } from "./upsetEngine";
import {
  FEATURES,
  FEATURE_KEYS,
  PRIOR_WEIGHTS,
  TrainingRow,
  Weights,
  brier,
  learnWeights,
} from "./upsetMath";
import { APP_VERSION } from "./version";

type Row = typeof upsetPredictions.$inferSelect;
const DAY = 24 * 3600 * 1000;
const MIN_TRAIN = 12;

// ───────────── Ağırlıklar ─────────────

interface StoredWeights {
  weights: Weights;
  n: number;
  version: string;
  updatedAt: string;
}

let cache: { at: number; v: { weights: Weights; version: string; n: number } } | null = null;

export async function getUpsetWeights(): Promise<{ weights: Weights; version: string; n: number }> {
  if (!hasDatabase) return { weights: PRIOR_WEIGHTS, version: "prior", n: 0 };
  if (cache && Date.now() - cache.at < 10 * 60 * 1000) return cache.v;
  try {
    await ensureSchema();
    const r = await db.select().from(appSettings).where(eq(appSettings.key, "upset_weights"));
    const sw = r[0]?.value as StoredWeights | undefined;
    const v = sw?.weights
      ? { weights: { ...PRIOR_WEIGHTS, ...sw.weights }, version: sw.version, n: sw.n }
      : { weights: PRIOR_WEIGHTS, version: "prior", n: 0 };
    cache = { at: Date.now(), v };
    return v;
  } catch {
    return { weights: PRIOR_WEIGHTS, version: "prior", n: 0 };
  }
}

// ───────────── Kayıt ─────────────

const norm = (s: string) => s.toLocaleLowerCase("tr-TR").trim();
const keyOf = (h: string, a: string, d: string | null | undefined) => `${norm(h)}|${norm(a)}|${(d || "").trim()}`;

/** Aynı maç son 5 gün içinde kaydedildiyse günceller, yoksa ekler. Hata verirse sessizce geçer. */
export async function saveUpsetPrediction(
  r: UpsetEngineResult,
  meta: { league?: string | null; matchDate?: string | null; source: "discovery" | "analysis"; analysisId?: number | null }
): Promise<void> {
  if (!hasDatabase) return;
  try {
    await ensureSchema();
    const recent = await db
      .select()
      .from(upsetPredictions)
      .orderBy(desc(upsetPredictions.createdAt))
      .limit(400);
    const k = keyOf(r.homeTeam, r.awayTeam, meta.matchDate);
    const existing = recent.find(
      (x) =>
        !x.actualResult &&
        Date.now() - new Date(x.createdAt).getTime() < 5 * DAY &&
        (keyOf(x.homeTeam, x.awayTeam, x.matchDate) === k ||
          (keyOf(x.homeTeam, x.awayTeam, "") === keyOf(r.homeTeam, r.awayTeam, "") && (!x.matchDate || !meta.matchDate)))
    );
    // Tam analiz, hızlı keşiften daha zengin kanıta dayanır: keşif kaydının üzerine yazabilir, tersi olmaz.
    if (existing) {
      if (existing.source === "analysis" && meta.source === "discovery") return;
      await db
        .update(upsetPredictions)
        .set({
          engine: r,
          source: meta.source,
          analysisId: meta.analysisId ?? existing.analysisId,
          league: meta.league ?? existing.league,
          matchDate: meta.matchDate || existing.matchDate,
          appVersion: APP_VERSION,
          updatedAt: new Date(),
        })
        .where(eq(upsetPredictions.id, existing.id));
      return;
    }
    await db.insert(upsetPredictions).values({
      homeTeam: r.homeTeam,
      awayTeam: r.awayTeam,
      league: meta.league ?? null,
      matchDate: meta.matchDate || null,
      source: meta.source,
      analysisId: meta.analysisId ?? null,
      engine: r,
      appVersion: APP_VERSION,
    });
  } catch (e) {
    console.error("Sürpriz tahmini kaydedilemedi:", e);
  }
}

// ───────────── Doğrulama ─────────────

function shouldBePlayed(r: Row): boolean {
  if (r.matchDate) {
    const t = Date.parse(r.matchDate);
    if (!isNaN(t)) return t + 0.5 * DAY < Date.now();
  }
  const wait = r.source === "discovery" ? 3.5 : 2;
  return new Date(r.createdAt).getTime() + wait * DAY < Date.now();
}

function needsCheck(r: Row): boolean {
  const a = r.actualResult as ActualResult | null;
  if (a?.found) return false;
  if (!shouldBePlayed(r)) return false;
  if (r.verifiedAt && Date.now() - new Date(r.verifiedAt).getTime() < 12 * 3600 * 1000) return false;
  return Date.now() - new Date(r.createdAt).getTime() < 30 * DAY;
}

export async function verifyPendingUpsets(limit = 6): Promise<{ checked: number; found: number; remaining: number; log: string[] }> {
  if (!hasDatabase) return { checked: 0, found: 0, remaining: 0, log: [] };
  await ensureSchema();
  const rows = await db.select().from(upsetPredictions).orderBy(desc(upsetPredictions.createdAt));
  const pending = rows.filter(needsCheck);
  const batch = pending.slice(0, limit);
  const log: string[] = [];
  let found = 0;
  await runWithConcurrency(
    batch.map((r) => async () => {
      const name = `${r.homeTeam} - ${r.awayTeam}`;
      try {
        const actual = await verifyMatchResult(r.homeTeam, r.awayTeam, r.league, r.matchDate, new Date(r.createdAt));
        const eng = r.engine as UpsetEngineResult;
        let upset: boolean | null = null;
        if (actual.found) {
          found++;
          upset = outcomeOf(actual.homeGoals!, actual.awayGoals!) !== eng.favoriteOutcome;
        }
        await db
          .update(upsetPredictions)
          .set({ actualResult: actual, upset, verifiedAt: new Date() })
          .where(eq(upsetPredictions.id, r.id));
        log.push(
          actual.found
            ? `🧨 ${name}: ${actual.homeGoals}-${actual.awayGoals} — ${upset ? "SÜRPRİZ oldu" : "favori kazandı"} (motor alarmı: ${eng.level})`
            : `⏳ ${name}: sonuç henüz yok`
        );
      } catch (e) {
        log.push(`⚠️ ${name}: ${e instanceof Error ? e.message : String(e)}`);
        await db.update(upsetPredictions).set({ verifiedAt: new Date() }).where(eq(upsetPredictions.id, r.id)).catch(() => {});
      }
    }),
    3
  );
  if (found > 0) await relearnUpsetWeights().catch((e) => log.push(`⚠️ Ağırlık öğrenme: ${e instanceof Error ? e.message : e}`));
  return { checked: batch.length, found, remaining: Math.max(0, pending.length - batch.length), log };
}

// ───────────── Öğrenme ─────────────

async function verifiedRows(): Promise<Row[]> {
  await ensureSchema();
  const rows = await db.select().from(upsetPredictions).orderBy(desc(upsetPredictions.updatedAt));
  const seen = new Set<string>();
  const out: Row[] = [];
  for (const r of rows) {
    if (r.upset === null || !(r.actualResult as ActualResult | null)?.found) continue;
    const k = keyOf(r.homeTeam, r.awayTeam, "") + "|" + new Date(r.createdAt).toISOString().slice(0, 7);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

export async function relearnUpsetWeights(): Promise<StoredWeights | null> {
  if (!hasDatabase) return null;
  const rows = await verifiedRows();
  if (rows.length < MIN_TRAIN) return null;
  const train: TrainingRow[] = rows.map((r) => {
    const e = r.engine as UpsetEngineResult;
    return { features: e.features, marketUpset: e.marketUpset, upset: !!r.upset };
  });
  const weights = learnWeights(train);
  const sw: StoredWeights = {
    weights,
    n: rows.length,
    version: `öğrenilmiş-n${rows.length}`,
    updatedAt: new Date().toISOString(),
  };
  await db
    .insert(appSettings)
    .values({ key: "upset_weights", value: sw, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: sw, updatedAt: new Date() } });
  cache = null;
  return sw;
}

// ───────────── Rapor ─────────────

export async function upsetReport() {
  if (!hasDatabase) return { noDatabase: true };
  await ensureSchema();
  const all = await db.select().from(upsetPredictions).orderBy(desc(upsetPredictions.createdAt));
  const ver = await verifiedRows();
  const eng = (r: Row) => r.engine as UpsetEngineResult;

  const ys = ver.map((r) => !!r.upset);
  const modelBrier = brier(ver.map((r) => eng(r).upset), ys);
  const marketBrier = brier(ver.map((r) => eng(r).marketUpset), ys);

  const byLevel = (["YÜKSEK", "ORTA", "DÜŞÜK", "YOK"] as const).map((level) => {
    const rs = ver.filter((r) => eng(r).level === level);
    const hits = rs.filter((r) => r.upset).length;
    const mean = (f: (r: Row) => number) => (rs.length ? rs.reduce((s, r) => s + f(r), 0) / rs.length : null);
    return {
      level,
      total: rs.length,
      hits,
      observed: rs.length ? Math.round((hits / rs.length) * 1000) / 10 : null,
      marketExpected: rs.length ? Math.round(mean((r) => eng(r).marketUpset)! * 1000) / 10 : null,
      modelExpected: rs.length ? Math.round(mean((r) => eng(r).upset)! * 1000) / 10 : null,
    };
  });

  // Spor Toto kolonu isabeti
  let totoHits = 0, totoTotal = 0;
  for (const r of ver) {
    const a = r.actualResult as ActualResult;
    const out = outcomeOf(a.homeGoals!, a.awayGoals!);
    const col = eng(r).toto?.column;
    if (!col) continue;
    totoTotal++;
    if (col.includes(out)) totoHits++;
  }

  const w = await getUpsetWeights();
  const weights = FEATURE_KEYS.map((k) => ({
    key: k,
    label: FEATURES[k].label,
    prior: PRIOR_WEIGHTS[k],
    current: w.weights[k],
    seen: ver.filter((r) => (eng(r).features?.[k] || 0) > 0).length,
  }));

  return {
    totals: {
      predictions: all.length,
      verified: ver.length,
      pending: all.filter((r) => !(r.actualResult as ActualResult | null)?.found).length,
      upsetsHappened: ys.filter(Boolean).length,
      alarms: ver.filter((r) => ["ORTA", "YÜKSEK"].includes(eng(r).level)).length,
    },
    brier: { model: modelBrier, market: marketBrier },
    byLevel,
    toto: { hits: totoHits, total: totoTotal, rate: totoTotal ? Math.round((totoHits / totoTotal) * 1000) / 10 : null },
    weightsVersion: w.version,
    minTrain: MIN_TRAIN,
    weights,
    recent: all.slice(0, 30).map((r) => {
      const e = eng(r);
      const a = r.actualResult as ActualResult | null;
      return {
        id: r.id,
        homeTeam: r.homeTeam,
        awayTeam: r.awayTeam,
        league: r.league,
        matchDate: r.matchDate,
        source: r.source,
        createdAt: r.createdAt,
        favoriteTeam: e.favoriteTeam,
        level: e.level,
        marketUpset: e.marketUpset,
        upset: e.upset,
        toto: e.toto?.column,
        score: a?.found ? `${a.homeGoals}-${a.awayGoals}` : null,
        happened: r.upset,
      };
    }),
  };
}
