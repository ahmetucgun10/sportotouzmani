"use client";

import { useState } from "react";
import {
  MATCH_COUNT,
  SIGNS,
  columnToString,
  generateColumns,
  hitStats,
  reduceColumns,
  type FilterRules,
  type GroupRule,
  type HitStats,
  type MatchInput,
  type Sign,
} from "@/lib/totoFilter";

interface Row {
  name: string;
  picks: Sign[];
  prob: Record<Sign, string>;
  play: Record<Sign, string>;
}

interface GroupDraft {
  text: string;
  min: string;
  max: string;
}

interface Result {
  total: number;
  filtered: number;
  truncated: boolean;
  columns: string[];
  guarantee: number;
  stats: HitStats | null;
}

const emptyTriple = (): Record<Sign, string> => ({ "1": "", X: "", "2": "" });
const initialRows = (): Row[] =>
  Array.from({ length: MATCH_COUNT }, () => ({ name: "", picks: ["1", "X", "2"], prob: emptyTriple(), play: emptyTriple() }));

const num = (s: string): number | undefined => {
  const t = s.trim().replace(",", ".");
  if (!t) return undefined;
  const v = Number(t);
  return Number.isFinite(v) ? v : undefined;
};

const tripleOf = (t: Record<Sign, string>): Record<Sign, number> | undefined => {
  const a = num(t["1"]), x = num(t.X), b = num(t["2"]);
  if (a === undefined || x === undefined || b === undefined) return undefined;
  return { "1": a, X: x, "2": b };
};

/** "1:1, 2:1X, 7:2" → grup maddeleri (maç numaraları 1'den başlar). */
function parseGroup(text: string): GroupRule["items"] {
  const items: GroupRule["items"] = [];
  for (const part of text.split(/[,;]+/)) {
    const m = part.trim().toUpperCase().match(/^(\d{1,2})\s*[:=]\s*([1X02]+)$/);
    if (!m) {
      if (part.trim()) throw new Error(`Grup maddesi anlaşılamadı: "${part.trim()}". Örnek: 3:1, 7:1X`);
      continue;
    }
    const match = Number(m[1]) - 1;
    if (match < 0 || match >= MATCH_COUNT) throw new Error(`Maç numarası 1-${MATCH_COUNT} arasında olmalı: ${m[1]}`);
    const signs = SIGNS.filter((s) => m[2].replace(/0/g, "X").includes(s));
    items.push({ match, signs: [...signs] });
  }
  return items;
}

const pct = (v: number) => (v >= 0.001 ? `%${(v * 100).toFixed(1)}` : v > 0 ? "<%0,1" : "%0");

function NumInput({
  value,
  onChange,
  placeholder,
  w = "w-14",
  mode = "decimal",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  w?: string;
  mode?: "decimal" | "text";
}) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      inputMode={mode}
      className={`${w} bg-slate-900/70 border border-white/10 rounded px-1.5 py-1 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500`}
    />
  );
}

export default function TotoFilterPanel() {
  const [rows, setRows] = useState<Row[]>(initialRows);
  const [showProb, setShowProb] = useState(false);
  const [showPlay, setShowPlay] = useState(false);
  const [counts, setCounts] = useState<Record<Sign, { min: string; max: string }>>({
    "1": { min: "", max: "" },
    X: { min: "", max: "" },
    "2": { min: "", max: "" },
  });
  const [streak, setStreak] = useState("");
  const [score, setScore] = useState({ min: "", max: "" });
  const [play, setPlay] = useState({ min: "", max: "" });
  const [surprise, setSurprise] = useState({ min: "", max: "" });
  const [groups, setGroups] = useState<GroupDraft[]>([]);
  const [guarantee, setGuarantee] = useState<12 | 13 | 14 | 15>(15);
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState(false);

  const updateRow = (i: number, f: (r: Row) => Row) => setRows((rs) => rs.map((r, k) => (k === i ? f(r) : r)));
  const togglePick = (i: number, s: Sign) =>
    updateRow(i, (r) => {
      const has = r.picks.includes(s);
      if (has && r.picks.length === 1) return r; // en az bir işaret kalsın
      const picks = has ? r.picks.filter((p) => p !== s) : SIGNS.filter((p) => p === s || r.picks.includes(p));
      return { ...r, picks: [...picks] };
    });

  const totalColumns = rows.reduce((a, r) => a * r.picks.length, 1);

  const run = () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    // Arayüz "hesaplanıyor" durumunu çizebilsin diye hesaplamayı bir sonraki karede başlat.
    setTimeout(() => {
      try {
        const matches: MatchInput[] = rows.map((r) => ({
          picks: r.picks,
          prob: showProb ? tripleOf(r.prob) : undefined,
          playRate: showPlay ? tripleOf(r.play) : undefined,
        }));
        const hasProb = matches.every((m) => m.prob);
        const hasPlay = matches.every((m) => m.playRate);

        const rules: FilterRules = {};
        const countRules = SIGNS.map((s) => ({ sign: s, min: num(counts[s].min), max: num(counts[s].max) })).filter(
          (c) => c.min !== undefined || c.max !== undefined
        );
        if (countRules.length) rules.counts = countRules;
        const st = num(streak);
        if (st !== undefined) rules.streaks = [{ max: st }];
        const range = (r: { min: string; max: string }) => {
          const min = num(r.min), max = num(r.max);
          return min === undefined && max === undefined ? undefined : { min, max };
        };
        if (range(score)) {
          if (!hasProb) throw new Error("Model puanı filtresi için 15 maçın olasılıklarını girin.");
          rules.score = range(score);
        }
        if (range(surprise)) {
          if (!hasProb) throw new Error("Sürpriz filtresi için 15 maçın olasılıklarını girin.");
          rules.surprises = range(surprise);
        }
        if (range(play)) {
          if (!hasPlay) throw new Error("Oynanma filtresi için 15 maçın oynanma oranlarını girin.");
          rules.play = range(play);
        }
        const gr: GroupRule[] = groups
          .filter((g) => g.text.trim())
          .map((g) => ({ items: parseGroup(g.text), min: num(g.min), max: num(g.max) }));
        if (gr.length) rules.groups = gr;

        const gen = generateColumns(matches, rules, { maxColumns: 100_000 });
        if (gen.truncated && guarantee !== 15) {
          // Kesilmiş bir kümede garanti, üretilmeyen kolonları kapsamaz; yanıltıcı sonuç gösterme.
          throw new Error(
            `Filtreden 100.000'den fazla kolon geçti. ${guarantee} garanti tüm kolonları kapsayamaz; önce filtreleri daraltın.`
          );
        }
        const reduced = guarantee === 15 ? gen.columns : reduceColumns(gen.columns, guarantee).columns;
        const stats = hasProb && reduced.length ? hitStats(matches, reduced) : null;
        setResult({
          total: gen.total,
          filtered: gen.columns.length,
          truncated: gen.truncated,
          columns: Array.from(reduced, columnToString),
          guarantee,
          stats,
        });
      } catch (e) {
        setResult(null);
        setError(e instanceof Error ? e.message : "Hesaplama yapılamadı");
      } finally {
        setBusy(false);
      }
    }, 20);
  };

  const exportText = () => (result ? result.columns.join("\n") : "");
  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(exportText());
      setCopied(true);
    } catch {
      setError("Panoya kopyalanamadı; dosya olarak indirin.");
    }
  };
  const download = () => {
    const blob = new Blob([exportText()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "spor-toto-kolonlar.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  const priceNum = num(price);
  const signBtn = (active: boolean) =>
    `w-8 h-8 rounded-lg text-sm font-bold transition-all ${
      active ? "bg-indigo-600 text-white shadow" : "bg-white/5 text-slate-500 hover:bg-white/10"
    }`;
  const card = "bg-white/5 border border-white/10 rounded-2xl p-5";

  return (
    <div className="space-y-6">
      <div className="text-center py-4">
        <h2 className="text-3xl font-bold text-white mb-2">🎛️ Spor Toto Kolon Filtresi</h2>
        <p className="text-slate-400 text-sm max-w-3xl mx-auto">
          Her maç için işaretlerini seç, istersen olasılık ve oynanma oranlarını gir, filtrelerle kolonları daralt ve garantili
          sistemle sayıyı azalt. Garanti yalnızca gerçek sonuç filtreden geçen kolonların içindeyse geçerlidir.
        </p>
      </div>

      {/* Maçlar */}
      <div className={card}>
        <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
          <h3 className="text-white font-semibold">Maçlar ve işaretler</h3>
          <div className="flex gap-4 text-xs text-slate-300">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showProb} onChange={(e) => setShowProb(e.target.checked)} />
              Olasılık gir (%)
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showPlay} onChange={(e) => setShowPlay(e.target.checked)} />
              Oynanma oranı gir (%)
            </label>
            <button onClick={() => setRows(initialRows())} className="text-slate-500 hover:text-white">
              Sıfırla
            </button>
          </div>
        </div>
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2 flex-wrap">
              <span className="w-6 text-right text-slate-500 text-xs">{i + 1}</span>
              <input
                value={r.name}
                onChange={(e) => updateRow(i, (x) => ({ ...x, name: e.target.value }))}
                placeholder="Ev sahibi - Deplasman"
                className="flex-1 min-w-[160px] bg-slate-900/70 border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
              />
              <div className="flex gap-1">
                {SIGNS.map((s) => (
                  <button key={s} onClick={() => togglePick(i, s)} className={signBtn(r.picks.includes(s))}>
                    {s}
                  </button>
                ))}
              </div>
              {showProb && (
                <div className="flex gap-1 items-center">
                  <span className="text-[10px] text-slate-500">olas.</span>
                  {SIGNS.map((s) => (
                    <NumInput key={s} value={r.prob[s]} placeholder={s} onChange={(v) => updateRow(i, (x) => ({ ...x, prob: { ...x.prob, [s]: v } }))} />
                  ))}
                </div>
              )}
              {showPlay && (
                <div className="flex gap-1 items-center">
                  <span className="text-[10px] text-slate-500">oyn.</span>
                  {SIGNS.map((s) => (
                    <NumInput key={s} value={r.play[s]} placeholder={s} onChange={(v) => updateRow(i, (x) => ({ ...x, play: { ...x.play, [s]: v } }))} />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="text-xs text-slate-400 mt-3">
          Filtresiz kolon sayısı: <span className="text-white font-semibold">{totalColumns.toLocaleString("tr-TR")}</span>
        </div>
      </div>

      {/* Filtreler */}
      <div className={card}>
        <h3 className="text-white font-semibold mb-4">Filtreler</h3>
        <div className="grid md:grid-cols-2 gap-5 text-sm">
          <div className="space-y-2">
            <div className="text-slate-300 font-medium">İşaret sayısı (kolonda kaç tane)</div>
            {SIGNS.map((s) => (
              <div key={s} className="flex items-center gap-2 text-slate-400 text-xs">
                <span className="w-6 font-bold text-white">{s}</span>
                en az <NumInput value={counts[s].min} onChange={(v) => setCounts((c) => ({ ...c, [s]: { ...c[s], min: v } }))} />
                en fazla <NumInput value={counts[s].max} onChange={(v) => setCounts((c) => ({ ...c, [s]: { ...c[s], max: v } }))} />
              </div>
            ))}
            <div className="flex items-center gap-2 text-slate-400 text-xs pt-2">
              Aynı işaret arka arkaya en fazla <NumInput value={streak} onChange={setStreak} /> kez
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="text-slate-300 font-medium">Model puanı</div>
              <div className="text-[11px] text-slate-500 mb-1">Seçilen işaretlerin olasılık yüzdeleri toplamı (0-1500). Olasılık gerekir.</div>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                en az <NumInput value={score.min} onChange={(v) => setScore((x) => ({ ...x, min: v }))} />
                en fazla <NumInput value={score.max} onChange={(v) => setScore((x) => ({ ...x, max: v }))} />
              </div>
            </div>
            <div>
              <div className="text-slate-300 font-medium">Sürpriz sayısı</div>
              <div className="text-[11px] text-slate-500 mb-1">Modelin en olası saymadığı işaretlerin adedi. Olasılık gerekir.</div>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                en az <NumInput value={surprise.min} onChange={(v) => setSurprise((x) => ({ ...x, min: v }))} />
                en fazla <NumInput value={surprise.max} onChange={(v) => setSurprise((x) => ({ ...x, max: v }))} />
              </div>
            </div>
            <div>
              <div className="text-slate-300 font-medium">Oynanma puanı</div>
              <div className="text-[11px] text-slate-500 mb-1">Seçilen işaretlerin oynanma yüzdeleri toplamı. Düşük puan, az oynanan kolon demek.</div>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                en az <NumInput value={play.min} onChange={(v) => setPlay((x) => ({ ...x, min: v }))} />
                en fazla <NumInput value={play.max} onChange={(v) => setPlay((x) => ({ ...x, max: v }))} />
              </div>
            </div>
          </div>
        </div>

        <div className="mt-5 space-y-2">
          <div className="text-slate-300 font-medium text-sm">Senaryo grupları</div>
          <div className="text-[11px] text-slate-500">
            Örnek: <code className="text-slate-300">3:1, 7:1, 11:1X</code> ve en az 2 → bu üç maçtan en az ikisi yazılan işaretle bitmeli.
          </div>
          {groups.map((g, gi) => (
            <div key={gi} className="flex items-center gap-2 flex-wrap text-xs text-slate-400">
              <NumInput w="w-64" mode="text" value={g.text} placeholder="3:1, 7:1, 11:1X" onChange={(v) => setGroups((gs) => gs.map((x, k) => (k === gi ? { ...x, text: v } : x)))} />
              en az <NumInput value={g.min} onChange={(v) => setGroups((gs) => gs.map((x, k) => (k === gi ? { ...x, min: v } : x)))} />
              en fazla <NumInput value={g.max} onChange={(v) => setGroups((gs) => gs.map((x, k) => (k === gi ? { ...x, max: v } : x)))} />
              <button onClick={() => setGroups((gs) => gs.filter((_, k) => k !== gi))} className="text-rose-400 hover:text-rose-300">
                Sil
              </button>
            </div>
          ))}
          <button onClick={() => setGroups((gs) => [...gs, { text: "", min: "", max: "" }])} className="text-indigo-400 hover:text-indigo-300 text-xs">
            + Grup ekle
          </button>
        </div>
      </div>

      {/* Sistem */}
      <div className={`${card} flex items-end gap-5 flex-wrap`}>
        <div>
          <div className="text-slate-300 font-medium text-sm mb-1">Garanti</div>
          <select
            value={guarantee}
            onChange={(e) => setGuarantee(Number(e.target.value) as 12 | 13 | 14 | 15)}
            className="bg-slate-900/70 border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white"
          >
            <option value={15}>Tam sistem (azaltma yok)</option>
            <option value={14}>14 garanti</option>
            <option value={13}>13 garanti</option>
            <option value={12}>12 garanti</option>
          </select>
        </div>
        <div>
          <div className="text-slate-300 font-medium text-sm mb-1">Kolon fiyatı (TL, isteğe bağlı)</div>
          <NumInput w="w-24" value={price} onChange={setPrice} placeholder="örn. 5" />
        </div>
        <button
          onClick={run}
          disabled={busy}
          className="ml-auto px-6 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-semibold disabled:opacity-50"
        >
          {busy ? "Hesaplanıyor…" : "Kolonları oluştur"}
        </button>
      </div>

      {error && <div className="bg-red-950/50 border border-red-500/50 rounded-xl p-4 text-red-400 text-sm">⚠️ {error}</div>}

      {result && (
        <div className={`${card} space-y-4`}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
            <Stat label="Filtresiz" value={result.total.toLocaleString("tr-TR")} />
            <Stat label="Filtreden geçen" value={`${result.filtered.toLocaleString("tr-TR")}${result.truncated ? "+" : ""}`} />
            <Stat label={result.guarantee === 15 ? "Oynanacak kolon" : `${result.guarantee} garanti sonrası`} value={result.columns.length.toLocaleString("tr-TR")} />
            <Stat
              label="Maliyet"
              value={priceNum !== undefined ? `${(priceNum * result.columns.length).toLocaleString("tr-TR", { maximumFractionDigits: 2 })} TL` : "—"}
            />
          </div>
          {result.truncated && (
            <p className="text-amber-400 text-xs">Filtreden 100.000&apos;den fazla kolon geçti; ilk 100.000 kolon kullanıldı. Filtreleri daraltın.</p>
          )}
          {result.stats && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
              <Stat label="15 tutma olasılığı" value={pct(result.stats.p15)} />
              <Stat label="En az 14" value={pct(result.stats.atLeast[14])} />
              <Stat label="En az 13" value={pct(result.stats.atLeast[13])} />
              <Stat label="En az 12" value={pct(result.stats.atLeast[12])} />
            </div>
          )}
          {result.stats && (
            <p className="text-slate-500 text-[11px]">
              Olasılıklar girdiğin model değerlerine göre hesaplandı; 12-14 için {result.stats.simulations.toLocaleString("tr-TR")} simülasyon kullanıldı.
            </p>
          )}
          <div className="flex gap-2">
            <button onClick={copyAll} className="px-3 py-1.5 rounded-lg bg-white/10 text-white text-xs hover:bg-white/20">
              {copied ? "Kopyalandı" : "Tümünü kopyala"}
            </button>
            <button onClick={download} className="px-3 py-1.5 rounded-lg bg-white/10 text-white text-xs hover:bg-white/20">
              .txt indir
            </button>
          </div>
          <div className="max-h-80 overflow-auto font-mono text-xs text-slate-300 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-x-4 gap-y-1">
            {result.columns.slice(0, 500).map((c, i) => (
              <div key={i}>
                <span className="text-slate-600 mr-1">{i + 1}.</span>
                {c}
              </div>
            ))}
          </div>
          {result.columns.length > 500 && <p className="text-slate-500 text-xs">İlk 500 kolon gösteriliyor; tamamı için kopyala ya da indir.</p>}
        </div>
      )}

      <p className="text-center text-slate-600 text-xs">Bu araç bilgi amaçlıdır; kazanç garantisi vermez.</p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-slate-900/50 border border-white/10 rounded-xl p-3">
      <div className="text-slate-400 text-[11px]">{label}</div>
      <div className="text-white font-bold text-lg">{value}</div>
    </div>
  );
}
