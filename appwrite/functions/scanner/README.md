# Appwrite scanner Function

Node 22 Appwrite Function. It fetches active markets from Polymarket Gamma, ingests recent public trades from the Polymarket Data API, deduplicates rows, tracks wallets, and puts eligible BUYs into the candidate queue.

The initial port intentionally does **not** emit scored alerts: the original scoring engine requires historical user/market baselines and must be ported with its completeness checks before a candidate can become an alert. Pending candidates are retained for that next stage.

Runtime environment:
- `APPWRITE_FUNCTION_API_ENDPOINT` (provided by Appwrite)
- `APPWRITE_FUNCTION_PROJECT_ID` (provided by Appwrite)
- `APPWRITE_FUNCTION_API_KEY` (provided by Appwrite execution scopes)
- `APPWRITE_DATABASE_ID=polymarket_radar`
- optional `SCAN_MARKET_LIMIT=12`
- optional `SCAN_TRADES_PER_MARKET=25`
- optional `SCAN_WINDOW_HOURS=6`

Function uses 60-minute interval scheduling (minimum available in this Education organization). It does not call Supabase or Vercel.
