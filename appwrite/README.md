# Appwrite Education migration

This branch is the isolated Appwrite migration target. It is deployed independently; `main`, Supabase, and Vercel remain untouched.

## Appwrite target

- Organization: GitHub Student Organization (Education offer)
- Project ID: `polymarket-radar-edu`
- Region: Frankfurt (`fra`)
- Endpoint: `https://fra.cloud.appwrite.io/v1`
- TablesDB database: `polymarket_radar`
- Site: `polymarket-radar-web` — live, Next.js SSR
- Public Site host: `https://6b0c7c6200910a9d4b0b.appwrite.network`
- Function: `polymarket-radar-scanner` — Node 22, live, 60-minute interval
- Education access currently reported until 2027-05-29

## TablesDB

Eleven tables are provisioned: `markets`, `wallets`, `trades`, `alerts`, `scans`, `checkpoints`, `app_settings`, `informed_buy_candidate_queue`, `telegram_connections`, `telegram_link_codes`, and `telegram_notification_deliveries`.

Indexes cover condition IDs, wallet addresses, trade IDs, trade lookups, alert deduplication/dashboard filters, scan history, candidate queue scheduling, and Telegram lookups. The singleton settings row was seeded with the application's defaults, including `min_usd=500` and `max_price=0.2`.

## Initial data rebuild

The first successful ingestion run populated:
- 20 active markets
- 86 public trades
- 63 wallets
- 5 successful scan records
- 0 alerts and 0 queued candidates

The zero alert count is expected with the current thresholds: none of the ingested BUY fills met both `min_usd >= 500` and `price <= 0.20`. The scanner does not fabricate alerts or lower thresholds automatically.

The scanner runs every 60 minutes and fetches a bounded set of active markets and recent trades from Polymarket Gamma/Data APIs. It deduplicates trades and wallet rows, groups eligible BUYs into candidate events, and applies the ported informed-buy V1 scoring engine when candidates exist. Historical user and market baselines are fetched with cursor pagination; incomplete histories are not treated as complete scoring evidence.

## Code migrated on this branch

- Replaced browser Supabase Auth calls with Appwrite Account email/password sessions and JWTs.
- Added first-account registration to the login screen.
- Ported alerts, monitoring, export, settings, and Telegram link/webhook API routes to TablesDB.
- Added server-side Appwrite SDK wrapper and row-data normalization for TablesDB response objects.
- Added Node 22 scanner Function with bounded Polymarket ingestion, candidate grouping, historical baselines, and informed-buy scoring.
- Added a GitHub Actions TypeScript/build validation workflow.

## Remaining end-to-end checks

1. Open the live Site and create your own Appwrite account using the sign-up toggle on the login screen.
2. Confirm dashboard, monitoring, settings and export endpoints work while authenticated.
3. Add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` as Site secrets, configure the Telegram webhook URL, and test a fresh link code. Telegram notifications from newly scored alerts still need their delivery worker.
4. Review the first hourly scans and the alert candidate thresholds against actual signal volume.
5. Keep the pull request in draft until these checks pass. Do not merge until the full end-to-end test is complete.

## Secrets and permissions

A server-only project API key is configured as the secret `APPWRITE_API_KEY` on both the Site and Function. It is never exposed via a `NEXT_PUBLIC_` variable or committed to GitHub. Its scopes cover only the user and TablesDB operations needed by the app.

## Data reconstruction policy

Historical Supabase contents are not copied. Public Polymarket data is rebuilt from Gamma/Data APIs; private accounts, saved settings from Supabase, old alerts and Telegram account links are not recoverable from the public feeds. Users must create new Appwrite accounts and reconnect Telegram.

Supabase and Vercel have not been modified. Do not delete or disable either old service until Appwrite authentication, ingestion, scoring, dashboard, monitoring, export, and Telegram have all passed end-to-end tests.
