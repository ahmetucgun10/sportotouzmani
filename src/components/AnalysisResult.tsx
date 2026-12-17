"use client";

import { useState } from "react";
import { AnalysisData } from "@/app/page";
import UpsetCard from "@/components/UpsetCard";

interface AnalysisResultProps {
  result: AnalysisData;
  homeTeam: string;
  awayTeam: string;
  league?: string;
  analysisId: number | null;
}

function TeamSection({
  teamName,
  analysis,
  isHome,
}: {
  teamName: string;
  analysis: AnalysisData["homeTeamAnalysis"];
  isHome: boolean;
}) {
  type TabId = "xg" | "form" | "injuries" | "tactics" | "star" | "transfers" | "news" | "social" | "comments";

  const allTabs = [
    { id: "xg" as const, label: "📈 xG & Metrik" },
    { id: "form" as const, label: "📊 Form & İstatistik" },
    { id: "injuries" as const, label: "🏥 Kadro & Sakatlık" },
    { id: "tactics" as const, label: "👔 Taktik" },
    { id: "star" as const, label: "⭐ Yıldız" },
    { id: "transfers" as const, label: "🔁 Derinlik" },
    { id: "news" as const, label: "📰 Haber" },
    { id: "social" as const, label: "📱 Psikoloji" },
    { id: "comments" as const, label: "💬 Uzman" },
  ];

  const content = {
    xg: analysis.xgStats,
    form: analysis.recentForm,
    injuries: analysis.suspensions
      ? `${analysis.injuries}\n\nCEZALI OYUNCULAR:\n${analysis.suspensions}`
      : analysis.injuries,
    tactics: analysis.tactics,
    star: analysis.starPlayers,
    transfers: analysis.transfers,
    news: analysis.news,
    social: analysis.socialBuzz,
    comments: analysis.comments,
  };
  // v4 kayıtlarında birleştirilmiş ajanlar var — boş sekmeleri gizle (eski kayıtlar tüm sekmeleri gösterir)
  const tabs = allTabs.filter((t) => content[t.id]);
  const [activeTab, setActiveTab] = useState<TabId>(tabs[0]?.id ?? "form");

  return (
    <div
      className={`bg-white/5 border rounded-2xl overflow-hidden ${
        isHome ? "border-indigo-500/30" : "border-purple-500/30"
      }`}
    >
      {/* Team Header */}
      <div
        className={`px-5 py-4 ${
          isHome
            ? "bg-gradient-to-r from-indigo-600/30 to-indigo-900/10"
            : "bg-gradient-to-r from-purple-600/30 to-purple-900/10"
        }`}
      >
        <div className="flex items-center gap-2">
          <span className="text-xl">{isHome ? "🏠" : "✈️"}</span>
          <div>
            <h3 className="text-white font-bold text-lg">{teamName}</h3>
            <p className="text-slate-400 text-xs">{isHome ? "Ev Sahibi" : "Deplasman"}</p>
          </div>
          {analysis.overallRating && (
            <div className="ml-auto text-right">
              <div className="text-slate-400 text-xs">Uzman Puanı</div>
              <div className={`font-bold text-sm ${isHome ? "text-indigo-400" : "text-purple-400"}`}>
                {analysis.overallRating}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-white/10 overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex-shrink-0 px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? isHome
                  ? "text-indigo-400 border-b-2 border-indigo-400 bg-indigo-500/10"
                  : "text-purple-400 border-b-2 border-purple-400 bg-purple-500/10"
                : "text-slate-500 hover:text-slate-300"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="p-4">
        <div className="text-slate-300 text-sm leading-relaxed whitespace-pre-wrap max-h-72 overflow-y-auto">
          {content[activeTab] || "Veri bulunamadı."}
        </div>
      </div>
    </div>
  );
}

function VerificationCommitteeSection({
  context,
}: {
  context?: AnalysisData["matchContext"];
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Quantitative Poisson Model */}
        <div className="bg-fuchsia-950/20 border border-fuchsia-500/40 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 bg-gradient-to-r from-fuchsia-600/25 to-purple-900/20 border-b border-white/10">
            <h3 className="text-white font-bold flex items-center gap-2 text-base">
              <span className="text-xl">📐</span> Kantitatif & Poisson Gol Modeli
            </h3>
            <p className="text-fuchsia-300/80 text-xs mt-0.5">
              Beklenen Gol (λ), 1-X-2 Olasılık Dağılımı & Matematiksel Değer (Value)
            </p>
          </div>
          <div className="p-5">
            <div className="text-slate-200 text-sm leading-relaxed whitespace-pre-wrap max-h-96 overflow-y-auto">
              {context?.quantModel || "Kantitatif model verisi bulunamadı."}
            </div>
          </div>
        </div>

        {/* Devil's Advocate */}
        <div className="bg-rose-950/20 border border-rose-500/40 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 bg-gradient-to-r from-rose-600/25 to-red-900/20 border-b border-white/10">
            <h3 className="text-white font-bold flex items-center gap-2 text-base">
              <span className="text-xl">⚖️</span> Risk & Sürpriz Denetçisi
            </h3>
            <p className="text-rose-300/80 text-xs mt-0.5">
              Popüler Takım Yanlılığı Kırıcı, Çelişki Tespiti & Sürpriz Risk Analizi
            </p>
          </div>
          <div className="p-5">
            <div className="text-slate-200 text-sm leading-relaxed whitespace-pre-wrap max-h-96 overflow-y-auto">
              {context?.devilsAdvocate || "Risk denetimi raporu bulunamadı."}
            </div>
          </div>
        </div>
      </div>

      {/* High-impact Accuracy Split Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          {
            emoji: "📡",
            title: "Doğrulanmış Veri (Oran & İstatistik API)",
            text: context?.verifiedData,
          },
          {
            emoji: "🏟️",
            title: "İç / Dış Saha Split Analizi",
            text: context?.homeAwaySplit,
          },
          {
            emoji: "⏱️",
            title: "Fikstür Yorgunluğu & Rotasyon",
            text: context?.fixtureFatigue,
          },
          {
            emoji: "🧩",
            title: "Taktik Eşleşme, Muhtemel 11 & Duran Top",
            text: context?.lineupMatchup,
          },
        ]
          .filter((item) => item.text)
          .map((item) => (
            <div
              key={item.title}
              className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden"
            >
              <div className="px-4 py-3 bg-white/5 border-b border-white/10">
                <h4 className="text-white font-semibold text-sm flex items-center gap-2">
                  <span>{item.emoji}</span> {item.title}
                </h4>
              </div>
              <div className="p-4">
                <div className="text-slate-300 text-xs leading-relaxed whitespace-pre-wrap max-h-64 overflow-y-auto">
                  {item.text}
                </div>
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}

function MatchContextSection({
  context,
  h2h,
}: {
  context?: AnalysisData["matchContext"];
  h2h: string;
}) {
  const cards = [
    { emoji: "📉", title: "Piyasa, Oran Hareketleri & Maç Günü", text: context?.odds },
    { emoji: "⚔️", title: "Tarihsel Karşılaşmalar (H2H)", text: context?.headToHead || h2h },
    { emoji: "🔥", title: "Maç Bağlamı: Motivasyon, Yorgunluk & H2H", text: context?.motivation },
    { emoji: "🌦️", title: "Hava Durumu & Saha Zemini", text: context?.weather },
    { emoji: "🟨", title: "Hakem & Disiplin Eğilimi", text: context?.referee },
  ].filter((c) => c.text);

  return (
    <div className="space-y-4">
      {cards.map((card) => (
        <div
          key={card.title}
          className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden"
        >
          <div className="px-5 py-3 bg-white/5 border-b border-white/10">
            <h3 className="text-white font-bold flex items-center gap-2 text-sm">
              <span className="text-lg">{card.emoji}</span> {card.title}
            </h3>
          </div>
          <div className="p-5">
            <div className="text-slate-300 text-sm leading-relaxed whitespace-pre-wrap max-h-72 overflow-y-auto">
              {card.text}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function PredictionSection({
  prediction,
  homeTeam,
  awayTeam,
}: {
  prediction: string;
  homeTeam: string;
  awayTeam: string;
}) {
  return (
    <div className="bg-white/5 border border-yellow-500/40 rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="px-5 py-5 bg-gradient-to-r from-yellow-600/20 via-orange-600/15 to-red-600/10 border-b border-white/10">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-yellow-500 to-orange-500 flex items-center justify-center text-2xl shadow-lg">
              🎯
            </div>
            <div>
              <h3 className="text-white font-bold text-xl">
                Ensemble Tahmin Komutanı Kararı
              </h3>
              <p className="text-slate-300 text-sm">
                {homeTeam} vs {awayTeam} — Ajan Raporları + Dixon-Coles Poisson Modeli + Risk Denetimi
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            <span className="px-2.5 py-1 rounded-full bg-fuchsia-500/20 border border-fuchsia-500/40 text-fuchsia-300">
              📐 Poisson Kalibreli
            </span>
            <span className="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-300">
              ⚖️ Tuzak Denetimli
            </span>
            <span className="px-2.5 py-1 rounded-full bg-cyan-500/20 border border-cyan-500/40 text-cyan-300">
              📈 xG Destekli
            </span>
          </div>
        </div>
      </div>

      {/* Prediction Content */}
      <div className="p-5">
        <div className="space-y-3">
          {prediction
            .split(/\n(?=\*\*)/)
            .map((block) => block.trim())
            .filter(Boolean)
            .map((block, i) => {
              const headingMatch = block.match(/^\*\*(.+?)\*\*/);
              if (headingMatch) {
                const heading = headingMatch[1];
                const body = block.replace(/^\*\*(.+?)\*\*\s*/, "").trim();
                return (
                  <div key={i} className="rounded-xl bg-black/25 border border-white/10 p-4">
                    <div className="text-yellow-400 font-bold text-sm mb-1.5 uppercase tracking-wide">
                      {heading}
                    </div>
                    <div className="text-slate-200 text-sm leading-relaxed whitespace-pre-wrap">
                      {body || "—"}
                    </div>
                  </div>
                );
              }
              return (
                <div
                  key={i}
                  className="text-slate-200 text-sm leading-relaxed whitespace-pre-wrap"
                >
                  {block}
                </div>
              );
            })}
        </div>
      </div>

      {/* Disclaimer */}
      <div className="px-5 py-3 bg-black/20 border-t border-white/5">
        <p className="text-slate-500 text-xs text-center">
          ⚠️ İstatistiksel olasılık ve yapay zeka analizidir; kesin kazanç vaat etmez ve bahis tavsiyesi değildir.
        </p>
      </div>
    </div>
  );
}

/** v2: Piyasa Uzlaşı & Kalibrasyon kartı */
function CalibratedCard({ d }: { d: NonNullable<AnalysisData["calibratedDecision"]> }) {
  const row = (label: string, t: { home: number; draw: number; away: number } | null) =>
    t ? (
      <div className="flex justify-between text-xs text-slate-300">
        <span className="text-slate-500">{label}</span>
        <span>1 %{Math.round(t.home)} • X %{Math.round(t.draw)} • 2 %{Math.round(t.away)}</span>
      </div>
    ) : null;
  return (
    <div className={`rounded-2xl p-5 border ${d.agreesWithCommander ? "bg-teal-950/25 border-teal-500/40" : "bg-amber-950/25 border-amber-500/40"}`}>
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <div className="text-teal-300 text-xs font-semibold uppercase tracking-wide">⚖️ Kalibre Karar (Model + Piyasa + Lig Taban Oranı)</div>
          <div className="text-white font-bold text-xl">{d.pickLabel} <span className="text-teal-300 text-base">%{d.confidence}</span></div>
        </div>
        <span className={`text-xs px-3 py-1 rounded-full ${d.agreesWithCommander ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"}`}>
          {d.agreesWithCommander ? "Komutanla uyumlu" : "Komutandan farklı"}
        </span>
      </div>
      <div className="mt-3 space-y-1">
        {row("Tahmin Komutanı", d.commander)}
        {row("Piyasa (oranlardan)", d.market)}
        {row("Harman", d.blended)}
      </div>
      <p className="text-slate-400 text-xs mt-2">{d.note}</p>
    </div>
  );
}

/** Ek: Sürpriz Karar kartı — sürpriz varsa "Sürpriz sonucum", yoksa net sonuç. */
function SurpriseVerdictCard({ verdict }: { verdict: NonNullable<AnalysisData["surpriseVerdict"]> }) {
  if (!verdict.hasSurprise) {
    return (
      <div className="bg-emerald-950/30 border border-emerald-500/40 rounded-2xl p-5">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="w-11 h-11 rounded-xl bg-emerald-600/30 flex items-center justify-center text-2xl">✅</div>
          <div className="flex-1 min-w-0">
            <div className="text-emerald-300 text-xs font-semibold uppercase tracking-wide">
              Net Sonuç — Sürpriz Beklentisi Yok
            </div>
            <div className="text-white font-bold text-xl">
              {verdict.mainResult}
              {verdict.mainScore && verdict.mainScore !== "—" && (
                <span className="ml-2 text-emerald-300">({verdict.mainScore})</span>
              )}
            </div>
          </div>
        </div>
        <p className="text-slate-300 text-sm mt-3">{verdict.summary}</p>
      </div>
    );
  }
  return (
    <div className="bg-gradient-to-br from-orange-950/40 to-pink-950/30 border border-orange-500/50 rounded-2xl p-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl bg-black/25 border border-white/10 p-4">
          <div className="text-yellow-400 text-xs font-semibold uppercase tracking-wide">🏆 Ana Tahmin</div>
          <div className="text-white font-bold text-lg mt-1">
            {verdict.mainResult}
            {verdict.mainScore && verdict.mainScore !== "—" && (
              <span className="ml-2 text-yellow-300">({verdict.mainScore})</span>
            )}
          </div>
        </div>
        <div className="rounded-xl bg-orange-500/15 border border-orange-400/50 p-4">
          <div className="text-orange-300 text-xs font-semibold uppercase tracking-wide flex items-center gap-2">
            ⚡ Sürpriz Sonucum
            <span className="px-2 py-0.5 rounded-full bg-orange-500/30 text-orange-200 normal-case">
              Seviye: {verdict.surpriseLevel}
            </span>
          </div>
          <div className="text-white font-bold text-lg mt-1">
            {verdict.surpriseResult}
            {verdict.surpriseScore && <span className="ml-2 text-orange-300">({verdict.surpriseScore})</span>}
          </div>
          {verdict.surpriseProbability !== null && (
            <div className="mt-2">
              <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-orange-500 to-pink-500"
                  style={{ width: `${verdict.surpriseProbability}%` }}
                />
              </div>
              <div className="text-orange-200 text-xs mt-1">Sürpriz olasılığı: %{verdict.surpriseProbability}</div>
            </div>
          )}
        </div>
      </div>
      <p className="text-slate-200 text-sm mt-4">{verdict.summary}</p>
      {verdict.reasons.length > 0 && (
        <ul className="mt-2 space-y-1">
          {verdict.reasons.map((r, i) => (
            <li key={i} className="text-slate-300 text-sm">• {r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Ek: Son dakika & sürpriz ajan raporları */
function LatestAndSurpriseSection({
  context,
  homeTeam,
  awayTeam,
}: {
  context?: AnalysisData["matchContext"];
  homeTeam: string;
  awayTeam: string;
}) {
  const cards = [
    { emoji: "🛰️", title: `${homeTeam} — Son Gelişmeler`, text: context?.latestHome },
    { emoji: "🛰️", title: `${awayTeam} — Son Gelişmeler`, text: context?.latestAway },
    { emoji: "📡", title: "Maç Günü Nabzı", text: context?.matchDayPulse },
    { emoji: "⚡", title: "Sürpriz Avcısı Raporu", text: context?.surpriseHunter },
  ].filter((c) => c.text);
  if (cards.length === 0) {
    return <p className="text-slate-500 text-sm text-center py-6">Bu analizde güncel gelişme verisi yok.</p>;
  }
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {cards.map((card) => (
        <div key={card.title} className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden">
          <div className="px-5 py-3 bg-white/5 border-b border-white/10">
            <h3 className="text-white font-bold flex items-center gap-2 text-sm">
              <span className="text-lg">{card.emoji}</span> {card.title}
            </h3>
          </div>
          <div className="p-5">
            <div className="text-slate-300 text-sm leading-relaxed whitespace-pre-wrap max-h-80 overflow-y-auto">
              {card.text}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function AnalysisResult({
  result,
  homeTeam,
  awayTeam,
  league,
  analysisId,
}: AnalysisResultProps) {
  const [view, setView] = useState<
    "prediction" | "committee" | "teams" | "context" | "latest"
  >("prediction");

  return (
    <div className="space-y-6">
      {/* Success Banner */}
      <div className="bg-green-950/30 border border-green-500/30 rounded-2xl p-4 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-green-600/30 flex items-center justify-center text-xl">
          ✅
        </div>
        <div className="flex-1">
          <div className="text-white font-semibold">
            3 Katmanlı Ensemble Analizi Tamamlandı!
          </div>
          <div className="text-slate-400 text-sm">
            {homeTeam} vs {awayTeam} — {league || "Maç Analizi"}
            {analysisId && (
              <span className="text-slate-600 ml-2"># {analysisId}</span>
            )}
          </div>
        </div>
        <div className="text-green-400 text-2xl">🏆</div>
      </div>

      {/* View Tabs */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
        <button
          onClick={() => setView("prediction")}
          className={`py-3 px-3 rounded-xl font-semibold text-sm transition-all ${
            view === "prediction"
              ? "bg-gradient-to-r from-yellow-600 to-orange-600 text-white shadow-lg"
              : "bg-white/5 border border-white/10 text-slate-400 hover:text-white"
          }`}
        >
          🎯 Kalibre Tahmin
        </button>
        <button
          onClick={() => setView("committee")}
          className={`py-3 px-3 rounded-xl font-semibold text-sm transition-all ${
            view === "committee"
              ? "bg-gradient-to-r from-fuchsia-600 to-rose-600 text-white shadow-lg"
              : "bg-white/5 border border-white/10 text-slate-400 hover:text-white"
          }`}
        >
          📐 Doğruluk Komitesi
        </button>
        <button
          onClick={() => setView("teams")}
          className={`py-3 px-3 rounded-xl font-semibold text-sm transition-all ${
            view === "teams"
              ? "bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-lg"
              : "bg-white/5 border border-white/10 text-slate-400 hover:text-white"
          }`}
        >
          👥 Takım & xG Analizi
        </button>
        <button
          onClick={() => setView("context")}
          className={`py-3 px-3 rounded-xl font-semibold text-sm transition-all ${
            view === "context"
              ? "bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-lg"
              : "bg-white/5 border border-white/10 text-slate-400 hover:text-white"
          }`}
        >
          🌍 Piyasa & Saha
        </button>
        <button
          onClick={() => setView("latest")}
          className={`py-3 px-3 rounded-xl font-semibold text-sm transition-all ${
            view === "latest"
              ? "bg-gradient-to-r from-sky-600 to-orange-600 text-white shadow-lg"
              : "bg-white/5 border border-white/10 text-slate-400 hover:text-white"
          }`}
        >
          ⚡ Son Dakika & Sürpriz
        </button>
      </div>

      {/* Views */}
      {view === "prediction" && result.calibratedDecision && (
        <CalibratedCard d={result.calibratedDecision} />
      )}

      {view === "prediction" && result.upsetEngine && <UpsetCard e={result.upsetEngine} />}

      {view === "prediction" && result.surpriseVerdict && (
        <SurpriseVerdictCard verdict={result.surpriseVerdict} />
      )}

      {view === "prediction" && (
        <PredictionSection
          prediction={result.finalPrediction}
          homeTeam={homeTeam}
          awayTeam={awayTeam}
        />
      )}

      {view === "committee" && (
        <VerificationCommitteeSection context={result.matchContext} />
      )}

      {view === "teams" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <TeamSection
            teamName={homeTeam}
            analysis={result.homeTeamAnalysis}
            isHome={true}
          />
          <TeamSection
            teamName={awayTeam}
            analysis={result.awayTeamAnalysis}
            isHome={false}
          />
        </div>
      )}

      {view === "latest" && (
        <LatestAndSurpriseSection
          context={result.matchContext}
          homeTeam={homeTeam}
          awayTeam={awayTeam}
        />
      )}

      {view === "context" && (
        <MatchContextSection context={result.matchContext} h2h={result.headToHead} />
      )}
    </div>
  );
}
