# Appwrite scanner Function

Node 22 Appwrite Function. It fetches active markets from Polymarket Gamma and recent public trades from the Polymarket Data API, deduplicates rows, tracks wallet first-seen activity, groups qualifying BUY fills, and applies the ported informed-buy V1 scoring engine.

The scorer fetches historical user and market trades with cursor pagination. It only treats account-age, concentration, comparable-size and simultaneity evidence as available when the relevant history is complete. A candidate is not scored as a high-confidence alert from a partial history.

Runtime environment:
- `APPWRITE_FUNCTION_API_ENDPOINT` and `APPWRITE_FUNCTION_PROJECT_ID` (provided by Appwrite)
- `APPWRITE_API_KEY` (server-only secret with TablesDB row/table read/write scopes)
- `APPWRITE_DATABASE_ID=polymarket_radar`
- `SCAN_MARKET_LIMIT=20`
- `SCAN_TRADES_PER_MARKET=25`
- `SCAN_WINDOW_HOURS=24`
- optional `SCAN_SCORE_QUEUE_LIMIT=1`

The Function is live with a 60-minute interval. It does not call Supabase or Vercel. Alert notifications through Telegram still require a separate delivery stage and bot secrets.
