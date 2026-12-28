import { NextRequest, NextResponse } from "next/server";
import { hasAuthenticatedUser } from "@/lib/api-auth";
import { DATABASE_ID, Query, tablesDB } from "@/lib/appwrite-server";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const MODEL_VERSION = "informed-buy-v1";
const parse = (value: unknown) => { try { const parsed = JSON.parse(String(value ?? "[]")); return Array.isArray(parsed) ? parsed : []; } catch { return []; } };
export async function GET(request: NextRequest) {
  if (!(await hasAuthenticatedUser(request))) return NextResponse.json({ error: "Session expirée. Reconnectez-vous." }, { status: 401 });
  try {
    const db = tablesDB(request.headers.get("x-appwrite-key") || undefined);
    const result = await db.listRows({ databaseId: DATABASE_ID, tableId: "alerts", queries: [
      Query.equal("model_version", MODEL_VERSION), Query.greaterThanEqual("score", 50),
      Query.greaterThanEqual("total_usd", 1000), Query.orderDesc("score"), Query.orderDesc("first_trade_at"), Query.limit(500),
    ]});
    const alerts = result.rows.map((row: any) => { const data = row.data ?? row; return { ...data, id: row.$id, factors: parse(data.factors_json), missing_data: parse(data.missing_data_json), trade_ids: parse(data.trade_ids_json), conditions: parse(data.conditions_json) }; });
    const marketIds = [...new Set(alerts.map((a: any) => a.market_id).filter(Boolean))] as string[];
    const tradeIds = [...new Set(alerts.flatMap((a: any) => a.trade_ids))].slice(0, 10000) as string[];
    const [marketRows, tradeRows] = await Promise.all([
      Promise.all(marketIds.map(async id => { try { return await db.getRow({databaseId:DATABASE_ID,tableId:"markets",rowId:id}); } catch { return null; } })),
      Promise.all(tradeIds.map(async id => { try { return await db.getRow({databaseId:DATABASE_ID,tableId:"trades",rowId:id}); } catch { return null; } })),
    ]);
    const markets = new Map(marketRows.filter(Boolean).map((m:any) => { const data=m.data??m; return [m.$id, {...data, outcomes:parse(data.outcomes_json), outcome_prices:parse(data.outcome_prices_json)}]; }));
    const trades = new Map(tradeRows.filter(Boolean).map((t:any) => { const data=t.data??t; return [data.trade_id || t.$id, data]; }));
    const enriched = alerts.map((alert:any) => {
      const alertTrades = alert.trade_ids.map((id:string) => trades.get(id)).filter(Boolean);
      const market:any = markets.get(alert.market_id) ?? null;
      const outcome = alert.outcome ?? alertTrades.find((t:any) => t.outcome)?.outcome ?? null;
      let resolved: boolean | null = null;
      if (market?.closed && Array.isArray(market.outcomes) && Array.isArray(market.outcome_prices)) {
        const index = market.outcomes.findIndex((v:any) => String(v).toLowerCase() === String(outcome ?? "").toLowerCase());
        const price = index >= 0 ? Number(market.outcome_prices[index]) : NaN;
        if (price >= .99) resolved = true; else if (price <= .01) resolved = false;
      }
      return { ...alert, side:"BUY", outcome, market, result:resolved, trades:alertTrades };
    });
    return NextResponse.json({ alerts:enriched, total:enriched.length, generatedAt:new Date().toISOString() });
  } catch (error) {
    console.error("[api/alerts] Appwrite read failed", error);
    return NextResponse.json({ error:error instanceof Error?error.message:"Impossible de charger les alertes." }, { status:500 });
  }
}