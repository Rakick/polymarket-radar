# Appwrite Education migration

This branch prepares the Appwrite Cloud migration target. It does not replace the current production deployment yet.

## Target project

- Organization: GitHub Student Organization (Appwrite Education)
- Project ID: `polymarket-radar-edu`
- Region: `fra` (Frankfurt)
- TablesDB database: `polymarket_radar`
- Endpoint: `https://fra.cloud.appwrite.io/v1`
- Education access expiry currently reported by Appwrite: 2027-05-29

## Provisioned TablesDB tables

| Table | Purpose | Stable row ID |
|---|---|---|
| `markets` | Polymarket Gamma market metadata | market ID |
| `wallets` | Wallet identity and first-seen metadata | lowercase wallet address |
| `trades` | Normalized Polymarket trades | trade hash |
| `alerts` | Unified informed-buy alerts and scoring metadata | generated ID; unique dedupe_key |
| `scans` | Scanner execution history | generated ID |
| `checkpoints` | Scanner cursors/checkpoints | checkpoint key |
| `app_settings` | Application settings | `singleton` |
| `informed_buy_candidate_queue` | Candidate queue for informed-buy scoring | generated ID; unique dedupe_key |
| `telegram_connections` | Telegram account links | Appwrite user ID |
| `telegram_link_codes` | One-time Telegram linking codes | code hash |
| `telegram_notification_deliveries` | Telegram delivery attempts | generated ID; unique alert_id + chat_id |

Indexes were created for market condition IDs, trade wallet/market/time lookups, alert deduplication and scoring, scanner history, candidate queue scheduling, and Telegram lookups.

## Initial settings

The singleton settings row was seeded from the application defaults in `src/lib/types.ts`:

- min_usd: 500
- max_price: 0.2
- max_price_inclusive: true
- account_age_days: 7
- group_window_minutes: 30
- categories: politics, geopolitics, tech, economy
- scan_overlap_seconds: 300
- retention_months: 12
- weights: adjusted_amount 30, wallet_anomaly 25, wallet_age 12, concentration 8, repetition 15, coordination 10

This resolves the prior mismatch where the Edge Function had a different min_usd fallback (10000). The persisted settings row is now the intended source of truth.

## Environment variables to configure on the server / Appwrite Site

```dotenv
NEXT_PUBLIC_APPWRITE_ENDPOINT=https://fra.cloud.appwrite.io/v1
NEXT_PUBLIC_APPWRITE_PROJECT_ID=polymarket-radar-edu
APPWRITE_DATABASE_ID=polymarket_radar
APPWRITE_API_KEY=<server-only key with users.read/users.write, tables.read/tables.write, rows.read/rows.write>
CRON_SECRET=<long random secret>
TELEGRAM_BOT_TOKEN=<optional>
TELEGRAM_WEBHOOK_SECRET=<optional>
```

Never expose `APPWRITE_API_KEY`, `CRON_SECRET`, or Telegram secrets via a `NEXT_PUBLIC_` variable. The Appwrite API key should be stored as a secret project variable after it is created/revealed in the Appwrite Console.

## Migration status

### Completed
- Created the Appwrite Education target project in Frankfurt.
- Created the TablesDB database and 11 core/Telegram tables.
- Created the initial indexes and singleton settings row.
- Kept the existing Supabase and Vercel projects untouched.

### Not yet completed
- The current Next.js app still imports Supabase; the client/server auth and all API routes must be ported to Appwrite.
- The 56 KB Supabase Edge Function has not yet been ported to an Appwrite Function / Node runtime. It must use TablesDB row operations, bounded batches, idempotent upserts, and checkpoints.
- No market/trade rows have been ingested yet. The historical Supabase contents are not being copied; the public Polymarket Gamma/Data APIs will be used to rebuild fresh data.
- The Telegram API routes still need to be adapted to Appwrite Auth and TablesDB.
- The Appwrite Site, scanner Function, environment secrets, build, and end-to-end checks remain to be deployed.
- Important scheduling constraint: Appwrite reports Education interval minimum = 60 minutes and cron scheduling disabled. The former 30-second Supabase cadence cannot be reproduced natively. The proposed workaround is a GitHub Actions scheduled workflow (5-minute cadence) that invokes an on-demand Appwrite scanner Function; this must be validated before enabling production ingestion.
- Confirm the Education organization is fully activated in the Appwrite Console before production deployment. Its account API currently reports organization status `draft`, despite returning the GitHub Student Pack plan metadata.

## Rebuild policy

1. Fetch active markets from Polymarket Gamma API.
2. Store market metadata by market ID / condition ID.
3. Fetch recent trades from Polymarket Data API in bounded pages.
4. Normalize and deduplicate trades by deterministic trade ID.
5. Update wallet first-seen metadata.
6. Re-run the current informed-buy scoring logic and persist alerts.
7. Record scanner checkpoints and scan telemetry.
8. Keep historical retention bounded; do not reproduce the former 30-second cron cadence by default.

No Supabase or Vercel resources should be deleted or modified until the Appwrite deployment passes authentication, ingestion, dashboard, monitoring, export, and Telegram tests.
