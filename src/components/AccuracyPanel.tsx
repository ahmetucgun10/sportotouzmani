"use client";

import { useCallback, useEffect, useState } from "react";
import UpsetPerformance from "@/components/UpsetPerformance";

interface MarketStat { key: string; label: string; hits: number; total: number; rate: number | null }
interface MatchRow {
  id: number; homeTeam: string; awayTeam: string; league: string | null; matchDate: string | null;
  createdAt: string; appVersion: string | null;
  prediction: { pick: string | null; calibratedPick?: string | null; score: string | null; safePick: string | null };
  actual: { homeGoals: number; awayGoals: number };
  evaluation: Record<string, boolean | null>;
}
interface Report {
  version?: string; noDatabase?: boolean; error?: string;
  totals?: { analyses: number; completed: number; verified: number; awaitingMatch: number; pendingCheck: number; notFound: number };
  overall?: { hits: number; total: number; rate: number | null };
  markets?: MarketStat[];
  matches?: MatchRow[];
}

const pickText = (p: string | null | undefined, h: string, a: string) =>
  p === "1" ? `${h} kazanır` : p === "2" ? `${a} kazanır` : p === "X" ? "Beraberlik" : "—";

function Badge({ v }: { v: boolean | null | undefined }) {
  if (v === null || v === undefined) return <span className="text-slate-600">—</span>;
  return v ? <span className="text-emerald-400 font-semibold">✓</span> : <span className="text-rose-400 font-semibold">✗</span>;
}

export default function AccuracyPanel() {
  const [rep, setRep] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    const r = await fetch("/api/accuracy", { cache: "no-store" }).then((x) => x.json()).catch(() => ({ error: "Rapor alınamadı" }));
    setRep(r);
    setTick((n) => n + 1);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const verify = async () => {
    setBusy(true);
    setLog([]);
    try {
      for (let i = 0; i < 15; i++) {
        const r = await fetch("/api/accuracy/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limit: 6 }) }).then((x) => x.json());
        if (r.error) { setLog((l) => [...l, `⚠️ ${r.error}`]); break; }
        setLog((l) => [...l, ...(r.log || [])]);
        await load();
        if (!r.remaining || r.checked === 0) break;
      }
    } finally {
      setBusy(false);
    }
  };

  if (!rep) return <div className="text-slate-400 text-center py-10">Yükleniyor...</div>;
  if (rep.noDatabase) return <div className="text-slate-400 text-center py-10">İsabet takibi için veritabanı (DATABASE_URL) gerekli.</div>;
  if (rep.error) return <div className="text-rose-400 text-center py-10">{rep.error}</div>;

  const t = rep.totals!;
  const main = rep.markets?.filter((m) => m.total > 0) || [];

  return (
    <div className="space-y-6">
      <div className="bg-white/5 border border-emerald-500/30 rounded-2xl p-6">
        <div className="flex items-start justify-between flex-wrap gap-4">
          <div>
            <h2 className="text-white font-bold text-xl">📈 İsabet Oranı</h2>
            <p className="text-slate-400 text-sm mt-1">
              ✅ Sonuç Doğrulama Ajanı oynanmış maçların gerçek skorlarını bulur ve tahminleri puanlar. Aynı maçın tekrarlanan analizlerinden yalnızca en sonuncusu sayılır.
            </p>
          </div>
          <button onClick={verify} disabled={busy} className="px-5 py-2.5 rounded-xl font-semibold text-white bg-gradient-to-r from-emerald-600 to-teal-600 disabled:opacity-50">
            {busy ? "⟳ Sonuçlar doğrulanıyor..." : `✅ Sonuçları Doğrula${t.pendingCheck ? ` (${t.pendingCheck} bekliyor)` : ""}`}
          </button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-5">
          <div className="col-span-2 md:col-span-1 rounded-xl bg-emerald-500/10 border border-emerald-500/40 p-4 text-center">
            <div className="text-emerald-300 text-xs uppercase tracking-wide">Genel Tutturma</div>
            <div className="text-white text-3xl font-bold">{rep.overall?.rate !== null && rep.overall?.rate !== undefined ? `%${rep.overall.rate}` : "—"}</div>
            <div className="text-slate-400 text-xs">{rep.overall?.hits}/{rep.overall?.total} tahmin</div>
          </div>
          {[
            ["Toplam analiz", t.analyses],
            ["Doğrulanan maç", t.verified],
            ["Maçı henüz oynanmadı", t.awaitingMatch],
            ["Sonuç bulunamadı", t.notFound],
          ].map(([k, v]) => (
            <div key={k as string} className="rounded-xl bg-black/20 border border-white/10 p-4 text-center">
              <div className="text-slate-400 text-xs">{k}</div>
              <div className="text-white text-2xl font-bold">{v}</div>
            </div>
          ))}
        </div>
        <p className="text-slate-500 text-xs mt-3">Genel tutturma = Maç Sonucu + Güvenli Tercih + 2.5 Alt/Üst + KG tahminlerinin toplam isabeti. Kesin skor ve sürpriz ayrı gösterilir.</p>
      </div>

      {main.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {main.map((m) => (
            <div key={m.key} className="rounded-xl bg-white/5 border border-white/10 p-4">
              <div className="text-slate-300 text-sm">{m.label}</div>
              <div className="flex items-end gap-2 mt-1">
                <div className="text-white text-2xl font-bold">%{m.rate}</div>
                <div className="text-slate-500 text-xs mb-1">{m.hits}/{m.total}</div>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 mt-2 overflow-hidden">
                <div className="h-full bg-gradient-to-r from-emerald-500 to-teal-400" style={{ width: `${m.rate ?? 0}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}

      {log.length > 0 && (
        <div className="rounded-xl bg-black/30 border border-white/10 p-4 text-xs text-slate-300 space-y-1 max-h-48 overflow-y-auto">
          {log.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      )}

      {(rep.matches?.length ?? 0) > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-sm">
            <thead className="bg-white/5 text-slate-400 text-xs">
              <tr>
                <th className="text-left p-3">Maç</th><th className="p-3">Skor</th><th className="text-left p-3">Ana Tahmin</th>
                <th className="p-3">MS</th><th className="p-3">Kalibre</th><th className="p-3">Güvenli</th><th className="p-3">2.5</th><th className="p-3">KG</th><th className="p-3">Skor</th>
              </tr>
            </thead>
            <tbody>
              {rep.matches!.map((m) => (
                <tr key={m.id} className="border-t border-white/5">
                  <td className="p-3 text-white">{m.homeTeam} – {m.awayTeam}<div className="text-slate-500 text-xs">{m.league || ""} {m.matchDate || new Date(m.createdAt).toLocaleDateString("tr-TR")} {m.appVersion ? `• v${m.appVersion}` : "• v1"}</div></td>
                  <td className="p-3 text-center text-white font-semibold">{m.actual.homeGoals}-{m.actual.awayGoals}</td>
                  <td className="p-3 text-slate-300">{pickText(m.prediction.pick, m.homeTeam, m.awayTeam)}{m.prediction.score ? ` (${m.prediction.score})` : ""}</td>
                  <td className="p-3 text-center"><Badge v={m.evaluation.ms} /></td>
                  <td className="p-3 text-center"><Badge v={m.evaluation.calibratedMs} /></td>
                  <td className="p-3 text-center" title={m.prediction.safePick || ""}><Badge v={m.evaluation.safePick} /></td>
                  <td className="p-3 text-center"><Badge v={m.evaluation.over25} /></td>
                  <td className="p-3 text-center"><Badge v={m.evaluation.btts} /></td>
                  <td className="p-3 text-center"><Badge v={m.evaluation.exactScore} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <UpsetPerformance refreshKey={tick} />
    </div>
  );
}
