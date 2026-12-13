import { hasDatabase } from "@/db";
import { accuracyReport } from "@/lib/trackRecord";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!hasDatabase) return Response.json({ noDatabase: true, version: APP_VERSION });
  try {
    return Response.json({ version: APP_VERSION, ...(await accuracyReport()) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Hata" }, { status: 500 });
  }
}
