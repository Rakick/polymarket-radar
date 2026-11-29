# Appwrite Education migration

This branch is an isolated migration target. It does not replace the current production deployment.

## Appwrite target

- Organization: GitHub Student Organization (Education offer)
- Project ID: `polymarket-radar-edu`
- Region: Frankfurt (`fra`)
- Endpoint: `https://fra.cloud.appwrite.io/v1`
- TablesDB database: `polymarket_radar`
- Site: `polymarket-radar-web` (created; no deployment yet)
- Function: `polymarket-radar-scanner` (Node 22 deployment built successfully)
- Education access currently reported until 2027-05-29

## TablesDB

Eleven tables have been created: `markets`, `wallets`, `trades`, `alerts`, `scans`, `checkpoints`, `app_settings`, `informed_buy_candidate_queue`, `telegram_connections`, `telegram_link_codes`, and `telegram_notification_deliveries`.

Indexes cover condition IDs, wallet addresses, trade IDs, trade lookups, alert deduplication/dashboard filters, scan history, candidate queue scheduling, and Telegram lookups. The singleton settings row was seeded with the application's defaults, including `min_usd=500`.

The database is currently schema-only apart from this settings row. No Polymarket rows have been successfully ingested yet.

## Code migrated on this branch

- Replaced browser Supabase Auth calls with Appwrite Account sessions and JWTs.
- Added first-account registration to the login screen.
- Ported alerts, monitoring, export, settings, and Telegram link/webhook API routes to TablesDB.
- Added the server-side Appwrite SDK wrapper.
- Added a Node 22 scanner Function package and deployed it to Appwrite. It fetches Gamma markets, recent Data API trades, wallet metadata, and queues potential BUY candidates.
- Added a GitHub Actions TypeScript/build validation workflow.

The scoring engine has **not** yet been ported into the scanner. The new function deliberately queues candidates rather than inventing alert scores. It must still be extended to fetch complete historical baselines and apply the existing `calculateInformedScore` logic before creating alerts.

## Current deployment blockers

### 1. Server API key must be supplied

The scanner execution failed because it has no server API key. A secret placeholder variable named `APPWRITE_API_KEY` exists on both the Function and Site.

In the Appwrite Console, create a new project API key with these scopes:
- `databases.read`
- `tables.read`
- `rows.read`
- `rows.write`

Copy the key when Appwrite shows it, then replace the secret value of `APPWRITE_API_KEY` in:
- Functions → Polymarket Radar Scanner → Settings → Variables
- Sites → Polymarket Radar Web → Settings → Variables

Do not put the key in a `NEXT_PUBLIC_` variable or commit it to GitHub. The key created during the initial automated setup is intentionally not exposed in this repository.

The Function interval is currently disabled (0) to prevent repeated failed executions. After setting the key, run one manual execution and verify that rows are created; then set the interval to 60 minutes.

### 2. Connect GitHub to Appwrite Sites

The Education organization currently has no Appwrite VCS installation. In Appwrite Console, connect the GitHub App and authorize repository `Rakick/polymarket-radar`. Then configure the existing Site `polymarket-radar-web` to deploy branch `migration/appwrite-education`, root directory `/`, framework Next.js, adapter SSR, Node 22, install command `npm install`, and build command `npm run build`.

Site variables already created:
- `NEXT_PUBLIC_APPWRITE_ENDPOINT`
- `NEXT_PUBLIC_APPWRITE_PROJECT_ID`
- `APPWRITE_DATABASE_ID`
- secret `APPWRITE_API_KEY` (replace placeholder)

### 3. Confirm Education organization activation

The organization API still reports status `draft`, even though the GitHub Student Pack plan metadata is present. Confirm in Appwrite Console that the Education organization and its project are fully active before production.

## Scanner behavior and scheduling

Appwrite Education interval scheduling is configured in minutes; this Function supports a 60-minute interval. The former Supabase 30-second cron is intentionally not reproduced. The current scanner fetches a bounded market batch and recent trades, deduplicates trades by deterministic IDs, stores wallet metadata, and adds BUY candidates to the queue. It does not yet create scored alerts or send Telegram notifications.

## Data reconstruction policy

1. Rebuild active market metadata from Polymarket Gamma API.
2. Ingest recent public trades from Polymarket Data API in bounded batches.
3. Deduplicate rows and persist wallet first-seen metadata.
4. Fetch sufficient historical user/market data for the existing informed-buy scoring model.
5. Apply `calculateInformedScore` and persist only fully evaluated alerts.
6. Reconnect Telegram users after Appwrite registration.

Historical Supabase data is not copied. Supabase and Vercel have not been modified. Do not delete or disable either old service until Appwrite authentication, ingestion, scoring, dashboard, monitoring, export, and Telegram have all passed end-to-end tests.
