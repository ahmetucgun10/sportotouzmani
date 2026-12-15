import { upsetReport } from "@/lib/upsetStore";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";

/** 🧨 Sürpriz Motoru performans raporu */
export async function GET() {
  try {
    return Response.json({ version: APP_VERSION, ...(await upsetReport()) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Rapor alınamadı" }, { status: 500 });
  }
}
