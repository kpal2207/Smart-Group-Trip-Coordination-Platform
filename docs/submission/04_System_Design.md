---
title: "System Design"
subtitle: "Architecture, deployment, subsystems, data flow, real-time and security design (all sprints combined)"
docid: "G8-SDD-001"
version: "1.0"
authors: "Ruhan (backend platform, Supabase, Docker), Rahul (deployment, CI), Mrunali (data), Manthan (compiled)"
---

# System Design

## 1. Design goals

The design follows from the requirements in `01_SRS`:

| Goal | Design decision |
|---|---|
| Group data must stay private (NFR-6) | One access layer (`dependencies/trip_access.py`) used by every trip route; Realtime topics authorised by RLS policies on `realtime.messages` |
| Live updates without our own WebSocket server (C-1) | Supabase Realtime; the backend publishes, browsers only receive |
| Free hosting with cold starts (C-1, NFR-13) | Stateless backend; rate-limit counters in the database; client retries with a wake-up notice |
| Usable on the road with bad signal (FR-57, FR-58) | PWA with service worker and per-user offline trip cache |
| Many features built in parallel by nine people | Layered backend and one module per domain on both sides, contracts defined by Pydantic schemas |
| Testable without production services | SQLite in-memory tests, disposable PostgreSQL for database tests, isolated Playwright backend |

## 2. Architecture overview

ConvoySync is a three-tier web application with a managed backend-as-a-service for authentication, live messaging and storage.

```mermaid
flowchart TB
  subgraph Client["Browser / installed PWA"]
    UI["React 18 SPA (pages, components)"]
    RQ["TanStack Query cache"]
    UT["Pure logic modules (utils/): GPS, maps, SOS, offline, routes, money"]
    SW["Service worker: app shell cache, offline page"]
    UI --> RQ --> AX["Axios API client (api/*.js)"]
    UI --> UT
  end
  subgraph Backend["FastAPI backend (Render)"]
    MW["Middleware: CORS, security headers, body size limit"]
    R["Routers (HTTP endpoints)"]
    D["Dependencies: auth, trip access, realtime"]
    S["Services: expenses, routing, smart stops, geocoding, storage, rate limits, admin, retention"]
    M["SQLAlchemy models"]
    MW --> R --> D
    R --> S --> M
  end
  subgraph Supa["Supabase"]
    PG[("PostgreSQL + RLS")]
    AU["Auth (email, Google)"]
    RT["Realtime (broadcast, presence, DB changes)"]
    ST["Storage (private bucket)"]
  end
  subgraph Ext["External services"]
    OSRM["OSRM routing"]
    OVP["Overpass API"]
    NOM["Nominatim geocoding"]
    OM["Open-Meteo weather"]
    OSM["OpenStreetMap tiles"]
  end
  AX -- "HTTPS + Bearer JWT" --> MW
  UI -- "sign-in" --> AU
  UI -- "WebSocket (private channels)" --> RT
  M --> PG
  S -- "realtime.send()" --> PG
  PG --> RT
  S --> ST
  D -- "JWKS" --> AU
  S --> OSRM & OVP & NOM & OM
  UI --> OSM
```

### 2.1 Responsibilities of each tier

| Tier | Responsibility | Does not do |
|---|---|---|
| React client | Rendering, form validation, GPS sampling and filtering, map maths, SOS hold/cancel timing, offline cache | Business rules that protect data; it never writes to the database directly |
| FastAPI backend | Authentication, authorisation, validation, business logic, all writes, publishing live events, calling external APIs | Serving the frontend; keeping session state in memory |
| Supabase | Data storage, identity, WebSocket fan-out, file storage, row-level policies for Realtime | Business logic |

## 3. Deployment

```mermaid
flowchart LR
  subgraph Dev["Developer machine"]
    DC["Docker Compose (development only): backend --reload, Vite dev server"]
  end
  subgraph GH["GitHub"]
    REPO["Repository: main, develop, feature/*"]
    CI["GitHub Actions: pytest, PostgreSQL security tests, npm test, vite build, Playwright"]
  end
  subgraph Prod["Production"]
    V["Vercel: static SPA build, SPA rewrite (vercel.json)"]
    RD["Render: FastAPI web service"]
    SB["Supabase project: Postgres, Auth, Realtime, Storage"]
  end
  User(("Users' browsers"))
  DC -- push / pull request --> REPO --> CI
  REPO -- "deploy develop/main" --> V
  REPO -- "deploy" --> RD
  User --> V
  User -- "API calls" --> RD
  User -- "sign-in, Realtime" --> SB
  RD -- "SQL over TLS, service key" --> SB
```

| Node | Configuration | Notes |
|---|---|---|
| Vercel | `frontend/vercel.json` rewrites all paths to `index.html`; `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` set in the dashboard at build time | Static hosting, global CDN |
| Render | Web service configured in the Render dashboard (the repository also provides a production image, `backend/Dockerfile.prod`); settings from environment variables (`DATABASE_*`, `SECRET_KEY` ≥ 32 characters, `SUPABASE_URL`, `FRONTEND_URL`, storage key) | Free tier sleeps after inactivity; first request takes about 40 s |
| Supabase | Auth providers: email and Google; Realtime enabled with private channels; Storage bucket for trip files | Policies created by Alembic migrations |
| Backups | `backend/docker-compose.backup-restore.yml`, `scripts/run_backup_restore_docker.py`, `scripts/verify_backup_restore.py` | Restore verified into a fresh database |

Environments: **development** (local Docker or `uvicorn` + `npm run dev`, a separate Supabase project), **test** (SQLite in memory, disposable PostgreSQL, isolated Playwright backend; no external services), **production** (Vercel + Render + Supabase).

## 4. Subsystem decomposition

| Subsystem | Backend modules | Frontend modules | Owners |
|---|---|---|---|
| Identity and access | `dependencies/auth.py`, `services/auth.py`, `routers/auth.py`, `dependencies/trip_access.py` | `context/AuthContext.jsx`, `ProtectedRoute.jsx`, `utils/authIdentityTransition.js` | Ruhan, Kanika / Bhavin |
| Trips and membership | `routers/trip.py`, `services/trip.py`, `trip_lifecycle.py`, `services/trip_join_rate_limit.py` | `pages/MyTrips.jsx`, `CreateTrip.jsx`, `JoinTrip.jsx`, `TripDetails.jsx`, `TripRsvpPanel.jsx` | Kanika / Bhavin, Jay |
| Planning | `routers/itinerary.py`, `services/routing.py`, `services/smart_stops.py`, `services/meeting_point.py`, `routers/geocoding.py` | `TripPlanWorkspace.jsx`, `LocationPicker.jsx`, `utils/tripRouteUtils.js` | Kavish, Ruhan / Rahul |
| Records | `routers/bookings.py`, `routers/transports.py`, `routers/checklists.py` | `TripBookingsPanel.jsx`, `TripTransportPanel.jsx`, `TripListsPanel.jsx` | Kavish, Kanika / Kaushal |
| Money | `services/expense/*`, `routers/expense.py`, `routers/costs.py` | `ExpenseDashboard.jsx`, `AddExpense.jsx`, `SettleUpModal.jsx`, `TripCostsPanel.jsx` | Kavish / Rahul |
| Collaboration and files | `routers/collaboration.py`, `routers/trip_files.py`, `routers/journal.py`, `services/trip_file_storage.py`, `services/file_types.py` | `TripCollaborationPanel.jsx`, `TripFilesPanel.jsx`, `TripJournalPanel.jsx` | Kanika, Kavish / Jay |
| Live convoy | `routers/telemetry.py`, `services/realtime.py` | `ConvoyTracker.jsx`, `ConvoyMap.jsx`, `LocationSharingContext.jsx`, `utils/geolocation.js` | Kanika, Ruhan / Jay |
| Safety (SOS) | `routers/sos.py`, `services/rate_limits.py` | `SosSenderPanel.jsx`, `utils/sosSender.js`, `utils/sosReceiver.js` | Ruhan / Kaushal |
| Travel workspace | `routers/travel_workspace.py` | `TravelWorkspace.jsx`, `TravelMap.jsx`, `Journey.jsx`, `Vacay.jsx` | Kavish |
| Platform | `main.py`, `config.py`, `database.py`, `http_hardening.py`, `db_bootstrap.py`, `services/retention.py`, `routers/admin.py` | `App.jsx`, `AppShell.jsx`, `public/sw.js`, `utils/offline*`, `utils/apiResilience.js` | Ruhan, Mrunali, Manthan / Bhavin, Rahul |

## 5. Backend layering

Every request passes through the same layers. Routers stay thin; reusable checks are FastAPI dependencies; business rules sit in services; models only describe tables.

```mermaid
flowchart LR
  Req(["HTTP request"]) --> CORS["CORSMiddleware (FRONTEND_URL only)"] --> H["http_hardening: headers, body size"]
  H --> RT["Router function"]
  RT --> A["get_current_user (JWT → User)"]
  RT --> TA["trip_access: require_trip_member / require_trip_host / require_open_trip_member"]
  RT --> RL["enforce_rate_limit(scope, user)"]
  RT --> SV["Service function"]
  SV --> DB[("SQLAlchemy Session")]
  SV --> PUB["realtime.publish (same transaction)"]
  RT --> SC["Pydantic response schema"] --> Res(["JSON response"])
```

Errors use HTTP status codes consistently: 401 (no or invalid token), 403 (member but not allowed, for example not host), 404 (trip not found or not a member, so trip IDs cannot be probed), 409 (state conflict: trip ended, SOS already resolved, currency mismatch), 413 (upload too large), 422 (validation), 429 (rate limit, with `Retry-After`), 502/503 (external service unavailable).

## 6. Real-time design

Browsers **only receive** on trip channels. Every convoy, SOS and lifecycle message is published by the backend, inside the same database transaction that stores the change, using `SELECT realtime.send(...)`. This has three benefits: the sender identity comes from the verified token (a client cannot forge another member's position), a message is delivered only if the change commits, and one authorisation rule (RLS on `realtime.messages`) protects every channel.

| Topic | Published when | Payload | Consumers |
|---|---|---|---|
| `convoy:<trip id>:<epoch>` | telemetry ping stored | user, position (omitted in Ghost Mode), speed, heading, time | `ConvoyTracker.jsx` |
| `sos-alerts:<trip id>` | SOS created, acknowledged, resolved, cancelled | alert id and status only | `useSosAlerts.js`, `sosReceiver.js` (with database-change fallback on `sos_alerts`) |
| `trip-lifecycle:<trip id>` | meeting point updated, trip ended, host changed, member removed | reason (`updated`, `ended`, `host_changed`, `members_changed`) | `tripRealtime.js` (refetch the affected queries) |

`epoch` is `trips.realtime_epoch`. It is incremented when a member is removed, so the removed member's existing subscription stops receiving new convoy messages immediately. The RLS policy allows a user to receive on a topic only if the JWT email belongs to a current member of that trip.

## 7. Security architecture

| Concern | Mechanism |
|---|---|
| Authentication | Supabase issues ES256 JWTs; the backend verifies them with the project's JWKS (cached), checks expiry and audience, and maps the email to an internal user. Locally signed HS256 tokens are accepted only for tests (`SECRET_KEY`). |
| Authorisation | `trip_access` dependencies on every trip route; host-only operations use `require_trip_host`; ended-trip writes are blocked by `require_open_trip_member` / `require_trip_not_ended`. Admin routes use `require_admin`. |
| Enumeration | Outsiders receive the same 404 as for a missing trip. Join codes are 8 random characters from 36 symbols (about 2.8 × 10¹² combinations) and joins are rate limited. |
| Realtime | Private channels; RLS on `realtime.messages` checks trip membership from `auth.jwt() ->> 'email'`; `sos_alerts` has RLS for the database-change fallback. |
| Abuse | Per-user limits stored in `rate_limit_counters` (join, upload, telemetry, geocode, SOS); request body size limit. |
| Transport and browser | HTTPS everywhere; CORS restricted to `FRONTEND_URL`; API docs switched off when `ENVIRONMENT=production`; `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`. |
| Files | Extension allow-list, content signature check, 5 MB limit, private bucket, short-lived signed download links, deletion queue for storage clean-up. |
| Secrets | Only `*.example` environment files in Git; production values live in Vercel, Render and Supabase dashboards. |
| Privacy | Location sharing is opt-in, Ghost Mode, member-only visibility, retention job for telemetry and closed SOS alerts of ended trips. |

## 8. Key data flows

**Trip creation and joining:** the host posts a trip; the service generates a unique join code; the invite link `/trips/join/<code>` opens `JoinTrip.jsx`, which posts the code after sign-in. Member lists refresh through React Query; removals, host changes and ending the trip are pushed on the lifecycle channel.

**Live convoy:** `LocationSharingContext` owns one GPS watcher for the whole app; `gpsTelemetry.js` throttles pings by speed; the backend stores the ping and publishes it on the convoy topic; each member's `ConvoyTracker` merges broadcast pings with the initial `GET /convoy/locations` snapshot, and `convoyMapUtils.js` marks markers live or stale and computes separation alerts.

**Expenses:** the client sends the split; the service converts to integer paise, distributes remainders deterministically, writes expense, splits and notifications in one transaction; the dashboard endpoint recomputes balances and the greedy debt simplification on read.

**SOS:** see the sequence diagram in `03_Sprint_Details` (Sprint 3) and the state machine in `07_Design_Document`.

## 9. Persistent data management

PostgreSQL holds 26 tables (see `06_Database_Design`). Schema changes are made only through Alembic migrations (29, in a chain that is linear except for one merge revision). Supabase-specific SQL (RLS policies, the Realtime publication) is guarded so the same migrations also run on plain PostgreSQL in CI and are skipped on SQLite. `db_bootstrap.py` validates the `users` table before migrations on an existing database. Files are stored in Supabase Storage; the database keeps only metadata and the object path.

## 10. External service integration

| Service | Used for | Called from | Failure behaviour |
|---|---|---|---|
| OSRM (`OSRM_BASE_URL`) | Driving route, distance, duration | `services/routing.py` | 502 with message; client shows straight-line distances |
| Overpass API | Fuel, food, rest stops near the route | `services/smart_stops.py` | 502; panel shows "suggestions unavailable" |
| Nominatim (`GEOCODER_BASE_URL`) | Place search and reverse lookup | `services/geocoding.py` (rate limited 30/min) | 503; picker still accepts map clicks |
| Open-Meteo | Next-stop weather | `routers/itinerary.py` | Weather omitted, stop still shown |
| OpenStreetMap tiles | Map background | Browser (Leaflet) | Map shows grey tiles; markers still work |

## 11. Configuration

Backend settings are read by `config.py` from environment variables (separate `DATABASE_*` values, not one URL); `ENVIRONMENT` is `development`, `staging` or `production`. A `SECRET_KEY` shorter than 32 characters is refused. In production the interactive API docs are switched off and the stricter hardening profile is installed; `test_production_config.py` checks the environment and CORS separation and that production containers do not use auto-reload. The frontend reads `VITE_*` variables at build time; `utils/supabase.js` exports `null` when Supabase is not configured and all callers handle that case.

## 12. Continuous integration and delivery

On every pull request or push to `develop` or `main` that changes backend, frontend or workflow files, GitHub Actions (`main.yml`) runs four jobs: the backend test suite (Python 3.13), the database and Realtime security tests on PostgreSQL 16, the frontend unit tests and production build, and the Playwright browser journeys. A second workflow (database checks) seeds demo data twice on SQLite and checks telemetry migration rollback on PostgreSQL. Team members merge after these checks pass; the repository does not enforce them with branch protection. Releases reach production by merging `develop` into `main`. The production Docker image (`backend/Dockerfile.prod`) runs `alembic upgrade head` before starting the API; Render's build and start settings are kept in its dashboard.

## 13. Design trade-offs

| Decision | Alternative | Why we chose it |
|---|---|---|
| Backend publishes all Realtime messages | Browsers broadcast directly | Prevents forged positions and SOS; one place for authorisation |
| Integer user IDs, match by email | Use Supabase UUIDs everywhere | Kept the Sprint 1 schema; email is unique and verified by Supabase |
| Ledger in one currency per trip | Currency conversion | No exchange-rate service needed; avoids wrong totals |
| Greedy debt simplification | Optimal minimum transfers (NP-hard) | Fast, at most n − 1 payments, easy to test |
| Rate limits in the database | In-memory counters | Survive restarts and work with more than one backend instance |
| PWA instead of native apps | React Native | One codebase; installable; offline read access was enough |
