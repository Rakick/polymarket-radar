import { Client, TablesDB, ID } from "node-appwrite";
import { createHash } from "node:crypto";

const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT || "https://fra.cloud.appwrite.io/v1";
const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID || process.env.APPWRITE_PROJECT_ID;
const functionJwt = process.env.APPWRITE_FUNCTION_JWT;
const apiKey = process.env.APPWRITE_API_KEY || process.env.APPWRITE_FUNCTION_API_KEY;
const databaseId = process.env.APPWRITE_DATABASE_ID || "polymarket_radar";
const categoriesDefault = ["politics", "geopolitics", "tech", "economy"];
const maxMarkets = Number(process.env.SCAN_MARKET_LIMIT || 12);
const maxTradesPerMarket = Number(process.env.SCAN_TRADES_PER_MARKET || 25);
const windowMs = Number(process.env.SCAN_WINDOW_HOURS || 6) * 60 * 60 * 1000;

if (!projectId || (!functionJwt && !apiKey)) throw new Error("Missing Appwrite function credentials.");
const client = new Client().setEndpoint(endpoint).setProject(projectId);
if (functionJwt) client.setJWT(functionJwt); else client.setKey(apiKey);
const db = new TablesDB(client);
const now = () => new Date().toISOString();
const hash = (value) => createHash("sha256").update(String(value)).digest("hex").slice(0, 32);
const parseArray = (value) => { try { const x = JSON.parse(value || "[]"); return Array.isArray(x) ? x : []; } catch { return []; } };

async function fetchJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("HTTP " + response.status + " for " + url);
  return response.json();
}
async function getSettings() {
  try {
    const row = await db.getRow({ databaseId, tableId: "app_settings", rowId: "singleton" });
    return { ...JSON.parse(row.data_json || "{}") };
  } catch { return {}; }
}
async function upsert(tableId, rowId, data) {
  try { return await db.updateRow({ databaseId, tableId, rowId, data }); }
  catch { return await db.createRow({ databaseId, tableId, rowId, data }); }
}
async function rowExists(tableId, rowId) {
  try { await db.getRow({ databaseId, tableId, rowId }); return true; } catch { return false; }
}

async function collectMarkets(categories) {
  const collected = [], seen = new Set(), errors = [];
  for (const category of categories) {
    if (collected.length >= maxMarkets) break;
    try {
      const tag = await fetchJson("https://gamma-api.polymarket.com/tags/slug/" + encodeURIComponent(category));
      if (!tag?.id) continue;
      const batch = await fetchJson("https://gamma-api.polymarket.com/markets?tag_id=" + encodeURIComponent(String(tag.id)) + "&active=true&closed=false&order=volumeNum&ascending=false&limit=50&offset=0");
      for (const market of batch) {
        const condition = String(market.conditionId || "");
        if (!market.id || !condition || seen.has(condition) || market.closed !== false || market.active === false) continue;
        if (market.endDate && Date.parse(market.endDate) <= Date.now()) continue;
        seen.add(condition);
        collected.push({ ...market, radarCategory: category });
        if (collected.length >= maxMarkets) break;
      }
    } catch (error) { errors.push(category + ": " + (error?.message || String(error))); }
  }
  return { markets: collected, errors };
}

async function ingestMarket(market) {
  const rowId = String(market.id);
  const liquidity = Number(market.liquidityNum ?? market.liquidity);
  const volume = Number(market.volumeNum ?? market.volume);
  const outcomes = parseArray(market.outcomes);
  const prices = parseArray(market.outcomePrices).map(Number);
  await upsert("markets", rowId, {
    condition_id: String(market.conditionId), slug: String(market.slug || rowId),
    question: String(market.question || "Untitled market"),
    url: String(market.url || "https://polymarket.com/market/" + market.slug),
    category: market.radarCategory, end_date: market.endDate || null,
    liquidity: Number.isFinite(liquidity) ? liquidity : null,
    volume: Number.isFinite(volume) ? volume : null,
    closed: Boolean(market.closed), accepting_orders: Boolean(market.acceptingOrders),
    outcomes_json: JSON.stringify(outcomes), outcome_prices_json: JSON.stringify(prices), updated_at: now(),
  });
}

async function ingestTrades(market, settings, counts) {
  const url = "https://data-api.polymarket.com/v2/trades?condition=" + encodeURIComponent(String(market.conditionId)) + "&limit=100&taker_only=true";
  const payload = await fetchJson(url);
  const rows = Array.isArray(payload) ? payload : Array.isArray(payload.data) ? payload.data : [];
  counts.tradesFetched += rows.length;
  const cutoff = Date.now() - windowMs;
  for (const trade of rows.slice(0, maxTradesPerMarket)) {
    const timestamp = Number(trade.timestamp);
    const wallet = String(trade.proxy_wallet || "").toLowerCase();
    const tx = String(trade.transaction_hash || "");
    const condition = String(trade.condition_id || market.conditionId);
    const price = Number(trade.price), size = Number(trade.size);
    if (!wallet || !tx || !Number.isFinite(timestamp) || timestamp * 1000 < cutoff || !Number.isFinite(price) || !Number.isFinite(size) || price <= 0 || size <= 0) continue;
    const side = String(trade.side || "").toUpperCase() === "BUY" ? "BUY" : "SELL";
    const tradeKey = hash([tx, wallet, trade.token_id || "", side, size, price, timestamp].join("|"));
    if (await rowExists("trades", tradeKey)) continue;
    const usd = Math.round(price * size * 100) / 100;
    const tradedAt = new Date(timestamp * 1000).toISOString();
    await upsert("wallets", hash(wallet), {
      address: wallet, pseudonym: trade.pseudonym || trade.name || null,
      first_seen_at: tradedAt, first_platform_activity_at: tradedAt, updated_at: now(),
    });
    await db.createRow({ databaseId, tableId: "trades", rowId: tradeKey, data: {
      trade_id: tradeKey, transaction_hash: tx, wallet,
      pseudonym: trade.pseudonym || trade.name || null, market_id: String(market.id),
      condition_id: condition, token_id: trade.token_id ? String(trade.token_id) : null,
      side, outcome: trade.outcome ? String(trade.outcome) : null,
      price, size, usd_amount: usd, traded_at: tradedAt, created_at: now(),
    }});
    counts.tradesNew++;
    if (side === "BUY" && usd >= Number(settings.min_usd ?? 500) && price <= Number(settings.max_price ?? 0.2)) {
      const dedupe = hash([wallet, condition, trade.outcome || "", Math.floor(timestamp / 1800)].join("|"));
      if (!(await rowExists("informed_buy_candidate_queue", dedupe))) {
        await db.createRow({ databaseId, tableId: "informed_buy_candidate_queue", rowId: dedupe, data: {
          dedupe_key: dedupe, candidate_json: JSON.stringify({ trade_id: tradeKey, wallet, market_id: String(market.id), condition_id: condition, outcome: trade.outcome || null, usd_amount: usd, price, traded_at: tradedAt }),
          status: "pending", attempts: 0, next_attempt_at: now(), created_at: now(), updated_at: now(),
        }});
      }
    }
  }
}

export default async ({ req, res, log, error }) => {
  const started = now();
  const scanId = ID.unique();
  const counts = { marketsScanned: 0, tradesFetched: 0, tradesNew: 0, alertsCreated: 0 };
  const errors = [];
  try {
    const settings = await getSettings();
    const categories = Array.isArray(settings.categories) && settings.categories.length ? settings.categories : categoriesDefault;
    const result = await collectMarkets(categories);
    errors.push(...result.errors);
    for (const market of result.markets) {
      try {
        await ingestMarket(market);
        counts.marketsScanned++;
        await ingestTrades(market, settings, counts);
      } catch (e) { errors.push("Market " + market.id + ": " + (e?.message || String(e))); }
    }
    await db.createRow({ databaseId, tableId: "scans", rowId: scanId, data: {
      started_at: started, finished_at: now(), status: errors.length ? "partial" : "success",
      markets_scanned: counts.marketsScanned, trades_fetched: counts.tradesFetched,
      trades_new: counts.tradesNew, alerts_created: 0,
      errors_json: JSON.stringify(errors.slice(0, 100)),
      details_json: JSON.stringify({ categories, maxMarkets, maxTradesPerMarket, scoring: "queued_for_followup" }),
    }});
    log("Polymarket Radar scan complete: " + JSON.stringify(counts));
    return res.json({ ok: true, scanId, ...counts, errors: errors.slice(0, 20) });
  } catch (e) {
    error(e?.stack || e);
    try {
      await db.createRow({ databaseId, tableId: "scans", rowId: scanId, data: {
        started_at: started, finished_at: now(), status: "failed",
        markets_scanned: counts.marketsScanned, trades_fetched: counts.tradesFetched,
        trades_new: counts.tradesNew, alerts_created: 0,
        errors_json: JSON.stringify([e?.message || String(e)]), details_json: "{}",
      }});
    } catch {}
    return res.json({ ok: false, error: e?.message || String(e) }, 500);
  }
};
