import { NextRequest, NextResponse } from "next/server";
import { hasAuthenticatedUser } from "@/lib/api-auth";
import { DATABASE_ID, Query, tablesDB, unwrapRow } from "@/lib/appwrite-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const MODEL_VERSION = "informed-buy-v1";

async function rows(tableId: string, queries: string[] = [], apiKey?: string) {
  return tablesDB(apiKey).listRows({ databaseId: DATABASE_ID, tableId, queries });
}

export async function GET(request: NextRequest) {
  if (!(await hasAuthenticatedUser(request))) return NextResponse.json({ error: "Session expirée. Reconnectez-vous." }, { status: 401 });
  try {
    const apiKey = request.headers.get("x-appwrite-key") || undefined;
    const db = tablesDB(apiKey), since24h = new Date(Date.now() - 86400000).toISOString();
    const [markets, trades, wallets, alerts, scored, pending, recentScans, scans24h] = await Promise.all([
      db.listRows({ databaseId: DATABASE_ID, tableId: "markets", queries: [Query.limit(1)] }),
      db.listRows({ databaseId: DATABASE_ID, tableId: "trades", queries: [Query.limit(1)] }),
      db.listRows({ databaseId: DATABASE_ID, tableId: "wallets", queries: [Query.limit(1)] }),
      rows("alerts", [Query.equal("model_version", MODEL_VERSION), Query.greaterThanEqual("score", 50), Query.limit(1000)], apiKey),
      rows("alerts", [Query.equal("model_version", MODEL_VERSION), Query.limit(1000)], apiKey),
      rows("alerts", [Query.isNull("model_version"), Query.limit(1000)], apiKey),
      rows("scans", [Query.orderDesc("started_at"), Query.limit(12)], apiKey),
      rows("scans", [Query.greaterThanEqual("started_at", since24h), Query.limit(1)], apiKey),
    ]);
    const average = (values: number[]) => values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0;
    const scans = recentScans.rows.slice(0, 12).map((raw: any) => {
      const scan: any = unwrapRow(raw);
      let errors: any[] = [];
      try { errors = JSON.parse(scan.errors_json || "[]"); } catch {}
      return { ...scan, id: raw.$id, errors, errorCount: errors.length };
    });
    const lastScan = scans[0] ?? null;
    const scoreRows = scored.rows.map(unwrapRow);
    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      stats: {
        markets: markets.total, trades: trades.total, wallets: wallets.total, alerts: alerts.total, pendingAlerts: pending.total,
        scoredAlerts: scoreRows.length, averageScore: average(scoreRows.map((r: any) => Number(r.score) || 0)),
        averageCoverage: average(scoreRows.map((r: any) => Number(r.coverage) || 0)),
        priorityAlerts: scoreRows.filter((r: any) => Number(r.score) >= 90).length, scans24h: scans24h.total,
      },
      lastScan, lastScanAgeMinutes: lastScan?.started_at ? Math.max(0, Math.round((Date.now() - Date.parse(lastScan.started_at)) / 60000)) : null,
      recentScans: scans,
    });
  } catch (error) {
    console.error("[api/monitoring] Appwrite read failed", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Impossible de charger le monitoring." }, { status: 500 });
  }
}
