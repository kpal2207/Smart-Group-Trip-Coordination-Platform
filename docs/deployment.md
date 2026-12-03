# Deployment

Production: **frontend on Vercel**, **backend on Render**, **database, Auth, Realtime and Storage on one Supabase project**. Use a second Supabase project for development and testing; never point local `.env` files at production.

## Environment variables

### Backend (Render) — all server-side

| Variable | Required | Secret | Value / notes |
|---|---|---|---|
| `ENVIRONMENT` | yes | no | `production` — hides `/docs` and `/openapi.json` and enables HSTS. Currently unset on Render (reports `development`). |
| `DATABASE_DIALECT` | yes | no | `postgresql+psycopg2` |
| `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_NAME`, `DATABASE_USER` | yes | host/user: treat as sensitive | Supabase connection (Session pooler, port 5432, or direct connection). |
| `DATABASE_PASSWORD` | yes | **yes** | Database password. |
| `SECRET_KEY` | yes | **yes** | ≥ 32 random characters (`openssl rand -hex 32`). Signs server-issued tokens only. |
| `ALGORITHM`, `ACCESS_TOKEN_EXPIRE_MINUTES` | no | no | `HS256`, `60` |
| `SUPABASE_URL` | yes | no | `https://<ref>.supabase.co` — used to fetch the JWKS that verifies user tokens. |
| `FRONTEND_URL` | yes | no | The Vercel production origin, e.g. `https://convoysync.vercel.app` (CORS). |
| `CORS_ORIGINS` | no | no | Extra comma-separated origins (e.g. a staging domain). Do not add `*`. |
| `TRIP_FILE_STORAGE` | no | no | `database` (default) or `supabase`. |
| `SUPABASE_SERVICE_ROLE_KEY` | when `supabase` | **yes — server only** | Service-role or `sb_secret_…` key. Never put it in a `VITE_*` variable, the frontend, logs or Git. |
| `SUPABASE_STORAGE_BUCKET` | no | no | `trip-files` |
| `OSRM_BASE_URL`, `OVERPASS_API_URL` | no | no | Routing and nearby-place providers (public defaults). |
| `SERVE_STATIC_FRONTEND`, `FRONTEND_DIST_DIR` | no | no | Only for the single-container image (`backend/Dockerfile.prod`). |

### Frontend (Vercel) — baked into the public bundle at build time

| Variable | Value |
|---|---|
| `VITE_API_URL` | Render backend URL, e.g. `https://convoysync-api.onrender.com` |
| `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` (or `VITE_SUPABASE_PUBLISHABLE_KEY`) | The anon/publishable key. It is public by design; safety comes from RLS. |

Everything prefixed `VITE_` is visible to anyone who loads the site. Never put a secret there.

## Render (backend)

- **Build command:** `pip install -r requirements.txt` (root directory `backend`).
- **Start command:** `alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 2`
  - Migrations run once, before the workers start. On a paid plan, prefer a **Pre-Deploy Command** of `alembic upgrade head` so a failed migration blocks the deploy instead of the start.
  - Rate limits are shared through PostgreSQL, so multiple workers or instances are safe.
- **Health check path:** `/health` (cheap, no database call).
- **Cold starts:** the free plan sleeps after inactivity (~40 s to wake). The frontend pings `/health` early and shows a “waking the server” notice; requests wait instead of failing.
- **Scheduled job (Render Cron Job, daily):** `cd backend && RETENTION_DAYS=30 python -m scripts.cleanup_ended_trip_data` — removes old telemetry/closed SOS from ended trips, expired rate-limit counters and queued Storage objects. Run once with `--dry-run` first.

## Vercel (frontend)

- Root directory `frontend`, framework Vite, build `npm run build`, output `dist`.
- `frontend/vercel.json` rewrites all paths to `index.html` (SPA deep links).
- Recommended security headers (add to `vercel.json` when ready to verify on a preview):
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), microphone=(), geolocation=(self)`.

## Supabase

1. **Auth → Providers → Email:** keep **Confirm email** enabled. **Auth → URL configuration:** set the Site URL to the Vercel origin and add `<origin>/login` and `<origin>/reset-password` as redirect URLs.
2. **Realtime → Settings:** disable public channel access (“private channels only”) after the new frontend is live.
3. **Database:** apply migrations (below). They create RLS, Realtime policies, helper functions in `app_private`, the private `trip-files` bucket and the queue/counter tables.
4. **Storage:** after migration, confirm the `trip-files` bucket shows **Private**, 5 MiB limit and the five allowed MIME types. Add no Storage policies — browsers must not access the bucket directly.
5. **API keys:** the service-role/secret key goes only to Render.

## Applying the migrations (production)

The migrations after the production revision (`d1e2f3a4b5c6`) form one linear chain (head `b9c0d1e2f3a4`):

1. Trip planner (from `develop`): `e2f3a4b5c6d7` itinerary stops → `f3a4b5c6d7e8` saved places → `a4b5c6d7e8f9` next stops → `c2d3e4f5a6b7` activity fields → `b5c6d7e8f9a0` bookings → `c6d7e8f9a0b1` transports → `c9d0e1f2a3b4` lists and collaboration → `d7e8f9a0b1c2` files → `d3e4f5a6b7c8` journal.
2. Costs (identical file in PR #84): `f1a2b3c4d5e6` spending caps.
3. Production readiness: `e5f6a7b8c9d0` → `f6a7b8c9d0e1` → `a7b8c9d0e1f2` → `b8c9d0e1f2a3` → `a8c3e1f5d7b9` → `d0e1f2a3b4c5` → `b9c0d1e2f3a4`.

1. Create a backup (Supabase → Database → Backups, or `pg_dump`).
2. Apply to the **development** project first: `alembic upgrade head` with that project's credentials, then run the checks in [testing.md](testing.md#what-needs-a-real-supabase-project).
3. Deploy in this order: (a) backend with migrations, (b) frontend, (c) switch Realtime to private-only.
   The new frontend joins private channels with new topic names, so it must not go live before the policies exist.
4. Verify: `/health` returns `{"status":"ok","environment":"production"}`, `/docs` returns 404, sign-in works, a trip loads, and the checks in testing.md pass.

Rollback: every migration has a downgrade. `f6a7b8c9d0e1` refuses to downgrade while files live in Storage (it would lose them). Downgrading `e5f6a7b8c9d0` deliberately keeps RLS on and grants revoked.

## Docker

- `docker compose up` is for development only (source mounts, reload) and runs `alembic upgrade head` against the database in `.env.docker` — use a development database.
- `backend/Dockerfile.prod` builds a single container serving the API and the built frontend. It is not what Render currently runs.
