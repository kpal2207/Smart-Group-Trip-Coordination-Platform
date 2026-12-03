# Architecture

## Overview

```
Browser (React PWA, Vercel)
  │  HTTPS + Bearer JWT              ┌──────────────── Supabase ────────────────┐
  ├────────────────────────────────▶ │ Auth   (sign-in, Google, issues ES256 JWT)│
  │  supabase-js: Auth, Realtime     │ Realtime (private channels, RLS-checked)  │
  │◀───────────────────────────────▶ │ Storage  (private bucket "trip-files")    │
  │                                  │ PostgreSQL (all application data)         │
  ▼                                  └───────────────▲───────────────────────────┘
FastAPI backend (Render) ── SQLAlchemy, DB owner role ─┘   realtime.send(), Storage REST (service key)
```

- **The backend owns every read and write of application data.** It connects to PostgreSQL as the database owner (which bypasses RLS), verifies the user's JWT, and enforces authorization in code (`app/dependencies/trip_access.py`).
- **Browsers use Supabase only for Auth and for receiving Realtime messages.** They never query tables through the Supabase Data API: every application table has RLS enabled and no `anon`/`authenticated` privileges, except `SELECT` on `notifications` and `sos_alerts`, which is limited by RLS policies to the user's own rows and trips.
- **Storage objects are private.** Only the backend touches the bucket (service-role key); browsers get proxied downloads or 60-second signed URLs after the backend checks trip membership.

## Backend

| Layer | Location | Notes |
|---|---|---|
| Routers | `app/routers/` | One module per feature. All trip-scoped routes live under `/trips/{trip_id}/…`. |
| Access helpers | `app/dependencies/trip_access.py` | `require_trip_member`, `require_visible_trip_membership` (404 for both “no trip” and “not a member”), `require_trip_host`, `require_trip_plan_editor` (host + not ended), `require_open_trip_member`. |
| Services | `app/services/` | Expense ledger, Realtime publishing, Storage client, rate limits, retention, routing (OSRM), smart stops (Overpass). |
| Models / schemas | `app/models/`, `app/schemas/` | SQLAlchemy 2 models; Pydantic v2 schemas validate all input. |
| HTTP hardening | `app/http_hardening.py` | Security headers, `Cache-Control: private, no-store` on authenticated responses, generic JSON 500s inside the CORS layer. |

**Trip lifecycle.** A trip has ended when the host ended it (`trip_status = 'ended'`) or its `end_date` (UTC) has passed. Ended trips are read-only for planning, GPS and files; the journal opens for the host after the trip ends.

**Expenses.** Each trip keeps one ledger currency, set by its first expense; expenses in another currency are refused (409) so balances never add different currencies. Balances are simplified greedily into the fewest “who owes whom” payments.

## Authentication and identity

1. The browser signs in with Supabase Auth (email/password or Google) and receives an ES256 access token.
2. Every API call sends `Authorization: Bearer <token>`. The backend verifies it against the project JWKS (ES256 only); server-issued HS256 tokens signed with `SECRET_KEY` are accepted for tests and tooling.
3. The token is mapped to one `users` row:
   - First Supabase sign-in: the account with the same (case-insensitive) email is **bound** to the token's Supabase user id (`users.auth_subject`), or a new account is provisioned.
   - Afterwards only that Supabase user can use the account; another Supabase user presenting the same email gets 403. Email changes in Supabase keep working because the binding follows `sub`.
   - `user_metadata` (user-editable) is never used for identity.
4. Admin access (`is_admin`) goes through the same binding.

## Realtime

All trip channels are **private**; Supabase Realtime admits a subscriber only if the RLS policies on `realtime.messages` allow it. Browsers can **receive** on every trip channel but can **send** only on the demo simulation channel, so the server is the only source of trusted events.

| Topic | Published by | Receivers | Payload |
|---|---|---|---|
| `convoy:<trip>:<epoch>` | backend, after storing a GPS ping | members of a trip that has not ended | user id, name, coordinates (null in ghost mode), speed, heading |
| `trip-lifecycle:<trip>` | backend, after trip/member/feature changes | members | `{trip_id, reason}` only — clients refetch through the API |
| `sos-alerts:<trip>` | backend, on SOS create/ack/resolve/cancel | members | `{alert_id, event}` only — clients refetch through the API |
| `convoy-sim:<trip>` | members (demo simulation) | members of an active trip | synthetic vehicles, always shown as simulated |
| `notifs:<user>` (postgres_changes on `notifications`) | database changes | the notification's owner (RLS checked per event) | the row |

- **Server attestation.** The backend calls `realtime.send()` inside the same transaction that stores the change, so a message exists only if the change committed, and identity comes from the verified token. A Realtime failure is logged at error level and never rolls back the change (savepoint).
- **Revocation.** Realtime checks policies when a channel is joined. Removing a member increments `trips.realtime_epoch`; live GPS moves to the new topic, which the removed member cannot join, so an already-open subscription receives nothing new. Lifecycle and SOS signals carry no data, and the API refuses the removed member's refetch.
- **Missed messages.** Clients refetch authoritative data every time a channel (re)subscribes and keep slow fallback polling (30–60 s, paused in background tabs), so a dropped connection or a failed publish delays an update but does not lose data. A separate outbox was not added: `realtime.send()` already writes to `realtime.messages` transactionally, and every consumer recovers by refetching.
- **Change hints.** Successful writes under `/trips/<id>/<area>` publish `trip_changed` with `reason=<area>` (itinerary, bookings, lists, collaboration, files, costs, journal…), so open panels refresh immediately instead of polling every few seconds.

## Storage

- `TRIP_FILE_STORAGE=database` (default) keeps file bytes in `trip_files.contents`; `supabase` stores new files in the private `trip-files` bucket at `trips/<trip id>/<random>` and keeps metadata and ownership in PostgreSQL. Each row holds exactly one location (check constraint); legacy database-stored files keep working.
- Uploads: ≤ 5 MiB, PDF/text/JPEG/PNG/WebP, extension **and** file signature must agree, ≤ 25 files per trip, 20 uploads per user per 10 minutes.
- Downloads are attachments with `nosniff` and `no-store`; signed URLs last 60 seconds.
- Deleting a file row (directly, or by cascade when a trip is deleted) queues its object in `storage_deletion_queue` via a database trigger. The backend removes it immediately and `scripts/cleanup_ended_trip_data.py` retries anything left.

## Data model and migrations

- Linear Alembic chain in `backend/alembic/versions/`. Supabase-specific SQL (roles, `auth.jwt()`, `realtime.*`, `storage.buckets`) is guarded so the same migrations run on plain PostgreSQL (CI) and SQLite.
- Security-relevant revisions: `e5f6a7b8c9d0` (RLS on every table, revoke Data API grants, Realtime policies), `f6a7b8c9d0e1` (private Storage), `a7b8c9d0e1f2` (server-attested Realtime + epoch), `b8c9d0e1f2a3` (storage deletion queue), `a8c3e1f5d7b9` (account binding), `d0e1f2a3b4c5` (shared rate-limit counters), `b9c0d1e2f3a4` (closes the member-writable `convoy-sim` simulation channel).
- New tables must enable RLS and revoke `anon`/`authenticated` privileges in their migration; `tests/test_database_security.py` fails otherwise.

## Frontend

- React 18 + Vite, TanStack Query for server state, Axios client (`src/api/auth.js`) that attaches the token, retries GET requests and waits out Render cold starts.
- `AppShell` provides navigation, the `<main>` landmark, an error boundary per page and lazy-loaded routes; `FeedbackProvider` provides confirmation dialogs and toasts.
- Logic lives in tested pure modules in `src/utils/` (realtime channels, offline cache, geolocation, GPS publishing, SOS, money, trip timing…).
- PWA: `public/sw.js` with a build-time precache list; trips the user has opened are cached per user for offline, read-only use.
- Design tokens and components: see [design-system.md](design-system.md).
