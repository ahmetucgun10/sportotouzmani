/**
 * Takım adı eşleştirme yardımcıları (API'lerdeki İngilizce adlarla kullanıcının
 * Türkçe yazdığı adları eşleştirmek için). Saf fonksiyonlar — ağ çağrısı yok.
 */

const STOP_WORDS = new Set([
  "fc", "sk", "as", "ac", "cf", "sc", "afc", "jk", "fk", "spor", "kulubu", "club", "calcio",
  "the", "de", "a.s", "a.ş", "1907", "1905", "1903",
]);

/** "Fenerbahçe SK" → "fenerbahce" ; "Başakşehir FK" → "basaksehir" */
export function normalizeTeam(name: string): string {
  return name
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP_WORDS.has(t))
    .join(" ")
    .trim();
}

/** Sık kullanılan Türkçe/kısa adların API'deki karşılıkları. */
const ALIASES: Record<string, string[]> = {
  "galatasaray": ["galatasaray"],
  "fenerbahce": ["fenerbahce"],
  "besiktas": ["besiktas"],
  "trabzonspor": ["trabzonspor", "trabzon"],
  "basaksehir": ["istanbul basaksehir", "basaksehir"],
  "manchester city": ["man city"],
  "manchester united": ["man united", "man utd", "manchester utd"],
  "bayern": ["bayern munich", "bayern munchen"],
  "inter": ["inter milan", "internazionale"],
  "psg": ["paris saint germain", "paris sg"],
  "atletico": ["atletico madrid"],
  "tottenham": ["tottenham hotspur", "spurs"],
  "wolves": ["wolverhampton wanderers"],
  "gaziantep": ["gaziantep fk", "gaziantep"],
};

/** 0–1 arası benzerlik puanı. */
export function teamSimilarity(a: string, b: string): number {
  const na = normalizeTeam(a);
  const nb = normalizeTeam(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  for (const [k, vals] of Object.entries(ALIASES)) {
    const set = [k, ...vals];
    if (set.includes(na) && set.some((v) => nb === v || nb.startsWith(v + " ") || nb.endsWith(" " + v))) return 0.95;
    if (set.includes(nb) && set.some((v) => na === v || na.startsWith(v + " ") || na.endsWith(" " + v))) return 0.95;
  }
  if (na.includes(nb) || nb.includes(na)) return 0.85;
  const ta = new Set(na.split(" "));
  const tb = new Set(nb.split(" "));
  let inter = 0;
  for (const t of ta) if (tb.has(t) || [...tb].some((x) => x.length >= 5 && t.length >= 5 && (x.startsWith(t) || t.startsWith(x)))) inter++;
  return inter / Math.max(ta.size, tb.size);
}

export const TEAM_MATCH_THRESHOLD = 0.6;
