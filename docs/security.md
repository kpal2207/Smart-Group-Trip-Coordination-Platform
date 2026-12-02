# Security model

## Principles

1. **One enforcement point for data:** the FastAPI backend authorizes every read and write. It connects as the database owner, so PostgreSQL RLS does **not** protect data from the backend — the backend's own checks do.
2. **Deny by default for browsers:** RLS is on for every table and the public API roles have no table privileges, so the public anon key cannot read or change application data through Supabase's Data API.
3. **The server is the source of truth for live events:** browsers only receive trip Realtime messages; the backend publishes them with identities taken from verified tokens.

## Who can do what

| Action | Rule | Where enforced |
|---|---|---|
| Any API call | valid Supabase (ES256) or server-issued token; account bound to Supabase user id | `dependencies/auth.py` |
| See a trip and its data | trip member (non-members get 404, so trip existence is not revealed) | `require_visible_trip_membership` |
| Plan (itinerary, bookings, transport, lists, polls, caps) | host, trip not ended | `require_trip_plan_editor` |
| Chat, notes, RSVP, files, expenses | member; writes closed after the trip ends where applicable | routers / services |
| End trip, meeting point, remove member, transfer host | host | `require_trip_host` |
| Delete a file | uploader or host | `trip_files.delete_file` |
| SOS acknowledge/resolve | host; cancel: creator or host | `routers/sos.py` |
| Admin reports | `is_admin` on the bound account | `require_admin` |

`backend/tests/test_route_authorization.py` enumerates **every** route and checks that anonymous and forged-token requests get 401, outsiders get 403/404 on every trip route (with valid bodies, so the membership check really runs), members get 403 on host-only planning writes, and non-admins get 403 on admin routes.

## Database (Supabase)

- RLS enabled on all application tables by migrations (not only by the production `ensure_rls` event trigger, which the migrations do not depend on; its function's public EXECUTE grant is removed if present).
- `anon`/`authenticated`: no privileges, except `SELECT` on `notifications` (policy: own rows) and `sos_alerts` (policy: member of the trip) for Realtime database-change events.
- Policy helpers live in the non-exposed schema `app_private`, are `SECURITY DEFINER` with `search_path = ''`, and map the JWT to an account by Supabase user id (bound accounts) or verified email (unbound accounts). `user_metadata` is never used.
- Realtime policies: receive on `convoy:<trip>:<current epoch>` (active members), `trip-lifecycle:<trip>`, `sos-alerts:<trip>` (members); send only on `convoy-sim:<trip>`. Topics must match exactly (`^prefix[1-9][0-9]{0,8}$`).

## Realtime threats addressed

| Threat | Mitigation |
|---|---|
| Outsider subscribes to a trip's GPS | Private channels + membership policy |
| Member forges another member's position | Browsers cannot publish on convoy channels; the server publishes from the authenticated request |
| Removed member keeps receiving GPS | Channel epoch changes on removal; old topic receives nothing new and the new one refuses them |
| Ghost mode leaks coordinates | Coordinates are nulled on the server before publishing and in every API response |
| Fake SOS or lifecycle signals | Only the server publishes; signals carry IDs only and clients refetch through the API |

## Files

Extension allow-list plus file-signature check (an HTML page renamed `.png` is refused), 5 MiB limit, per-trip and per-user limits, random object names, private bucket, attachment downloads with `nosniff`, 60-second signed URLs issued only after a membership check, deletion queue for orphan cleanup.

## Abuse limits

Per user, shared across workers through PostgreSQL: 5 join attempts/min (codes cannot be brute-forced quickly), 20 uploads/10 min, 30 GPS pings/min, 5 SOS alerts/10 min. 429 responses include `Retry-After`.

## HTTP

- CORS: only `FRONTEND_URL` and `CORS_ORIGINS`; no credentials (Bearer tokens only); limited methods and headers.
- Headers: `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, HSTS in production; `Cache-Control: private, no-store` on authenticated responses.
- Unexpected errors return a generic message and a reference code; details are only logged.
- API docs are disabled when `ENVIRONMENT=production`.

## Secrets

- Never committed: `.env`, `.env.docker`, `backend/.env` are git-ignored; only `*.example` files are tracked.
- Server-only: `DATABASE_PASSWORD`, `SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Public by design: the Supabase anon/publishable key and URL.
- The Storage client never includes the key in errors or logs.

## Known limitations

- Realtime authorization is checked when a channel is joined. Signals on `trip-lifecycle` and `sos-alerts` (IDs only) can still reach a removed member's already-open connection until it reconnects or its token expires; no trip data is exposed by them. Shorter Supabase JWT expiry (e.g. 15 minutes) narrows this window.
- The demo simulation channel is member-writable by design; everything on it is labelled simulated.
- Supabase Auth settings (email confirmation, redirect URLs) and the Realtime “private channels only” switch live in the dashboard and must be verified there.
- No malware scanning of uploads (only type and signature checks).
