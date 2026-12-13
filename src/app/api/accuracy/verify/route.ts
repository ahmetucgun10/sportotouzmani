import { NextRequest } from "next/server";
import { assertConfigured } from "@/lib/agents";
import { verifyPending } from "@/lib/trackRecord";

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
    return Response.json(await verifyPending(limit));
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
    return Response.json(await verifyPending(6));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Hata" }, { status: 500 });
  }
}
