/**
 * SportAgent AI — v4 "Veri Motoru" ajan hattı
 *
 *  0) 📡 Veri Merkezi (kod): The Odds API oranları + API-Football istatistikleri (anahtar varsa)
 *  1) Araştırma ajanları (web + LLM, 9 görev):
 *       🏥 Kadro & Sakatlık (x2) · 📊 Form & İstatistik (x2) · 📰 Haber & Nabız (x2)
 *       🧩 Taktik Eşleşme · 🧭 Maç Bağlamı · 📉 Piyasa & Maç Günü
 *  2) 🧨 Sürpriz Motoru (sayısal) ∥ ⚖️ Risk & Sürpriz Denetçisi
 *  3) 📐 Kantitatif Model (kod, Dixon-Coles Poisson)
 *  4) 🎯 Tahmin Komutanı (güçlü model)
 *  5) ✅ Karar & Kalibrasyon (kalibre karar + sürpriz kararı, kodla)
 */
import { runUpsetEngine, upsetEngineNote, type UpsetEngineResult } from "./upsetEngine";
import type { Triple, Weights } from "./upsetMath";
import { searchWeb, sortByRecency, todayLabel, type SearchResult } from "./tavily";
import { analyzeWithAI, analyzeJSON } from "./openai";
import type { StructuredPrediction } from "./accuracy";
import { getOpenAIApiKey, getTavilyApiKey, getCommanderModel, getOddsApiKey, getApiFootballKey } from "./env";
import { fetchMarketOdds, marketOddsText, type MarketOdds } from "./oddsApi";
import { fetchStructuredMatchData, structuredDataText, type StructuredMatchData, type TeamSplit } from "./footballApi";
import { runQuantModel, quantModelText, scoreMatrix, type QuantResult } from "./poisson";


/**
 * Full production mode requires both API keys. If either is missing we throw a
 * clear, actionable configuration error instead of falling back to sample data.
 */
export function assertConfigured(): void {
  const missing: string[] = [];
  if (!getOpenAIApiKey()) missing.push("OPENAI_API_KEY");
  if (!getTavilyApiKey()) missing.push("TAVILY_API_KEY");
  if (missing.length > 0) {
    throw new Error(
      `Kurulum eksik: ${missing.join(
        " ve "
      )} tanımlanmalı. Lütfen .env dosyanıza (veya Vercel ortam değişkenlerine) ekleyin.`
    );
  }
}

export interface AgentLog {
  agentName: string;
  agentEmoji: string;
  step: string;
  content: string;
  sources: SearchResult[];
  status: "running" | "done" | "error";
  timestamp: string;
}

export interface TeamAnalysis {
  teamName: string;
  injuries: string;
  suspensions: string;
  recentForm: string;
  xgStats: string;
  news: string;
  comments: string;
  tactics: string;
  starPlayers: string;
  transfers: string;
  socialBuzz: string;
  overallRating: string;
}

export interface MatchContext {
  homeAwaySplit: string;
  fixtureFatigue: string;
  lineupMatchup: string;
  odds: string;
  weather: string;
  motivation: string;
  referee: string;
  headToHead: string;
  quantModel: string;
  devilsAdvocate: string;
  // --- Ek alanlar (eski kayıtlarda olmayabilir) ---
  latestHome?: string;
  latestAway?: string;
  matchDayPulse?: string;
  surpriseHunter?: string;
  leagueContext?: string;
  trackRecord?: string;
  /** v4: API'lerden gelen doğrulanmış veri (oranlar + istatistik) */
  verifiedData?: string;
}

/** Piyasa Uzlaşı & Kalibrasyon çıktısı (yüzde, 0–100) */
export interface CalibratedDecision {
  commander: { home: number; draw: number; away: number } | null;
  market: { home: number; draw: number; away: number } | null;
  blended: { home: number; draw: number; away: number };
  pick: "1" | "X" | "2";
  pickLabel: string;
  confidence: number;
  agreesWithCommander: boolean;
  note: string;
}

/** Sürpriz kararının yapılandırılmış çıktısı. */
export interface SurpriseVerdict {
  hasSurprise: boolean;
  surpriseLevel: "YOK" | "DÜŞÜK" | "ORTA" | "YÜKSEK";
  mainResult: string;
  mainScore: string;
  surpriseResult: string | null;
  surpriseScore: string | null;
  surpriseProbability: number | null;
  reasons: string[];
  summary: string;
}

export interface MatchAnalysisResult {
  homeTeamAnalysis: TeamAnalysis;
  awayTeamAnalysis: TeamAnalysis;
  matchContext: MatchContext;
  headToHead: string;
  finalPrediction: string;
  surpriseVerdict?: SurpriseVerdict | null;
  calibratedDecision?: CalibratedDecision | null;
  structuredPrediction?: StructuredPrediction | null;
  upsetEngine?: UpsetEngineResult | null;
  quant?: QuantResult | null;
  logs: AgentLog[];
}

export type LogCallback = (log: AgentLog) => void;

/** Async görevleri eşzamanlılık sınırıyla çalıştırır (OpenAI/Tavily hız limitleri için). */
export async function runWithConcurrency<T>(tasks: Array<() => Promise<T>>, limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const index = cursor++;
      results[index] = await tasks[index]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
  return results;
}

type SearchFn = () => Promise<{ results: SearchResult[]; answer?: string }>;

const now = () => new Date().toISOString();

export async function runAgent(opts: {
  agentName: string;
  agentEmoji: string;
  runningStep: string;
  doneStep: string;
  search: SearchFn;
  systemPrompt: string;
  buildUserPrompt: (results: SearchResult[], answer?: string) => string;
  onLog: LogCallback;
  maxTokens?: number;
}): Promise<{ content: string; sources: SearchResult[]; ok: boolean }> {
  const { agentName, agentEmoji, runningStep, doneStep, search, systemPrompt, buildUserPrompt, onLog } = opts;
  onLog({ agentName, agentEmoji, step: runningStep, content: "", sources: [], status: "running", timestamp: now() });
  try {
    const { results, answer } = await search();
    const content = await analyzeWithAI(systemPrompt, buildUserPrompt(results, answer), {
      maxTokens: opts.maxTokens ?? 1300,
      temperature: 0.25,
    });
    onLog({ agentName, agentEmoji, step: doneStep, content, sources: results, status: "done", timestamp: now() });
    return { content, sources: results, ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    onLog({
      agentName,
      agentEmoji,
      step: `${agentName} - Hata: ${message}`,
      content: `Bu ajan güncel veriyi alırken bir sorunla karşılaştı: ${message}`,
      sources: [],
      status: "error",
      timestamp: now(),
    });
    return { content: `Veri alınamadı: ${message}`, sources: [], ok: false };
  }
}

export function sourcesToText(results: SearchResult[], answer?: string): string {
  const body = results
    .map((r, i) => `[${i + 1}] ${r.title}${r.publishedDate ? ` (${r.publishedDate})` : ""}\n${r.content}`)
    .join("\n\n");
  return `${answer ? `📌 Web Özeti: ${answer}\n\n` : ""}${body}`;
}

export function condense(text: string, maxChars = 550): string {
  if (!text) return "Veri bulunamadı.";
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return clean.slice(0, maxChars).trim() + "…";
}

/** İki aramayı birleştirir (aynı URL tekrarlanmaz). */
async function mergeSearches(a: SearchFn, b: SearchFn) {
  const [r1, r2] = await Promise.all([a(), b().catch(() => ({ results: [] as SearchResult[], answer: undefined }))]);
  const seen = new Set<string>();
  const results = [...r1.results, ...r2.results].filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
  return { results, answer: [r1.answer, r2.answer].filter(Boolean).join(" | ") || undefined };
}

export const BASE_PERSONA =
  "Sen veri odaklı elit bir futbol analistisin. SADECE verilen kaynaklara (doğrulanmış API verisi ve güncel web sonuçları) dayan, uydurma yapma. Doğrulanmış API verisi web metniyle çelişirse API verisini esas al. Popüler takım yanlılığına düşme; somut rakamlara ve eksiklerin ilk 11'deki gerçek ağırlığına odaklan. Her zaman Türkçe, net ve maddeler halinde yanıt ver.";

const currentYear = new Date().getFullYear();
const SEASON = `${currentYear - 1}-${currentYear} ${currentYear}`;

function teamApiBlock(t: TeamSplit | undefined): string {
  if (!t) return "";
  const avg = (g: number, n: number) => (n > 0 ? (g / n).toFixed(2) : "—");
  return `\n═══ DOĞRULANMIŞ API VERİSİ (${t.name}) ═══
Sıra: ${t.rank ?? "—"} | Puan: ${t.points ?? "—"} | Form: ${t.form ?? "—"}
İç saha: ${t.homePlayed} maç, ${avg(t.homeFor, t.homePlayed)} attı / ${avg(t.homeAgainst, t.homePlayed)} yedi
Dış saha: ${t.awayPlayed} maç, ${avg(t.awayFor, t.awayPlayed)} attı / ${avg(t.awayAgainst, t.awayPlayed)} yedi
Son maçlar: ${t.lastResults.join(" | ") || "—"}
Resmi eksik listesi: ${t.injuries.length ? t.injuries.map((i) => `${i.name} (${i.type}: ${i.reason})`).join(", ") : "bildirilmemiş"}\n`;
}

// =====================================================
// 0. 📡 VERİ MERKEZİ (kod — LLM yok)
// =====================================================

async function runDataHub(
  homeTeam: string,
  awayTeam: string,
  league: string | undefined,
  matchDate: string | undefined,
  onLog: LogCallback
): Promise<{ odds: MarketOdds | null; stats: StructuredMatchData | null; text: string }> {
  const agentName = "Veri Merkezi Ajanı";
  const agentEmoji = "📡";
  const hasOdds = !!getOddsApiKey();
  const hasStats = !!getApiFootballKey();
  if (!hasOdds && !hasStats) {
    onLog({
      agentName,
      agentEmoji,
      step: "Oran/istatistik API anahtarı yok — sistem yalnızca web araştırmasıyla çalışacak",
      content:
        "ODDS_API_KEY (The Odds API) ve API_FOOTBALL_KEY (API-Football) tanımlanırsa gerçek oranlar ve iç/dış saha istatistikleri kullanılır; isabet belirgin şekilde artar.",
      sources: [],
      status: "done",
      timestamp: now(),
    });
    return { odds: null, stats: null, text: "" };
  }
  onLog({ agentName, agentEmoji, step: "Gerçek bahis oranları ve lig istatistikleri API'lerden çekiliyor...", content: "", sources: [], status: "running", timestamp: now() });
  const errors: string[] = [];
  const [odds, stats] = await Promise.all([
    hasOdds
      ? fetchMarketOdds(homeTeam, awayTeam, league, matchDate).catch((e) => (errors.push(`Oranlar: ${e instanceof Error ? e.message : e}`), null))
      : Promise.resolve(null),
    hasStats
      ? fetchStructuredMatchData(homeTeam, awayTeam, matchDate).catch((e) => (errors.push(`İstatistik: ${e instanceof Error ? e.message : e}`), null))
      : Promise.resolve(null),
  ]);
  if (hasOdds && !odds && !errors.some((e) => e.startsWith("Oranlar"))) errors.push("Oranlar: bu maç The Odds API'de bulunamadı");
  const text = [odds ? marketOddsText(odds) : "", stats ? structuredDataText(stats) : ""].filter(Boolean).join("\n\n");
  onLog({
    agentName,
    agentEmoji,
    step: `Doğrulanmış veri: ${odds ? "✅ oranlar" : "— oran yok"} · ${stats ? "✅ istatistik" : "— istatistik yok"}`,
    content: [text, errors.length ? `Uyarılar:\n• ${errors.join("\n• ")}` : ""].filter(Boolean).join("\n\n") || "Veri bulunamadı.",
    sources: [],
    status: odds || stats ? "done" : "error",
    timestamp: now(),
  });
  return { odds, stats, text };
}

// =====================================================
// 1. ARAŞTIRMA AJANLARI
// =====================================================

function runSquadAgent(team: string, api: TeamSplit | undefined, onLog: LogCallback) {
  return runAgent({
    agentName: "Kadro & Sakatlık Ajanı",
    agentEmoji: "🏥",
    runningStep: `${team} eksikleri, kilit oyuncuları ve muhtemel 11'i taranıyor...`,
    doneStep: `${team} - Kadro & sakatlık analizi tamamlandı`,
    search: () =>
      searchWeb(`${team} sakat cezalı eksik oyuncular muhtemel 11 kilit oyuncular gol asist ${SEASON}`, {
        maxResults: 8,
        topic: "news",
        searchDepth: "advanced",
        days: 7,
      }),
    systemPrompt: BASE_PERSONA,
    buildUserPrompt: (results, answer) =>
      `${team} için kadro durumunu çıkar:
1) **Eksikler:** Sakat / cezalı / şüpheli her oyuncu — ilk 11 oyuncusu mu yedek mi, dönüş tarihi, Etki Skoru X/10.
2) **Kilit Oyuncular:** Maçı çözebilecek 2-3 oyuncunun güncel formu (gol/asist) ve oynayıp oynamayacağı.
3) **Muhtemel 11 & Derinlik:** Beklenen ilk 11 ve yedek kulübesinin hamle gücü.
4) **Kadro Gücü Kaybı:** Eksikler takımı toplamda ne kadar zayıflatıyor? (Yok / Hafif / Orta / Ağır)
${teamApiBlock(api)}
═══ WEB KAYNAKLARI ═══
${sourcesToText(results, answer)}`,
    onLog,
  });
}

function runFormStatsAgent(team: string, league: string | undefined, api: TeamSplit | undefined, onLog: LogCallback) {
  return runAgent({
    agentName: "Form & İstatistik Ajanı",
    agentEmoji: "📊",
    runningStep: `${team} formu, xG ve iç/dış saha karnesi analiz ediliyor...`,
    doneStep: `${team} - Form & istatistik analizi tamamlandı`,
    search: () =>
      searchWeb(`${team}${league ? ` ${league}` : ""} son maçlar form xG gol beklentisi iç saha deplasman istatistik ${SEASON}`, {
        maxResults: 8,
        topic: "general",
        searchDepth: "advanced",
        days: 30,
      }),
    systemPrompt: BASE_PERSONA,
    buildUserPrompt: (results, answer) =>
      `${team} takımının performansını analiz et:
1) **Son Form:** Son 5-6 maç sonuçları ve rakiplerin gücü (güçlüye karşı mı kazandı, zayıfa mı takıldı?).
2) **İç / Dış Saha Karnesi:** Evde ve deplasmanda maç başı puan, attığı ve yediği gol (rakamla).
3) **xG & Şans:** xG / xGA verisi varsa: sonuçlar hak edilen mi, şanslı mı, şanssız mı?
4) **Güçlü yön / Zaaf:** Birer cümle.
SONUNDA mutlaka tek satır: "Genel Performans Notu: X/10"
${teamApiBlock(api)}
═══ WEB KAYNAKLARI ═══
${sourcesToText(results, answer)}`,
    onLog,
  });
}

function runNewsPulseAgent(team: string, league: string | undefined, onLog: LogCallback) {
  return runAgent({
    agentName: "Haber & Nabız Ajanı",
    agentEmoji: "📰",
    runningStep: `${team} için son günlerin haberleri, açıklamaları ve camia havası taranıyor (bugün: ${todayLabel()})...`,
    doneStep: `${team} - Haber & nabız raporu hazır`,
    search: async () => {
      const r = await searchWeb(
        `${team}${league ? ` ${league}` : ""} son dakika haber teknik direktör açıklama kriz taraftar antrenman ${todayLabel()}`,
        { maxResults: 8, topic: "news", searchDepth: "advanced", days: 5 }
      );
      return { ...r, results: sortByRecency(r.results) };
    },
    systemPrompt: `${BASE_PERSONA} Bugünün tarihi: ${todayLabel()}. Son 5 günden eski veya tarihi belirsiz bilgiyi "eski/doğrulanmamış" diye işaretle.`,
    buildUserPrompt: (results, answer) =>
      `${team} ile ilgili EN YENİ gelişmeleri en yeniden eskiye sırala. Her madde: [tarih] — gelişme — Maça Etkisi (Olumlu/Olumsuz/Nötr).
Odak: teknik heyet açıklamaları, yönetim/maaş krizi, soyunma odası, taraftar baskısı/özgüven, son antrenmandan kadro haberleri.
Önceki haftalara göre değişen bir durum varsa "⚠️ YENİ" diye vurgula. Güncel gelişme yoksa açıkça yaz.

${sourcesToText(results, answer)}`,
    onLog,
  });
}

function runTacticalMatchupAgent(homeTeam: string, awayTeam: string, referee: string | null, onLog: LogCallback) {
  return runAgent({
    agentName: "Taktik Eşleşme Ajanı",
    agentEmoji: "🧩",
    runningStep: `İki teknik direktörün sistemi, mevki eşleşmeleri ve duran toplar karşılaştırılıyor...`,
    doneStep: `Taktik eşleşme analizi tamamlandı`,
    search: () =>
      searchWeb(`${homeTeam} ${awayTeam} maç önü taktik diziliş muhtemel 11 duran top hakem ${SEASON}`, {
        maxResults: 8,
        topic: "news",
        searchDepth: "advanced",
        days: 10,
      }),
    systemPrompt: BASE_PERSONA,
    buildUserPrompt: (results, answer) =>
      `${homeTeam} (Ev) vs ${awayTeam} (Dep) taktik eşleşmesi:
1) **Sistemler:** Her iki takımın formasyonu ve oyun planı (topa sahip olma / geçiş / pres yüksekliği).
2) **Kritik Eşleşmeler:** Sahadaki belirleyici mevki düelloları.
3) **Duran Toplar:** Hangi takım üstün, hangisi zaaf yaşıyor?
4) **Maçın Karakteri:** Kilitli düşük tempolu mu, açık gollü mü? Gerekçesiyle.
5) **Hakem:** ${referee ? `Atanan hakem: ${referee}. ` : ""}Kart/penaltı eğilimi biliniyorsa kısaca.

${sourcesToText(results, answer)}`,
    onLog,
  });
}

function runMatchContextAgent(
  homeTeam: string,
  awayTeam: string,
  league: string | undefined,
  matchDate: string | undefined,
  stats: StructuredMatchData | null,
  onLog: LogCallback
) {
  const apiCtx = stats
    ? `\n═══ DOĞRULANMIŞ API VERİSİ ═══\nPuan durumu: ${stats.home.name} ${stats.home.rank ?? "—"}. (${stats.home.points ?? "—"} p) [${stats.home.description ?? ""}] | ${stats.away.name} ${stats.away.rank ?? "—"}. (${stats.away.points ?? "—"} p) [${stats.away.description ?? ""}]
H2H: ${stats.h2h.join(" | ") || "—"}
${stats.baseRates ? `Lig taban oranı: 1 %${Math.round(stats.baseRates.home * 100)} / X %${Math.round(stats.baseRates.draw * 100)} / 2 %${Math.round(stats.baseRates.away * 100)}` : ""}\n`
    : "";
  return runAgent({
    agentName: "Maç Bağlamı Ajanı",
    agentEmoji: "🧭",
    runningStep: `Motivasyon, fikstür yorgunluğu, H2H, hava ve lig taban oranları değerlendiriliyor...`,
    doneStep: `Maç bağlamı analizi tamamlandı`,
    search: () =>
      mergeSearches(
        () =>
          searchWeb(`${homeTeam} ${awayTeam}${league ? ` ${league}` : ""} puan durumu motivasyon hedef fikstür yorgunluk rotasyon hafta içi maç ${SEASON}`, {
            maxResults: 7,
            topic: "news",
            searchDepth: "advanced",
            days: 14,
          }),
        () =>
          searchWeb(`${homeTeam} vs ${awayTeam} head to head son maçlar${matchDate ? ` ${matchDate}` : ""} stadyum hava durumu`, {
            maxResults: 5,
            topic: "general",
            searchDepth: "basic",
            days: 730,
          })
      ),
    systemPrompt: BASE_PERSONA,
    buildUserPrompt: (results, answer) =>
      `${homeTeam} (Ev) vs ${awayTeam} (Dep) maç bağlamı:
1) **Motivasyon & Hedef:** Hangi takımın puana daha çok ihtiyacı var? (şampiyonluk, Avrupa, küme düşme, iddiasız)
2) **Fikstür Yorgunluğu & Rotasyon:** Hafta içi Avrupa/kupa maçı, dinlenme günü farkı, sonraki kritik maç nedeniyle rotasyon riski.
3) **H2H:** Son 3-5 karşılaşmanın paterni (skorlar, KG eğilimi).
4) **Hava & Zemin:** Biliniyorsa etkisi; bilinmiyorsa "bilgi yok".
5) **Lig Taban Oranı:** Bu ligde ev / beraberlik / deplasman yüzdeleri.
SONUNDA mutlaka tek satır: "Taban Oran: 1 %XX / X %XX / 2 %XX"
${apiCtx}
═══ WEB KAYNAKLARI ═══
${sourcesToText(results, answer)}`,
    onLog,
  });
}

function runMarketPulseAgent(
  homeTeam: string,
  awayTeam: string,
  league: string | undefined,
  matchDate: string | undefined,
  odds: MarketOdds | null,
  onLog: LogCallback
) {
  const dayQ = matchDate ? ` ${matchDate}` : "";
  const pulse = async () => {
    const r = await searchWeb(`${homeTeam} ${awayTeam}${dayQ} maç öncesi son dakika kamp kadrosu ilk 11 oran düştü`, {
      maxResults: 7,
      topic: "news",
      searchDepth: "advanced",
      days: 3,
    });
    return { ...r, results: sortByRecency(r.results) };
  };
  const oddsSearch = () =>
    searchWeb(`${homeTeam} vs ${awayTeam}${league ? ` ${league}` : ""} iddaa oranları betting odds 1X2 over 2.5 ${currentYear}`, {
      maxResults: 6,
      topic: "general",
      searchDepth: "advanced",
      days: 7,
    });
  return runAgent({
    agentName: "Piyasa & Maç Günü Ajanı",
    agentEmoji: "📉",
    runningStep: `Oranlar, oran hareketleri ve maç günü son dakika gelişmeleri izleniyor...`,
    doneStep: `Piyasa & maç günü raporu hazır`,
    // Doğrulanmış oran varsa ayrı oran araması yapılmaz (Tavily kredisi tasarrufu)
    search: odds ? pulse : () => mergeSearches(oddsSearch, pulse),
    systemPrompt: `${BASE_PERSONA} Bugünün tarihi: ${todayLabel()}. En yeni kaynağı esas al.`,
    buildUserPrompt: (results, answer) =>
      `${homeTeam} (Ev) vs ${awayTeam} (Dep) — piyasa ve maç günü:
1) **Oranlar:** 1X2 ve 2.5 Alt/Üst ${odds ? "(doğrulanmış oranlar aşağıda — bunları kullan)" : "(kaynaklarda yazan ondalık oranları AYNEN aktar; uydurma)"} ve ima edilen yaklaşık olasılıklar.
2) **Oran Hareketi:** Açılıştan bu yana belirgin düşüş/yükseliş, "tuzak favori" sinyali.
3) **Son Dakika:** Açıklanan kadro / ilk 11, sürpriz kadro dışılar, son 72 saatteki sakatlık/dönüşler, seyirci cezası vb. Her maddeye tarih ekle.
Güncel maç günü verisi yoksa açıkça "maç günü verisi henüz yok" de.
${odds ? `\n═══ DOĞRULANMIŞ ORANLAR ═══\n${marketOddsText(odds)}\n` : ""}
═══ WEB KAYNAKLARI ═══
${sourcesToText(results, answer)}`,
    onLog,
  });
}

// =====================================================
// 2. ⚖️ RİSK & SÜRPRİZ DENETÇİSİ (Şeytanın Avukatı + Sürpriz Avcısı birleşik)
// =====================================================

async function runRiskAuditor(homeTeam: string, awayTeam: string, dossier: string, onLog: LogCallback): Promise<string> {
  const agentName = "Risk & Sürpriz Denetçisi";
  const agentEmoji = "⚖️";
  onLog({ agentName, agentEmoji, step: "Favori tuzakları, çelişkili veriler ve sürpriz senaryoları denetleniyor...", content: "", sources: [], status: "running", timestamp: now() });
  try {
    const content = await analyzeWithAI(
      "Sen keskin gözlü bir risk denetçisi ve 'Şeytanın Avukatı'sın. Çoğunluğun yanıldığı noktaları yakalar, büyük isim algısını kırarsın; ama kanıt yoksa gereksiz sürpriz ilan etmezsin. Türkçe, somut kanıtla ve maddeli yaz.",
      `${homeTeam} (Ev) vs ${awayTeam} (Dep) ajan dosyasını eleştirel gözle denetle:

${dossier}

Başlıklar:
1. **Favori Tuzağı:** Kağıt üzerindeki favori neden puan kaybedebilir? (kilit eksik, yorgunluk, xG gerilemesi, kapanan rakip...)
2. **Sürpriz / Beraberlik Senaryosu:** Hangi somut koşulda maç ters köşe olur? Kanıt yoksa "anlamlı sürpriz sinyali yok".
3. **Veri Çelişkileri:** Raporlar arasında çelişen veya doğrulanamayan kritik bilgi.
4. **Risk Seviyesi:** DÜŞÜK / ORTA / YÜKSEK — Komutan'a tek cümlelik net uyarı.`,
      { maxTokens: 1100, temperature: 0.3 }
    );
    onLog({ agentName, agentEmoji, step: "Risk & sürpriz denetimi tamamlandı", content, sources: [], status: "done", timestamp: now() });
    return content;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onLog({ agentName, agentEmoji, step: `Denetim hatası: ${msg}`, content: "", sources: [], status: "error", timestamp: now() });
    return `Risk denetimi yapılamadı: ${msg}`;
  }
}

// =====================================================
// 4. 🎯 TAHMİN KOMUTANI (güçlü model)
// =====================================================

const pct = (n: number) => `%${Math.round(n * 100)}`;

async function runPredictionCommander(
  homeTeam: string,
  awayTeam: string,
  dossier: string,
  quantText: string,
  quant: QuantResult,
  risk: string,
  engineNote: string | null,
  onLog: LogCallback
): Promise<string> {
  const agentName = "Tahmin Komutanı";
  const agentEmoji = "🎯";
  const model = getCommanderModel();
  onLog({ agentName, agentEmoji, step: `Tüm ajan raporları + kantitatif model sentezleniyor (${model})...`, content: "", sources: [], status: "running", timestamp: now() });

  const prompt = `${homeTeam} (Ev Sahibi) vs ${awayTeam} (Deplasman) için nihai tahmini üret.

═══ 1) KANTİTATİF MODEL (kodla hesaplandı — ÇAPA) ═══
${quantText}

═══ 2) AJAN DOSYASI ═══
${dossier}

═══ 3) RİSK & SÜRPRİZ DENETİMİ ═══
${condense(risk, 1400)}
${engineNote ? `\n═══ 4) SÜRPRİZ MOTORU (sayısal) ═══\n${engineNote}\n` : ""}
═══ KARAR KURALLARI ═══
- Başlangıç noktan kantitatif modelin olasılıklarıdır (1 ${pct(quant.probs.home)} / X ${pct(quant.probs.draw)} / 2 ${pct(quant.probs.away)}). Bunlar ${quant.source === "lig-ortalaması" || quant.source === "metin" ? "zayıf veriye dayanıyor; ajan dosyasına daha çok ağırlık verebilirsin" : "gerçek oran/istatistiğe dayanıyor"}.
- Bir sonucu modelden 8 puandan fazla saptırırsan, bunu gerektiren SOMUT ve modelin henüz bilmediği kanıtı (ör. son dakika kilit eksik) açıkça yaz. Kanıt yoksa modele yakın kal.
- Toplam %100 olmalı. Popüler isme değil veriye güven.

Aşağıdaki başlıkların TAMAMINI Türkçe doldur:

**AJAN KONSENSÜSÜ & OLASILIK TABLOSU**
• 🏠 ${homeTeam} Kazanır (MS 1): %XX
• 🤝 Beraberlik (MS X): %XX
• ✈️ ${awayTeam} Kazanır (MS 2): %XX
• ⚽ Gol Beklentisi: [2.5 ÜST %XX / 2.5 ALT %XX] | [KG VAR %XX / KG YOK %XX]

**GENEL DEĞERLENDİRME**
[Model + saha verilerinin net özeti; modelden sapma varsa gerekçesi]

**AVANTAJ ANALİZİ & TAKTİK EŞLEŞME**

**RİSK FAKTÖRLERİ**

**TAHMİN SONUCU**
🏆 Ana Tahmin (Kazanan / Sonuç): [${homeTeam} Kazanır / ${awayTeam} Kazanır / Beraberlik]
🛡️ En Yüksek İsabetli (Güvenli) Tercih: [ör. 1X, KG Var, 1.5 Üst]
⚽ Tahmini Skor: [ör. 2-1] (Alternatif Skor: [ör. 1-1])

**DOĞRULUK & GÜVEN ENDEKSİ**
• Ana Tahmin Güven Oranı: %XX
• Güvenli Tercih İsabet Beklentisi: %XX
• Gerekçe: [1-2 cümle]`;

  const system =
    "Sen kalibre olasılıklarla çalışan kıdemli bir futbol tahmin başkomutanısın. Kantitatif modeli çapa alır, yalnızca somut yeni kanıtla saparsın. Her zaman Türkçe yanıt ver, hiçbir başlığı atlama.";

  let text = "";
  let usedModel = model;
  try {
    text = await analyzeWithAI(system, prompt, { model, maxTokens: 2600, temperature: 0.2 });
  } catch (err) {
    console.error(`Commander (${model}) failed:`, err);
  }
  if (!text || text.trim().length < 100) {
    usedModel = "gpt-4o-mini";
    onLog({ agentName, agentEmoji, step: `${model} yanıt vermedi — yedek modelle (gpt-4o-mini) yeniden deneniyor...`, content: "", sources: [], status: "running", timestamp: now() });
    try {
      text = await analyzeWithAI(system, prompt, { model: usedModel, maxTokens: 2600, temperature: 0.2 });
    } catch (err) {
      console.error("Commander fallback failed:", err);
    }
  }
  if (!text || text.trim().length < 40) {
    throw new Error("Tahmin Komutanı final tahmini üretemedi (OpenAI yanıt vermedi). Lütfen tekrar deneyin.");
  }
  const finalText = text.trim();
  onLog({ agentName, agentEmoji, step: `${homeTeam} vs ${awayTeam} - Final tahmin hazır (${usedModel})`, content: finalText, sources: [], status: "done", timestamp: now() });
  return finalText;
}

// =====================================================
// 5. ✅ KARAR & KALİBRASYON (sürpriz kararı dahil — kodla)
// =====================================================

type O = "1" | "X" | "2";

function toPctTriple(t: unknown): Triple | null {
  if (!t || typeof t !== "object") return null;
  const o = t as Record<string, unknown>;
  const h = Number(o.home), d = Number(o.draw), a = Number(o.away);
  if (![h, d, a].every((n) => isFinite(n) && n >= 0)) return null;
  const s = h + d + a;
  if (s <= 0) return null;
  return { home: (h / s) * 100, draw: (d / s) * 100, away: (a / s) * 100 };
}

/** "Taban Oran: 1 %46 / X %27 / 2 %27" satırını okur (0–1). */
export function parseBaseRate(text: string): Triple | null {
  const m = text.match(/Taban Oran[^\n]*?1\s*%?\s*(\d{1,2}(?:[.,]\d)?)\D+?X\s*%?\s*(\d{1,2}(?:[.,]\d)?)\D+?2\s*%?\s*(\d{1,2}(?:[.,]\d)?)/i);
  if (!m) return null;
  const [h, d, a] = m.slice(1, 4).map((x) => parseFloat(x.replace(",", ".")));
  const s = h + d + a;
  if (!(s > 80 && s < 120)) return null;
  return { home: h / s, draw: d / s, away: a / s };
}

/** Sonuca uyan en olası skor (skor matrisinden). */
function bestScoreFor(outcome: O, lh: number, la: number): string {
  const m = scoreMatrix(lh, la);
  let best = { s: "1-1", p: -1 };
  for (let i = 0; i < m.length; i++)
    for (let j = 0; j < m[i].length; j++) {
      const o: O = i > j ? "1" : i === j ? "X" : "2";
      if (o === outcome && m[i][j] > best.p) best = { s: `${i}-${j}`, p: m[i][j] };
    }
  return best.s;
}

export function calibrate(params: {
  homeTeam: string;
  awayTeam: string;
  commander: Triple | null; // yüzde
  commanderPick: O | null;
  quant: QuantResult;
  base: Triple; // 0–1
}): CalibratedDecision {
  const { homeTeam, awayTeam, commander, commanderPick, quant, base } = params;
  const q = { home: quant.probs.home * 100, draw: quant.probs.draw * 100, away: quant.probs.away * 100 };
  const b = { home: base.home * 100, draw: base.draw * 100, away: base.away * 100 };
  const strongModel = quant.source === "piyasa" || quant.source === "piyasa+istatistik" || quant.source === "istatistik";
  // Güçlü veri varsa model ağırlıklı; yoksa Komutan ağırlıklı.
  const parts: [Triple, number][] = commander
    ? strongModel
      ? [[q, 0.55], [commander, 0.35], [b, 0.1]]
      : [[q, 0.3], [commander, 0.55], [b, 0.15]]
    : [[q, 0.85], [b, 0.15]];
  const blend = { home: 0, draw: 0, away: 0 };
  for (const [t, w] of parts) {
    blend.home += t.home * w;
    blend.draw += t.draw * w;
    blend.away += t.away * w;
  }
  // Beraberlik düzeltmesi: iki taraf çok yakınsa X'i taban oranına doğru yükselt
  if (Math.abs(blend.home - blend.away) < 8 && blend.draw < b.draw + 3) {
    const add = Math.min(4, b.draw + 3 - blend.draw);
    blend.draw += add;
    blend.home -= add / 2;
    blend.away -= add / 2;
  }
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const blended = { home: r1(blend.home), draw: r1(blend.draw), away: r1(blend.away) };
  const entries: [O, number][] = [["1", blended.home], ["X", blended.draw], ["2", blended.away]];
  entries.sort((x, y) => y[1] - x[1]);
  const pick = entries[0][0];
  const label = pick === "1" ? `${homeTeam} Kazanır` : pick === "2" ? `${awayTeam} Kazanır` : "Beraberlik";
  const agrees = commanderPick === pick;
  const market = quant.marketProbs
    ? { home: r1(quant.marketProbs.home * 100), draw: r1(quant.marketProbs.draw * 100), away: r1(quant.marketProbs.away * 100) }
    : null;
  return {
    commander: commander ? { home: r1(commander.home), draw: r1(commander.draw), away: r1(commander.away) } : null,
    market,
    blended,
    pick,
    pickLabel: label,
    confidence: Math.round(entries[0][1]),
    agreesWithCommander: agrees,
    note: market
      ? (agrees
          ? "Oranlara dayalı model ile Komutan aynı sonucu işaret ediyor — karar güçlü."
          : "Komutan modelden ayrıştı; kalibre karar model ağırlıklı. Dikkatli olun.") +
        (quant.oddsOrigin === "web" ? " (Oranlar web'den okundu; doğrulanmış oran için ODDS_API_KEY ekleyin.)" : "")
      : strongModel
      ? "Oran yok; iç/dış saha istatistik modeli + Komutan + lig taban oranı ile kalibre edildi."
      : "Doğrulanmış oran/istatistik yok; Komutan ağırlıklı kalibrasyon (güven düşük).",
  };
}

export function buildSurpriseVerdict(params: {
  homeTeam: string;
  awayTeam: string;
  pick: O | null;
  score: string | null;
  engine: UpsetEngineResult | null;
  quant: QuantResult;
}): SurpriseVerdict | null {
  const { homeTeam, awayTeam, pick, score, engine, quant } = params;
  if (!engine) return null;
  const lbl = (o: O) => (o === "1" ? `${homeTeam} Kazanır` : o === "2" ? `${awayTeam} Kazanır` : "Beraberlik");
  const mainPick: O = pick ?? engine.favoriteOutcome;
  const mainScore = score ?? bestScoreFor(mainPick, quant.lambdaHome, quant.lambdaAway);
  // Sürpriz = ana tahminden farklı, motorun en olası sürpriz sonucu
  const candidates: [O, number][] = (
    [["1", engine.model.home], ["X", engine.model.draw], ["2", engine.model.away]] as [O, number][]
  ).filter(([o]) => o !== mainPick);
  candidates.sort((a, b) => b[1] - a[1]);
  const [sOut, sProb] = candidates[0];
  const reasons = engine.contributions.filter((c) => c.effect > 0 && c.why).slice(0, 4).map((c) => `${c.label}: ${c.why}`);
  const alarm = engine.level === "ORTA" || engine.level === "YÜKSEK";
  const hasSurprise = alarm && sProb >= 0.2 && reasons.length >= 1;
  return {
    hasSurprise,
    surpriseLevel: hasSurprise ? engine.level : engine.level === "YOK" ? "YOK" : "DÜŞÜK",
    mainResult: lbl(mainPick),
    mainScore,
    surpriseResult: hasSurprise ? lbl(sOut) : null,
    surpriseScore: hasSurprise ? bestScoreFor(sOut, quant.lambdaHome, quant.lambdaAway) : null,
    surpriseProbability: hasSurprise ? Math.round(sProb * 100) : null,
    reasons: reasons.length ? reasons : ["Kanıtlı sürpriz sinyali bulunamadı."],
    summary: hasSurprise
      ? `Sürpriz beklentisi var (${engine.level}): ${lbl(sOut)} ihtimali %${Math.round(sProb * 100)}.`
      : `Bu maçta anlamlı sürpriz beklentisi yok; sonuç: ${lbl(mainPick)} (${mainScore}).`,
  };
}

async function runDecisionAgent(
  homeTeam: string,
  awayTeam: string,
  finalPrediction: string,
  quant: QuantResult,
  base: Triple,
  engine: UpsetEngineResult | null,
  onLog: LogCallback
): Promise<{ decision: CalibratedDecision; structured: StructuredPrediction; verdict: SurpriseVerdict | null } | null> {
  const agentName = "Karar & Kalibrasyon Ajanı";
  const agentEmoji = "✅";
  onLog({ agentName, agentEmoji, step: "Komutan kararı ölçülebilir hale getiriliyor, model ve piyasa ile kalibre ediliyor...", content: "", sources: [], status: "running", timestamp: now() });
  try {
    const raw = await analyzeJSON<Record<string, unknown>>(
      "Bir futbol tahmin metnini ölçülebilir JSON'a çeviren ayrıştırıcısın. Metinde ne yazıyorsa onu aktar; yorum ekleme, uydurma. Yalnızca geçerli JSON.",
      `Ev sahibi: ${homeTeam} | Deplasman: ${awayTeam}

TAHMİN METNİ:
${condense(finalPrediction, 3500)}

Şema:
{"probs":{"home":n,"draw":n,"away":n}|null (MS yüzdeleri),
 "pick":"1"|"X"|"2"|null (Ana Tahmin),
 "score":"E-D"|null (Tahmini Skor, ev golü önce),
 "over25":true|false|null (2.5 ÜST yüzdesi ALT'tan büyükse true),
 "btts":true|false|null (KG VAR yüzdesi KG YOK'tan büyükse true),
 "safePick":string|null}`,
      { maxTokens: 400, temperature: 0 }
    );
    const commander = toPctTriple(raw.probs);
    const cmdPick = (["1", "X", "2"] as const).includes(raw.pick as O) ? (raw.pick as O) : null;
    const ms = (v: unknown) => {
      const m = String(v ?? "").match(/(\d+)\s*[-:–]\s*(\d+)/);
      return m ? `${+m[1]}-${+m[2]}` : null;
    };
    const score = ms(raw.score);
    const decision = calibrate({ homeTeam, awayTeam, commander, commanderPick: cmdPick, quant, base });
    const verdict = buildSurpriseVerdict({ homeTeam, awayTeam, pick: cmdPick, score, engine, quant });
    const structured: StructuredPrediction = {
      pick: cmdPick,
      probs: commander,
      score,
      over25: typeof raw.over25 === "boolean" ? raw.over25 : quant.over25 >= 0.5,
      btts: typeof raw.btts === "boolean" ? raw.btts : quant.btts >= 0.5,
      safePick: raw.safePick ? String(raw.safePick).slice(0, 120) : null,
      calibratedPick: decision.pick,
      calibratedProbs: decision.blended,
      surprise: verdict?.hasSurprise ? { result: verdict.surpriseResult || "", score: verdict.surpriseScore } : null,
    };
    const f = (t: Triple | null) => (t ? `1 %${t.home} / X %${t.draw} / 2 %${t.away}` : "—");
    onLog({
      agentName,
      agentEmoji,
      step: `Kalibre karar: ${decision.pickLabel} (%${decision.confidence})${decision.agreesWithCommander ? " — Komutanla uyumlu" : " — Komutandan farklı!"}${verdict ? ` · ${verdict.hasSurprise ? `Sürpriz: ${verdict.surpriseResult}` : "Sürpriz yok"}` : ""}`,
      content: `Komutan: ${f(decision.commander)}\nPiyasa: ${f(decision.market)}\nModel: 1 ${pct(quant.probs.home)} / X ${pct(quant.probs.draw)} / 2 ${pct(quant.probs.away)}\nHarman: ${f(decision.blended)}\n${decision.note}${verdict ? `\n\n🎲 ${verdict.summary}` : ""}`,
      sources: [],
      status: "done",
      timestamp: now(),
    });
    return { decision, structured, verdict };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onLog({ agentName, agentEmoji, step: `Kalibrasyon yapılamadı (ana tahmin etkilenmedi): ${msg}`, content: "", sources: [], status: "error", timestamp: now() });
    return null;
  }
}

// =====================================================
// ORKESTRASYON
// =====================================================

function extractRating(text: string): string {
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*\/\s*10/);
  return m ? `${m[1]}/10` : "N/A";
}

const DEFAULT_BASE: Triple = { home: 0.45, draw: 0.27, away: 0.28 };

export async function runFullMatchAnalysis(
  homeTeam: string,
  awayTeam: string,
  league: string | undefined,
  onLog: LogCallback,
  matchDate?: string,
  options: { trackRecord?: string | null; upsetWeights?: { weights: Weights; version: string } } = {}
): Promise<MatchAnalysisResult> {
  const allLogs: AgentLog[] = [];
  const log: LogCallback = (l) => {
    allLogs.push(l);
    onLog(l);
  };

  assertConfigured();

  log({
    agentName: "Orkestrasyon Ajanı",
    agentEmoji: "🤖",
    step: `v4 Veri Motoru başlatıldı — ${homeTeam} vs ${awayTeam} için 12 ajan devrede`,
    content: `🌐 v4 VERİ MOTORU — gerçek veri + kodla hesaplanan model + güçlü karar modeli

0️⃣ 📡 Veri Merkezi — The Odds API oranları + API-Football istatistikleri (anahtar varsa)

1️⃣ Araştırma Ajanları (web + yapay zeka):
• 🏥 Kadro & Sakatlık (x2) • 📊 Form & İstatistik (x2) • 📰 Haber & Nabız (x2)
• 🧩 Taktik Eşleşme • 🧭 Maç Bağlamı • 📉 Piyasa & Maç Günü

2️⃣ Denetim & Sayısal Katman:
• 🧨 Sürpriz Motoru (piyasa + kanıtlı sinyaller, öğrenen ağırlıklar)
• ⚖️ Risk & Sürpriz Denetçisi
• 📐 Kantitatif Model (Dixon-Coles Poisson — kodla hesaplanır)

3️⃣ Karar:
• 🎯 Tahmin Komutanı (${getCommanderModel()})
• ✅ Karar & Kalibrasyon (model + Komutan + taban oran, sürpriz kararı)
${options.trackRecord ? "• 🗂️ Geçmiş Sicil (sistemin kendi isabet geçmişi)" : ""}`,
    sources: [],
    status: "done",
    timestamp: now(),
  });

  // STAGE 0: Doğrulanmış veri
  const data = await runDataHub(homeTeam, awayTeam, league, matchDate, log);

  // STAGE 1: Araştırma (9 görev, eşzamanlılık 5)
  const [hSquad, aSquad, hForm, aForm, hNews, aNews, tactical, context, market] = await runWithConcurrency(
    [
      () => runSquadAgent(homeTeam, data.stats?.home, log),
      () => runSquadAgent(awayTeam, data.stats?.away, log),
      () => runFormStatsAgent(homeTeam, league, data.stats?.home, log),
      () => runFormStatsAgent(awayTeam, league, data.stats?.away, log),
      () => runNewsPulseAgent(homeTeam, league, log),
      () => runNewsPulseAgent(awayTeam, league, log),
      () => runTacticalMatchupAgent(homeTeam, awayTeam, data.stats?.referee ?? null, log),
      () => runMatchContextAgent(homeTeam, awayTeam, league, matchDate, data.stats, log),
      () => runMarketPulseAgent(homeTeam, awayTeam, league, matchDate, data.odds, log),
    ],
    5
  );

  const stageOne = [hSquad, aSquad, hForm, aForm, hNews, aNews, tactical, context, market];
  const failed = stageOne.filter((r) => !r.ok);
  if (failed.length > stageOne.length / 2) {
    const reason = failed[0].content.replace(/^Veri alınamadı:\s*/, "").slice(0, 300);
    throw new Error(
      `Ajanların ${failed.length}/${stageOne.length} tanesi veri alamadı; güvenilir tahmin üretilemedi. ` +
        `API anahtarlarını (OpenAI, Tavily) ve kotalarını kontrol edin. İlk hata: ${reason}`
    );
  }

  if (options.trackRecord) {
    log({
      agentName: "Geçmiş Sicil Ajanı",
      agentEmoji: "🗂️",
      step: "Sistemin doğrulanmış geçmiş tahmin isabetleri kalibrasyon için eklendi",
      content: options.trackRecord,
      sources: [],
      status: "done",
      timestamp: now(),
    });
  }

  const dossier = [
    data.text ? `[DOĞRULANMIŞ VERİ — API]\n${condense(data.text, 2200)}` : "",
    `[EV SAHİBİ: ${homeTeam}]\n• Kadro & Sakatlık: ${condense(hSquad.content, 900)}\n• Form & İstatistik: ${condense(hForm.content, 900)}\n• Haber & Nabız: ${condense(hNews.content, 600)}`,
    `[DEPLASMAN: ${awayTeam}]\n• Kadro & Sakatlık: ${condense(aSquad.content, 900)}\n• Form & İstatistik: ${condense(aForm.content, 900)}\n• Haber & Nabız: ${condense(aNews.content, 600)}`,
    `[MAÇ]\n• Taktik Eşleşme: ${condense(tactical.content, 800)}\n• Maç Bağlamı: ${condense(context.content, 900)}\n• Piyasa & Maç Günü: ${condense(market.content, 800)}`,
    options.trackRecord ? `[SİSTEMİN GEÇMİŞ SİCİLİ — aşırı güveni/sistematik hataları düzelt]\n${condense(options.trackRecord, 600)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const base: Triple = data.stats?.baseRates ?? parseBaseRate(context.content) ?? DEFAULT_BASE;

  // STAGE 2: Sürpriz Motoru ∥ Risk Denetçisi
  log({ agentName: "Sürpriz Motoru", agentEmoji: "🧨", step: "Piyasanın favorisi kazanamaz mı? Oranlar ve sürpriz sinyalleri sayısallaştırılıyor...", content: "", sources: [], status: "running", timestamp: now() });
  const [engineRes, risk] = await Promise.all([
    runUpsetEngine({
      homeTeam,
      awayTeam,
      evidenceText: condense(dossier, 6500),
      oddsText: data.odds ? marketOddsText(data.odds) : condense(market.content, 900) + "\n\n" + condense(sourcesToText(market.sources), 1800),
      weights: options.upsetWeights?.weights,
      weightsVersion: options.upsetWeights?.version,
      verifiedOdds: data.odds,
      base,
    }).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      log({ agentName: "Sürpriz Motoru", agentEmoji: "🧨", step: `Sürpriz Motoru çalışmadı (ana tahmin etkilenmedi): ${msg}`, content: "", sources: [], status: "error", timestamp: now() });
      return null;
    }),
    runRiskAuditor(homeTeam, awayTeam, dossier, log),
  ]);
  const upsetEngine: UpsetEngineResult | null = engineRes;
  if (engineRes) {
    log({
      agentName: "Sürpriz Motoru",
      agentEmoji: "🧨",
      step: `${engineRes.level === "YOK" ? "Sürpriz alarmı yok" : `Sürpriz alarmı: ${engineRes.level}`} — piyasa %${Math.round(engineRes.marketUpset * 100)} → motor %${Math.round(engineRes.upset * 100)} | Toto: ${engineRes.toto.column}`,
      content: upsetEngineNote(engineRes),
      sources: [],
      status: "done",
      timestamp: now(),
    });
  }

  // STAGE 3: 📐 Kantitatif Model (kod)
  const odds = data.odds ?? engineRes?.odds ?? null;
  const quant = runQuantModel({
    odds: odds ? { ...odds, over25: data.odds?.over25 ?? null, under25: data.odds?.under25 ?? null } : null,
    oddsOrigin: data.odds ? "api" : "web",
    stats: data.stats
      ? {
          homeFor: data.stats.home.homeFor,
          homeAgainst: data.stats.home.homeAgainst,
          homePlayed: data.stats.home.homePlayed,
          awayFor: data.stats.away.awayFor,
          awayAgainst: data.stats.away.awayAgainst,
          awayPlayed: data.stats.away.awayPlayed,
          leagueHome: data.stats.leagueHomeGoals,
          leagueAway: data.stats.leagueAwayGoals,
        }
      : null,
    estimate: engineRes?.estimate ?? null,
    signals: engineRes?.signals ?? null,
  });
  const quantText = quantModelText(quant, homeTeam, awayTeam);
  log({
    agentName: "Kantitatif Model Ajanı",
    agentEmoji: "📐",
    step: `Dixon-Coles modeli: λ ${quant.lambdaHome.toFixed(2)} – ${quant.lambdaAway.toFixed(2)} → 1 ${pct(quant.probs.home)} / X ${pct(quant.probs.draw)} / 2 ${pct(quant.probs.away)} (kaynak: ${quant.source})`,
    content: quantText,
    sources: [],
    status: "done",
    timestamp: now(),
  });

  // STAGE 4: 🎯 Komutan
  const finalPrediction = await runPredictionCommander(
    homeTeam,
    awayTeam,
    dossier,
    quantText,
    quant,
    risk,
    upsetEngine ? upsetEngineNote(upsetEngine) : null,
    log
  );

  // STAGE 5: ✅ Karar & Kalibrasyon
  const decision = await runDecisionAgent(homeTeam, awayTeam, finalPrediction, quant, base, upsetEngine, log);

  const team = (name: string, squad: string, form: string): TeamAnalysis => ({
    teamName: name,
    injuries: squad,
    suspensions: "",
    recentForm: form,
    xgStats: "",
    news: "",
    comments: "",
    tactics: "",
    starPlayers: "",
    transfers: "",
    socialBuzz: "",
    overallRating: extractRating(form),
  });

  const matchContext: MatchContext = {
    homeAwaySplit: "",
    fixtureFatigue: "",
    lineupMatchup: tactical.content,
    odds: market.content,
    weather: "",
    motivation: context.content,
    referee: "",
    headToHead: "",
    quantModel: quantText,
    devilsAdvocate: risk,
    latestHome: hNews.content,
    latestAway: aNews.content,
    leagueContext: context.content,
    trackRecord: options.trackRecord || undefined,
    verifiedData: data.text || undefined,
  };

  return {
    homeTeamAnalysis: team(homeTeam, hSquad.content, hForm.content),
    awayTeamAnalysis: team(awayTeam, aSquad.content, aForm.content),
    matchContext,
    headToHead: "",
    finalPrediction,
    surpriseVerdict: decision?.verdict ?? null,
    calibratedDecision: decision?.decision ?? null,
    structuredPrediction: decision?.structured ?? null,
    upsetEngine,
    quant,
    logs: allLogs,
  };
}
