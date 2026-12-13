/** Sunucu tarafı: doğrulama & isabet istatistikleri (veritabanı gerektirir). */
import { db, ensureSchema, hasDatabase } from "@/db";
import { matchAnalyses } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import {
  ActualResult,
  Evaluation,
  StructuredPrediction,
  buildTrackRecordNote,
  computeStats,
  evaluate,
  extractPrediction,
  overallRate,
  verifyMatchResult,
} from "./accuracy";
import { runWithConcurrency } from "./agents";

type Row = typeof matchAnalyses.$inferSelect;

const DAY = 24 * 3600 * 1000;

/** Maç oynanmış olmalı mı? (maç tarihi geçmiş ya da tarih yoksa analizden 2 gün geçmiş) */
function shouldBePlayed(r: Row): boolean {
  const now = Date.now();
  if (r.matchDate) {
    const t = Date.parse(r.matchDate);
    if (!isNaN(t)) return t + 0.5 * DAY < now; // maç gününün ertesi
  }
  return new Date(r.createdAt).getTime() + 2 * DAY < now;
}

function needsCheck(r: Row): boolean {
  if (r.status !== "completed" || !r.finalPrediction) return false;
  if (!shouldBePlayed(r)) return false;
  const actual = r.actualResult as ActualResult | null;
  if (actual?.found) return false;
  // bulunamadıysa en fazla 12 saatte bir tekrar dene
  if (r.verifiedAt && Date.now() - new Date(r.verifiedAt).getTime() < 12 * 3600 * 1000) return false;
  // 45 günden eski ve hâlâ bulunamayan kayıtları bırak
  return Date.now() - new Date(r.createdAt).getTime() < 45 * DAY || !r.verifiedAt;
}

export async function listAnalyses(): Promise<Row[]> {
  await ensureSchema();
  return db.select().from(matchAnalyses).orderBy(desc(matchAnalyses.createdAt));
}

/** ✅ Bekleyen maçların sonuçlarını doğrular (bir çağrıda en fazla `limit` maç). */
export async function verifyPending(limit = 6): Promise<{ checked: number; found: number; remaining: number; log: string[] }> {
  if (!hasDatabase) throw new Error("Veritabanı yapılandırılmamış (DATABASE_URL).");
  const rows = await listAnalyses();
  const pending = rows.filter(needsCheck);
  const batch = pending.slice(0, limit);
  const log: string[] = [];
  let found = 0;
  await runWithConcurrency(
    batch.map((r) => async () => {
      const name = `${r.homeTeam} - ${r.awayTeam}`;
      try {
        let pred = r.predictionData as StructuredPrediction | null;
        if (!pred || !pred.pick) {
          pred = await extractPrediction(r.homeTeam, r.awayTeam, r.finalPrediction!);
          const sd = r.surpriseData as { hasSurprise?: boolean; surpriseResult?: string; surpriseScore?: string } | null;
          if (sd?.hasSurprise && sd.surpriseResult) pred.surprise = { result: sd.surpriseResult, score: sd.surpriseScore ?? null };
        }
        const actual = await verifyMatchResult(r.homeTeam, r.awayTeam, r.league, r.matchDate, new Date(r.createdAt));
        const ev = evaluate(pred, actual, r.homeTeam, r.awayTeam);
        if (actual.found) found++;
        await db
          .update(matchAnalyses)
          .set({ predictionData: pred, actualResult: actual, evaluation: ev, verifiedAt: new Date() })
          .where(and(eq(matchAnalyses.id, r.id)));
        log.push(
          actual.found
            ? `✅ ${name}: ${actual.homeGoals}-${actual.awayGoals} | MS ${ev?.ms === null ? "—" : ev?.ms ? "TUTTU" : "TUTMADI"}`
            : `⏳ ${name}: sonuç henüz bulunamadı (${actual.status})`
        );
      } catch (e) {
        log.push(`⚠️ ${name}: ${e instanceof Error ? e.message : String(e)}`);
        await db.update(matchAnalyses).set({ verifiedAt: new Date() }).where(eq(matchAnalyses.id, r.id)).catch(() => {});
      }
    }),
    3
  );
  return { checked: batch.length, found, remaining: Math.max(0, pending.length - batch.length), log };
}

function dedupeKey(r: Row) {
  return `${r.homeTeam.toLowerCase().trim()}|${r.awayTeam.toLowerCase().trim()}|${r.matchDate || ""}`;
}

/** 📊 İsabet raporu */
export async function accuracyReport() {
  const rows = await listAnalyses();
  const seen = new Set<string>();
  const verified: Row[] = [];
  for (const r of rows) {
    const a = r.actualResult as ActualResult | null;
    if (!a?.found || !r.evaluation) continue;
    const k = dedupeKey(r);
    if (seen.has(k)) continue; // aynı maçın tekrar analizlerinde en güncelini say
    seen.add(k);
    verified.push(r);
  }
  const evals = verified.map((r) => r.evaluation as Evaluation);
  const completed = rows.filter((r) => r.status === "completed");
  return {
    totals: {
      analyses: rows.length,
      completed: completed.length,
      verified: verified.length,
      awaitingMatch: completed.filter((r) => !(r.actualResult as ActualResult | null)?.found && !shouldBePlayed(r)).length,
      pendingCheck: completed.filter(needsCheck).length,
      notFound: completed.filter((r) => {
        const a = r.actualResult as ActualResult | null;
        return a && !a.found && shouldBePlayed(r);
      }).length,
    },
    overall: overallRate(evals),
    markets: computeStats(evals),
    matches: verified.map((r) => ({
      id: r.id,
      homeTeam: r.homeTeam,
      awayTeam: r.awayTeam,
      league: r.league,
      matchDate: r.matchDate,
      createdAt: r.createdAt,
      appVersion: r.appVersion,
      prediction: r.predictionData as StructuredPrediction,
      actual: r.actualResult as ActualResult,
      evaluation: r.evaluation as Evaluation,
    })),
  };
}

/** 🗂️ Yeni analizlere verilecek geçmiş sicil notu */
export async function loadTrackRecord(): Promise<string | null> {
  if (!hasDatabase) return null;
  const rep = await accuracyReport();
  return buildTrackRecordNote(
    rep.matches.map((m) => ({ prediction: m.prediction, actual: m.actual, evaluation: m.evaluation }))
  );
}
