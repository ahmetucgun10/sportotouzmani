/**
 * Centralized, resilient environment variable helpers.
 * Never hardcodes secrets — only reads from `process.env`, strips accidental
 * quotes/whitespace, and supports common naming typos users often make in
 * hosting dashboards (e.g. OPEN_AI_KEY, TAVILY_KEY).
 */

function cleanEnvValue(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/^["']+|["']+$/g, "").trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function getOpenAIApiKey(): string | undefined {
  const candidates = [
    process.env.OPENAI_API_KEY,
    process.env.OPEN_AI_KEY,
    process.env["OPENAİ_API_KEY"],
    process.env.OPENAI_KEY,
  ];
  for (const val of candidates) {
    const cleaned = cleanEnvValue(val);
    if (cleaned) return cleaned;
  }
  return undefined;
}

export function getTavilyApiKey(): string | undefined {
  const candidates = [
    process.env.TAVILY_API_KEY,
    process.env.TAVILY_KEY,
    process.env.TAVILY_API,
    process.env["TAVİLY_API_KEY"],
  ];
  for (const val of candidates) {
    const cleaned = cleanEnvValue(val);
    if (cleaned) return cleaned;
  }
  return undefined;
}

function firstEnv(names: string[]): string | undefined {
  for (const n of names) {
    const cleaned = cleanEnvValue(process.env[n]);
    if (cleaned) return cleaned;
  }
  return undefined;
}

/** The Odds API (https://the-odds-api.com) — gerçek bahis oranları. OPSİYONEL. */
export function getOddsApiKey(): string | undefined {
  return firstEnv(["ODDS_API_KEY", "THE_ODDS_API_KEY", "ODDSAPI_KEY"]);
}

/** API-Football (https://www.api-football.com) — istatistik, puan durumu, sakatlık, H2H. OPSİYONEL. */
export function getApiFootballKey(): string | undefined {
  return firstEnv(["API_FOOTBALL_KEY", "APIFOOTBALL_KEY", "API_SPORTS_KEY", "APISPORTS_KEY"]);
}

/** Final kararı veren Tahmin Komutanı için daha güçlü model (varsayılan gpt-4.1). */
export function getCommanderModel(): string {
  return firstEnv(["OPENAI_COMMANDER_MODEL", "COMMANDER_MODEL"]) || "gpt-4.1";
}
