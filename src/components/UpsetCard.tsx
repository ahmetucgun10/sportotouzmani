"use client";

import type { UpsetEngineResult } from "@/lib/upsetEngine";

const pct = (n: number) => `%${Math.round(n * 100)}`;

const LEVEL_STYLE: Record<string, string> = {
  YÜKSEK: "bg-pink-500/20 text-pink-300 border-pink-500/40",
  ORTA: "bg-orange-500/20 text-orange-300 border-orange-500/40",
  DÜŞÜK: "bg-yellow-500/15 text-yellow-300 border-yellow-500/30",
  YOK: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
};

function Bar({ label, market, model }: { label: string; market: number; model: number }) {
  const diff = model - market;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-slate-300">{label}</span>
        <span className="text-slate-400">
          piyasa {pct(market)} → <span className="text-white font-semibold">{pct(model)}</span>
          {Math.abs(diff) >= 0.01 && (
            <span className={diff > 0 ? "text-orange-300" : "text-emerald-300"}>
              {" "}
              ({diff > 0 ? "+" : ""}
              {Math.round(diff * 100)})
            </span>
          )}
        </span>
      </div>
      <div className="relative h-2 rounded-full bg-white/10 overflow-hidden">
        <div className="absolute inset-y-0 left-0 bg-slate-500/50" style={{ width: `${market * 100}%` }} />
        <div className="absolute inset-y-0 left-0 bg-gradient-to-r from-orange-500 to-pink-500 opacity-80" style={{ width: `${model * 100}%`, height: "50%", top: "25%" }} />
      </div>
    </div>
  );
}

export default function UpsetCard({ e, compact }: { e: UpsetEngineResult; compact?: boolean }) {
  const home = e.homeTeam, away = e.awayTeam;
  const outName = (o: string) => (o === "1" ? home : o === "2" ? away : "Beraberlik");
  return (
    <div className="rounded-2xl border border-orange-500/30 bg-gradient-to-br from-orange-950/30 to-slate-900/40 p-5 space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xl">🧨</span>
            <h3 className="text-white font-bold">Sürpriz Motoru</h3>
            <span className={`text-xs px-2 py-0.5 rounded-full border ${LEVEL_STYLE[e.level]}`}>
              {e.level === "YOK" ? "Alarm yok" : `Alarm: ${e.level}`}
            </span>
          </div>
          <p className="text-slate-300 text-sm mt-1">{e.headline}</p>
        </div>
        <div className="text-right">
          <div className="text-xs text-slate-400">Toto kolonu</div>
          <div className="text-2xl font-black text-white tracking-wider">{e.toto.column}</div>
          <div className="text-[11px] text-slate-400">
            {e.toto.kind} • kapsama {pct(e.toto.coverage)}
          </div>
        </div>
      </div>

      <div className={compact ? "space-y-4" : "grid grid-cols-1 md:grid-cols-2 gap-4"}>
        <div className="space-y-2">
          <div className="text-xs text-slate-400 uppercase tracking-wide">
            {e.favoriteTeam} kazanamaz (sürpriz)
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-black text-orange-300">{pct(e.upset)}</span>
            <span className="text-sm text-slate-400">
              piyasa {pct(e.marketUpset)}{" "}
              <span className={e.lift > 0 ? "text-orange-300" : "text-emerald-300"}>
                ({e.lift > 0 ? "+" : ""}
                {Math.round(e.lift * 100)} puan)
              </span>
            </span>
          </div>
          <div className="text-xs text-slate-400">
            Büyük sürpriz ({e.underdogTeam} kazanır): <span className="text-white">{pct(e.dogWin)}</span>
          </div>
          <div className="text-[11px] text-slate-500">
            Piyasa kaynağı:{" "}
            {e.marketSource === "odds"
              ? `bahis oranları (${e.odds?.home} / ${e.odds?.draw} / ${e.odds?.away}, marj temizlendi)`
              : e.marketSource === "estimate"
              ? "oran bulunamadı — kaynaklardaki tahminler (daha az güvenilir)"
              : "oran bulunamadı — lig ortalaması (güvenilirlik düşük)"}
            {" • "}ağırlık: {e.weightsVersion}
          </div>
        </div>
        <div className="space-y-2">
          <Bar label={`1 — ${home}`} market={e.market.home} model={e.model.home} />
          <Bar label="X — Beraberlik" market={e.market.draw} model={e.model.draw} />
          <Bar label={`2 — ${away}`} market={e.market.away} model={e.model.away} />
        </div>
      </div>

      {!compact && e.contributions.length > 0 && (
        <div>
          <div className="text-xs text-slate-400 uppercase tracking-wide mb-2">Kanıtlı sinyaller</div>
          <ul className="space-y-1.5">
            {e.contributions.map((c) => (
              <li key={c.key} className="text-sm flex gap-2">
                <span className={`shrink-0 font-mono text-xs mt-0.5 ${c.effect > 0 ? "text-orange-300" : "text-emerald-300"}`}>
                  {c.effect > 0 ? "▲" : "▼"} {c.s === 2 ? "güçlü" : "orta"}
                </span>
                <span>
                  <span className="text-white">{c.label}</span>
                  {c.why && <span className="text-slate-400"> — {c.why}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!compact && e.contributions.length === 0 && (
        <div className="text-sm text-slate-400">Kaynaklarda sürpriz lehine ya da aleyhine somut kanıt bulunamadı; piyasa olasılığı aynen kullanıldı.</div>
      )}

      {e.value.length > 0 && (
        <div className="text-xs text-slate-400">
          💡 Motor olasılığı orandan yüksek:{" "}
          {e.value.map((v) => `${outName(v.outcome)} @${v.odds} (beklenen değer +%${Math.round(v.ev * 100)})`).join(", ")}
          {" — yalnızca bilgi amaçlı."}
        </div>
      )}
      <div className="text-[11px] text-slate-500">{e.toto.note}</div>
    </div>
  );
}
