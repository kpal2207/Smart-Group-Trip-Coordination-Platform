# ConvoySync production-readiness report

Branch: `feature/production-readiness` · Report date: 2026-12-02 · Status: **implemented and verified locally; not verified on Supabase, Render or Vercel; nothing committed, pushed or deployed.**

## 1. Verification status

| Area | Locally verified | Production verified |
|---|---|---|
| Backend API, authorization, storage logic, rate limits | Yes (pytest, SQLite) | No |
| Database security: RLS, grants, Realtime policies, triggers, migrations up/down | Yes, on a disposable local PostgreSQL 18 with Supabase stand-ins | No — needs a development Supabase project |
| Frontend logic, components, build | Yes | No |
| User journeys in a real browser | Yes (Playwright, real API, emulated Supabase Auth) | No |
| Supabase Auth, Realtime delivery, Storage bucket | Database side and client code only | No |
| Render/Vercel configuration | Documented | No (dashboard settings unchanged) |

## 2. Bugs and security issues — discovered and status

### Phase 1 (earlier)

| # | Severity | Issue | Status |
|---|---|---|---|
| 1 | Critical | Convoy GPS used public Realtime channels: anyone with the public key could read or inject live locations. | Fixed; Postgres-tested |
| 2 | Critical | Migrations alone left tables readable/writable through the Supabase Data API (production relied on an untracked event trigger). | Fixed: migration enables RLS and revokes grants on every table; Postgres-tested |
| 3 | High | The SOS Realtime policy queried RLS-protected tables as the user, so it denied real members. | Fixed with `SECURITY DEFINER` helpers; Postgres-tested |
| 4 | Medium | Trip-lifecycle channel was public (anyone could fake "trip ended"). | Fixed |
| 5 | Medium | Notifications were in the Realtime publication without a policy. | Fixed (own-rows policy) |
| 6 | Medium | Uploads trusted the file extension (HTML renamed `.png` accepted). | Fixed (signature check) |

### Phase 1 residual risks (second round)

| # | Severity | Issue | Status |
|---|---|---|---|
| 7 | High | A member could broadcast convoy pings claiming another member's identity. | Fixed: browsers can only receive; the backend publishes with `realtime.send()` from the verified request |
| 8 | High | A removed member's open Realtime subscription kept receiving GPS. | Fixed: per-trip channel epoch changes on removal; old topic receives nothing new |
| 9 | Medium | Trip-lifecycle database-change listener never fired (`trips` not in the publication). | Fixed with server-published `trip_changed` events (no Data API exposure of `trips`) |
| 10 | Medium | Storage objects could be orphaned (failed deletes, cascades, manual deletes). | Fixed: trigger-filled deletion queue + cleanup job |
| 11 | Medium | No per-user upload limit; no telemetry/SOS limits. | Fixed |
| 12 | High | Accounts matched by email only: a second Supabase account with the same email could take over an account (if email confirmation were off), including admin. | Fixed: accounts bound to the Supabase user id (`sub`) on first sign-in |
| 13 | Low | Email matching was case-sensitive (duplicate accounts possible). | Fixed |
| 14 | Medium | `/docs` and `/openapi.json` public in production; no security headers; CORS allowed credentials and every header. | Fixed (docs off when `ENVIRONMENT=production`) |
| 15 | Low | Unhandled errors returned plain 500s without CORS headers (shown as misleading CORS errors). | Fixed: generic JSON 500 with reference code |
| 16 | Low | Concurrent duplicate trip joins caused a 500. | Fixed (409) |

### This round

| # | Severity | Issue | Status |
|---|---|---|---|
| 17 | **High (correctness)** | The expense ledger summed amounts in different currencies and labelled every balance "USD"/"$" (e.g. INR 18,000 shown as $18,000). | Fixed: one ledger currency per trip (set by the first expense), other currencies refused with a clear 409, settlements and balances use the real currency, legacy mixed trips flagged; frontend formats every amount with its currency |
| 18 | Medium | Rate limits lived in each worker's memory (2 workers = double limits; join-code guessing limit weakened). | Fixed: PostgreSQL-backed shared counters, committed independently of the request |
| 19 | Medium | Member roster ran one query per member (N+1). | Fixed (joined load) + regression test |
| 20 | Medium | Database engine had no `pool_pre_ping`/recycle: idle connections dropped by Supabase could fail the next request. | Fixed (pre-ping, recycle 300 s, small pool, connect timeout) |
| 21 | Medium | The root error screen displayed stack traces to users. | Fixed (friendly fallback, details only in console) |
| 22 | Medium | Unknown URLs rendered a blank page. | Fixed (404 page) |
| 23 | Low | Dashboard advertised live location, route monitoring and SOS as "Coming soon" although they exist. | Fixed (dashboard redesigned) |
| 24 | Low | Landing page's final headline was dark text on a dark background (unreadable). | Fixed (landing redesigned) |
| 25 | Low | Destructive actions used native `confirm()`/`alert()`. | Fixed (accessible dialog + toasts) |
| 26 | Low | Notification bell: unlabelled button, mouse-only list items, no Escape. | Fixed |
| 27 | Low | Share-link field without an accessible label. | Fixed |
| 28 | Low | Auth pages used `<h2>` as the page title; sign-in side panel showed fake "live telemetry". | Fixed |

### Realtime broadcast reliability (analysis)

`realtime.send()` inserts into `realtime.messages` inside the same transaction as the data change, so a message exists only if the change commits. A publish failure is isolated in a savepoint (the change still commits) and logged at error level. Missed messages are recovered because every client refetches when its channel (re)subscribes and keeps 30–60 s fallback polling. A separate outbox was therefore not added. Tested: publish failure does not roll back the change (PostgreSQL test); failed requests publish nothing; clients refetch on resubscribe (unit test).

## 3. Frontend transformation

- **Design system** (`src/styles/tokens.css`, `docs/design-system.md`): A + C + D direction — warm paper light theme and graphite dark theme designed separately, deep-teal accent, status palette (live, stale, ghost, SOS), editorial serif for titles, 4 px spacing grid, radii, shadows. All legacy colours (≈ 450 hard-coded values) mapped to tokens; the convoy screen now follows the theme.
- **Components:** app shell (navbar, user menu, mobile bottom navigation, skip link, `<main>`), `ErrorBoundary`, `FeedbackProvider` (confirm dialog + toasts), `BrandMark`, `DestinationArt`, trip tile, hero trip, segmented filter, badges/status dots, empty/loading/skeleton states.
- **Pages:** landing, sign-in/up panel, dashboard, trips list, create trip (live preview), join trip, trip workspace hero + sticky tabs, map-first convoy, expenses dashboard (currency-correct), notifications, 404. Plan, overview, RSVP, bookings, files, lists, collaboration and journal panels adopt the new tokens but keep their existing layouts.
- **Architecture/performance:** route-level code splitting and vendor chunks (app code 603 KB → 152 KB; React, Supabase, maps and TanStack Query cached separately), shared `useMyTrips` hook, server change signals replace fast polling (chat 5 s → 30 s, polls 10 s → 60 s, notes/plan/trip 15 s → 60 s; paused in background tabs).
- **Accessibility/responsiveness:** checked automatically on every page at 1440 px and on a Pixel 7: no horizontal scrolling, one `<main>` and `<h1>`, every control and field named, 44 px tab targets, reduced-motion support.
- **Screenshots:** 102 captures (17 screens × light/dark × desktop/tablet/mobile) in `frontend/test-results/screens/` (git-ignored; regenerate with `SCREENSHOTS=1 npx playwright test e2e/screens.spec.js`).

## 4. Test and build results (final local runs)

| Suite | Command | Result |
|---|---|---|
| Backend (SQLite) | `cd backend && python -m pytest tests/ -q` | **650 passed**, 112 skipped (PostgreSQL-only) |
| Backend + disposable PostgreSQL 18 | `CONVOYSYNC_TEST_POSTGRES_ADMIN_URL=… python -m pytest tests/ -q` | **762 passed, 0 skipped** |
| Frontend unit (node:test) | `npm run test:unit` | **262 passed**, 0 failed |
| Frontend components (Vitest) | `npm run test:components` | **6 passed** |
| Browser (Playwright, Chromium desktop + Pixel 7) | `npx playwright test` | **23 passed**, 1 skipped (phone-only check in the desktop project) — 17 journeys + responsive/accessibility checks |
| Production build | `npm run build` | **Succeeded**; PWA precache generated (24 URLs); no chunk-size warnings |

Not executed, and why:
- Anything against a real Supabase project (Auth, Realtime delivery, Storage bucket, `realtime.send` permissions): no development project available; production must not be used.
- `docker compose` and `alembic` against configured databases: local env files point at production.
- Real-device testing (iOS Safari, Android Chrome) beyond Chromium device emulation.

## 5. Migrations created (none applied to any real database)

| Revision | Purpose | Downgrade |
|---|---|---|
| `e5f6a7b8c9d0` | RLS on all application tables, revoke Data API grants, `app_private` policy helpers, Realtime + row policies | Restores previous SOS policies; keeps RLS on and grants revoked on purpose |
| `f6a7b8c9d0e1` | `trip_files.storage_path/content_type`, one-location check, private `trip-files` bucket | Refuses while files live in Storage |
| `a7b8c9d0e1f2` | `trips.realtime_epoch`; receive-only convoy/SOS/lifecycle policies; `convoy-sim` channel | Restores client-publish policies |
| `b8c9d0e1f2a3` | `storage_deletion_queue` + delete trigger on `trip_files` | Drops trigger and table |
| `a8c3e1f5d7b9` | `users.auth_subject` (unique) + policy helper prefers it; revokes public EXECUTE on `rls_auto_enable()` if present | Restores email-only helper |
| `d0e1f2a3b4c5` | `rate_limit_counters` (RLS on, no grants) | Drops table |

All were tested upgrade → downgrade → upgrade on PostgreSQL; the chain also runs on SQLite. Production is at `d1e2f3a4b5c6`.

After merging `develop` (PRs #79–#83) the full chain is 25 linear revisions: `develop`'s trip-planner migrations, then `f1a2b3c4d5e6` (spending caps, the same file as open PR #84), then the six above. The account-binding migration was renumbered from `c9d0e1f2a3b4` to `a8c3e1f5d7b9` because `develop` already uses `c9d0e1f2a3b4` for lists and collaboration.

## 6. Remaining risks and limitations

1. Realtime checks authorization when a channel is joined: ID-only lifecycle/SOS signals can reach a removed member's already-open connection until reconnect or token expiry (no trip data in them). Live GPS is fully revoked by the epoch.
2. Supabase-side behaviour (`realtime.send` privileges for the backend role, private-channel enforcement, Storage signing with the actual key format) is unverified until tested on a development project.
3. Supabase Auth is emulated in browser tests; Google sign-in and email confirmation are untested.
4. Destination artwork is illustration, not photography.
5. Plan, overview, RSVP, bookings, files, lists, collaboration and journal panels use the new tokens but were not structurally redesigned.
6. Uploads are type- and signature-checked but not malware-scanned.
7. `backend/app/db_bootstrap.py` is out of date with later `users` columns (pre-existing; not used in startup).
8. In-process fallback rate limiting is used only if the shared counters are unavailable (logged at error level).
9. Pre-existing trips with expenses in several currencies show a warning; their totals cannot be netted until re-entered in one currency.
10. CI's new PostgreSQL and Playwright jobs have not yet run on GitHub (they run on the next PR).

## 7. Files changed

**Backend — new:** 6 migrations (above); `app/dependencies/realtime.py`, `app/http_hardening.py`, `app/models/rate_limit.py`, `app/models/storage_deletion.py`, `app/services/file_types.py`, `app/services/rate_limits.py`, `app/services/realtime.py`, `app/services/trip_file_storage.py`, `scripts/e2e_server.py`; tests `postgres_harness.py`, `test_database_security.py`, `test_expense_currency.py`, `test_http_hardening.py`, `test_realtime_publishing.py`, `test_route_authorization.py`, `test_trip_file_storage.py`.

**Backend — modified:** `app/config.py`, `app/database.py`, `app/dependencies/auth.py`, `app/main.py`, `app/models/{__init__,trip,trip_file,user}.py`, `app/routers/{sos,telemetry,trip,trip_files}.py`, `app/schemas/{expense,trip,trip_file}.py`, `app/services/expense/{common,expenses,ledger}.py`, `app/services/{trip,trip_join_rate_limit}.py`, `scripts/cleanup_ended_trip_data.py`, `.env.example`; tests `conftest.py`, `test_auth.py`, `test_cross_feature_sprint4.py`, `test_itinerary.py`, `test_startup.py`, `test_trip_join_rate_limit.py`.

**Frontend — new:** `e2e/` (journeys, responsive, screens, smoke, support), `playwright.config.js`, `vitest.config.js`, `.gitignore`, `src/components/AppShell.jsx`, `src/components/ui/` (ErrorBoundary, FeedbackProvider, BrandMark, DestinationArt), `src/components/__tests__/ui.component.test.jsx`, `src/hooks/useMyTrips.js`, `src/pages/NotFound.jsx`, `src/styles/tokens.css`, `src/utils/{destinationScene,money,realtimeChannels,tripFileDownload,tripTiming}.js` and their tests.

**Frontend — modified:** `index.html`, `package.json`, `package-lock.json`, `public/manifest.json`, `vite.config.js`, `src/App.jsx`, `src/main.jsx`, `src/api/tripFiles.js`; components AuthLeftPanel, ConvoyMap, ConvoyTracker, DisputeModal, Navbar, NotificationCenter, SosSenderPanel, TripCard, TripChatPanel, TripCostsPanel, TripFilesPanel, TripNotesPanel, TripPlanWorkspace, TripPollPanel; pages AddExpense, CreateTrip, ExpenseDashboard, Home, JoinTrip, Landing, Login, MyTrips, ResetPassword, Signup, TripDetails; all stylesheets; utils geolocation, sosSender, tripRealtime (+ tests).

**Repository:** `.github/workflows/main.yml` (PostgreSQL security job, Playwright job), `.env.docker.example`, `README.md` (rewritten), `docs/{architecture,deployment,security,testing,design-system,production-readiness-report}.md`.

**New dev dependencies (frontend only, not shipped):** `@playwright/test`, `vitest`, `@testing-library/react`, `@testing-library/dom`, `jsdom`.

## 8. Git status

- Branch `feature/production-readiness`; base commits `8c84d97`, `7c5b835` (rescue), `27bb581`, `1406f6f` (trip planner).
- About 125 working-tree entries, all uncommitted; no commits, pushes or merges were made.
- Untracked and intentionally not to be committed: `CLAUDE.md`, `graphify-out/` (updated: 2,793 nodes).
- Stashes intact: `stash@{0}` project-rescue-backup-before-develop, `stash@{1}` save work before syncing develop.

**Suggested commits** (each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`):
1. `fix(sprint4): secure tables, private realtime channels and storage foundation`
2. `fix(sprint4): server-attested realtime, revocation, account binding and shared rate limits`
3. `fix(sprint4): single-currency ledgers and currency-aware money display`
4. `feat(sprint4): ConvoySync design system and full frontend redesign`
5. `test(sprint4): Playwright journeys, component tests and CI jobs`
6. `docs: architecture, deployment, security, testing, design system and readiness report`

## 9. Next steps

### A. Development Supabase verification (do first)

1. Create a separate Supabase project for development. In its dashboard: Auth → Email provider with **Confirm email** on; URL configuration Site URL `http://localhost:5173`, redirect URLs `http://localhost:5173/login` and `/reset-password`.
2. Locally, create `backend/.env` pointing only at that development project, and **check the host is the dev project** before continuing. Then run `cd backend && alembic upgrade head`. Expected: migrations finish at `d0e1f2a3b4c5`.
3. In the dev dashboard check: Storage shows a **private** `trip-files` bucket (5 MiB, 5 MIME types); Database → Policies lists the convoy/SOS/lifecycle/convoy-sim policies on `realtime.messages`.
4. Run the backend (`uvicorn app.main:app --reload`) and frontend (`npm run dev`) with the dev project's `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`.
5. Work through the 10-step checklist in `docs/testing.md` ("What needs a real Supabase project"). Expected highlights: two members see each other's GPS live; a non-member's channel join fails; a member's `send` on `convoy:` fails; removing a member stops their map; `curl $SUPABASE_URL/rest/v1/trips -H "apikey: <anon>"` returns a permission error; no `Realtime publish failed` lines in the API log.
6. Optional: set `TRIP_FILE_STORAGE=supabase` and the dev project's service-role key locally; test upload, signed link (expires ~60 s) and delete.
7. Switch the dev project's Realtime to "private channels only" and repeat steps 5's live checks.

### B. Production deployment (after A passes, with approval)

1. Back up the production database.
2. Render environment: `ENVIRONMENT=production`; confirm `SECRET_KEY` ≥ 32 characters; `FRONTEND_URL` = Vercel origin; optionally `TRIP_FILE_STORAGE=supabase` + `SUPABASE_SERVICE_ROLE_KEY`.
3. Render start command `alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 2`; health check path `/health`. Deploy the backend; confirm `/health` reports `production` and `/docs` returns 404.
4. Deploy the frontend on Vercel (same `VITE_*` variables as today).
5. Supabase production: confirm email confirmation is on and redirect URLs are correct; then switch Realtime to **private channels only**.
6. Add a daily Render Cron Job: `cd backend && RETENTION_DAYS=30 python -m scripts.cleanup_ended_trip_data` (run once with `--dry-run` first).
7. Smoke test in production: sign in, open a trip, convoy page connects, one SOS test in a test trip, notifications arrive.

Rollback: redeploy the previous backend and frontend; migrations have downgrades (see section 5 for the two that intentionally keep data and protections).
