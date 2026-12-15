import { NextRequest } from "next/server";
import { assertConfigured } from "@/lib/agents";
import { verifyPending } from "@/lib/trackRecord";
import { verifyPendingUpsets } from "@/lib/upsetStore";

/** Tam analizler + Sürpriz Motoru tahminleri birlikte doğrulanır. */
async function verifyAll(limit: number) {
  const [a, u] = await Promise.all([
    verifyPending(limit).catch((e) => ({ checked: 0, found: 0, remaining: 0, log: [`⚠️ ${e instanceof Error ? e.message : e}`] })),
    verifyPendingUpsets(limit).catch((e) => ({ checked: 0, found: 0, remaining: 0, log: [`⚠️ Sürpriz: ${e instanceof Error ? e.message : e}`] })),
  ]);
  return {
    checked: a.checked + u.checked,
    found: a.found + u.found,
    remaining: a.remaining + u.remaining,
    log: [...a.log, ...u.log],
  };
}

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** ✅ Sonuç Doğrulama Ajanı: oynanmış maçların gerçek skorlarını bulup tahminleri puanlar. */
export async function POST(req: NextRequest) {
  try {
    assertConfigured();
    let limit = 6;
    try {
      const b = await req.json();
      if (typeof b?.limit === "number") limit = Math.max(1, Math.min(10, b.limit));
    } catch {}
    return Response.json(await verifyAll(limit));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Hata" }, { status: 500 });
  }
}

// Vercel Cron için (GET)
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Yetkisiz" }, { status: 401 });
  }
  try {
    assertConfigured();
    return Response.json(await verifyAll(6));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Hata" }, { status: 500 });
  }
}
