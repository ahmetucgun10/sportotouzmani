"use client";

import { useCallback, useEffect, useState } from "react";

interface LevelRow { level: string; total: number; hits: number; observed: number | null; marketExpected: number | null; modelExpected: number | null }
interface WeightRow { key: string; label: string; prior: number; current: number; seen: number }
interface RecentRow {
  id: number; homeTeam: string; awayTeam: string; league: string | null; matchDate: string | null; source: string;
  favoriteTeam: string; level: string; marketUpset: number; upset: number; toto: string; score: string | null; happened: boolean | null;
}
interface Report {
  noDatabase?: boolean; error?: string;
  totals?: { predictions: number; verified: number; pending: number; upsetsHappened: number; alarms: number };
  brier?: { model: number | null; market: number | null };
  byLevel?: LevelRow[];
  toto?: { hits: number; total: number; rate: number | null };
  weightsVersion?: string; minTrain?: number;
  weights?: WeightRow[];
  recent?: RecentRow[];
}

const pct = (n: number) => `%${Math.round(n * 100)}`;

export default function UpsetPerformance({ refreshKey }: { refreshKey?: number }) {
  const [rep, setRep] = useState<Report | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/upsets", { cache: "no-store" }).then((x) => x.json()).catch(() => ({ error: "Rapor alınamadı" }));
    setRep(r);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load, refreshKey]);

  if (!rep) return null;
  if (rep.noDatabase) return null;
  if (rep.error) return <div className="text-rose-400 text-sm">🧨 Sürpriz raporu: {rep.error}</div>;
  const t = rep.totals!;
  const b = rep.brier!;
  const beats = b.model !== null && b.market !== null ? b.model < b.market : null;
  const learned = rep.weightsVersion && rep.weightsVersion !== "prior";

  return (
    <div className="bg-gradient-to-br from-orange-950/30 to-slate-900/40 border border-orange-500/30 rounded-2xl p-6 space-y-5">
      <div className="flex items-center gap-2">
        <span className="text-2xl">🧨</span>
        <h2 className="text-white font-bold text-xl">Sürpriz Motoru Performansı</h2>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          ["Kayıtlı tahmin", t.predictions],
          ["Doğrulanan", t.verified],
          ["Bekleyen", t.pending],
          ["Gerçekleşen sürpriz", t.upsetsHappened],
          ["Toto kolonu isabeti", rep.toto?.rate !== null && rep.toto?.rate !== undefined ? `%${rep.toto.rate} (${rep.toto.hits}/${rep.toto.total})` : "—"],
        ].map(([k, v]) => (
          <div key={String(k)} className="bg-white/5 rounded-xl p-3">
            <div className="text-xs text-slate-400">{k}</div>
            <div className="text-white font-bold text-lg">{v}</div>
          </div>
        ))}
      </div>

      <div className="bg-white/5 rounded-xl p-4 text-sm">
        <div className="text-slate-300 font-semibold mb-1">Motor piyasayı yeniyor mu? (Brier skoru — düşük daha iyi)</div>
        {t.verified < 10 ? (
          <div className="text-slate-400">
            Anlamlı karşılaştırma için en az 10 doğrulanmış maç gerekiyor (şu an {t.verified}). Keşif ve analizler kaydedildikçe bu bölüm dolacak.
          </div>
        ) : (
          <div className="text-slate-300">
            Motor <span className="text-white font-semibold">{b.model}</span> • Piyasa{" "}
            <span className="text-white font-semibold">{b.market}</span> —{" "}
            {beats ? (
              <span className="text-emerald-300">Motor, piyasa oranlarından daha iyi kalibre ✓</span>
            ) : (
              <span className="text-rose-300">Motor henüz piyasayı geçemiyor; ağırlıklar sonuçlarla düzeltiliyor</span>
            )}
          </div>
        )}
      </div>

      <div>
        <div className="text-slate-300 font-semibold text-sm mb-2">Alarm seviyesine göre: gerçekleşen sürpriz oranı</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-slate-400 text-xs text-left">
                <th className="py-1 pr-3">Alarm</th>
                <th className="py-1 pr-3">Maç</th>
                <th className="py-1 pr-3">Gerçekleşen</th>
                <th className="py-1 pr-3">Piyasanın beklediği</th>
                <th className="py-1">Motorun beklediği</th>
              </tr>
            </thead>
            <tbody>
              {rep.byLevel!.map((l) => (
                <tr key={l.level} className="border-t border-white/5 text-slate-300">
                  <td className="py-1.5 pr-3 font-semibold text-white">{l.level}</td>
                  <td className="py-1.5 pr-3">{l.total}</td>
                  <td className="py-1.5 pr-3">{l.observed !== null ? `%${l.observed} (${l.hits})` : "—"}</td>
                  <td className="py-1.5 pr-3">{l.marketExpected !== null ? `%${l.marketExpected}` : "—"}</td>
                  <td className="py-1.5">{l.modelExpected !== null ? `%${l.modelExpected}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="text-xs text-slate-500 mt-1">
          Sistem işini yapıyorsa ORTA/YÜKSEK alarmlarda gerçekleşen oran, piyasanın beklediğinden yüksek olmalı.
        </div>
      </div>

      <details className="bg-white/5 rounded-xl p-4">
        <summary className="text-sm text-slate-300 cursor-pointer">
          Sinyal ağırlıkları — {learned ? `${rep.weightsVersion} (sonuçlardan öğrenildi)` : `başlangıç değerleri (öğrenme ${rep.minTrain} doğrulanmış maçtan sonra başlar)`}
        </summary>
        <table className="w-full text-xs mt-3">
          <thead>
            <tr className="text-slate-400 text-left">
              <th className="py-1 pr-2">Sinyal</th>
              <th className="py-1 pr-2">Başlangıç</th>
              <th className="py-1 pr-2">Güncel</th>
              <th className="py-1">Görüldü</th>
            </tr>
          </thead>
          <tbody>
            {rep.weights!.map((w) => (
              <tr key={w.key} className="border-t border-white/5 text-slate-300">
                <td className="py-1 pr-2">{w.label}</td>
                <td className="py-1 pr-2">{w.prior > 0 ? "+" : ""}{w.prior}</td>
                <td className={`py-1 pr-2 ${w.current > w.prior + 0.02 ? "text-orange-300" : w.current < w.prior - 0.02 ? "text-sky-300" : ""}`}>
                  {w.current > 0 ? "+" : ""}{w.current}
                </td>
                <td className="py-1">{w.seen}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      {rep.recent && rep.recent.length > 0 && (
        <details className="bg-white/5 rounded-xl p-4">
          <summary className="text-sm text-slate-300 cursor-pointer">Son sürpriz tahminleri ({rep.recent.length})</summary>
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-400 text-left">
                  <th className="py-1 pr-2">Maç</th>
                  <th className="py-1 pr-2">Favori</th>
                  <th className="py-1 pr-2">Piyasa → Motor</th>
                  <th className="py-1 pr-2">Alarm</th>
                  <th className="py-1 pr-2">Toto</th>
                  <th className="py-1">Sonuç</th>
                </tr>
              </thead>
              <tbody>
                {rep.recent.map((r) => (
                  <tr key={r.id} className="border-t border-white/5 text-slate-300">
                    <td className="py-1 pr-2">
                      {r.homeTeam} - {r.awayTeam}
                      <div className="text-slate-500">{r.league}{r.matchDate ? ` • ${r.matchDate}` : ""}</div>
                    </td>
                    <td className="py-1 pr-2">{r.favoriteTeam}</td>
                    <td className="py-1 pr-2">{pct(r.marketUpset)} → {pct(r.upset)}</td>
                    <td className="py-1 pr-2">{r.level}</td>
                    <td className="py-1 pr-2 font-mono">{r.toto}</td>
                    <td className="py-1">
                      {r.score ? (
                        <span className={r.happened ? "text-orange-300" : "text-slate-300"}>
                          {r.score} {r.happened ? "⚡ sürpriz" : "favori"}
                        </span>
                      ) : (
                        <span className="text-slate-500">bekliyor</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
