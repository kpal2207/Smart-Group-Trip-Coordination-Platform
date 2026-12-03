---
title: "Non-Functional Testing"
subtitle: "Performance, load, security, privacy, reliability, offline, usability and compatibility"
docid: "G8-NFT-001"
version: "1.0"
authors: "Manthan (lead), Ruhan (security), Bhavin (offline and PWA)"
---

# Non-Functional Testing

## 1. Summary

| ID | Area | NFR | Method | Result |
|---|---|---|---|---|
| NFT-1 | API latency and throughput under load | NFR-1, NFR-2 | Load script, 20 concurrent users | Reads meet the target; telemetry p95 within target; expense dashboard misses it under heavy concurrent load on SQLite (see §2) |
| NFT-2 | API latency, single user | NFR-1 | Same script, concurrency 1 | All endpoints p95 < 70 ms |
| NFT-3 | Page load on desktop and phone | NFR-3 | Playwright with CPU and network throttling | First paint 0.1 s desktop, 1.6 s throttled phone: **pass** |
| NFT-4 | Bundle size | NFR-4 | Production build report | Initial JS 172 kB gzipped: **pass** |
| NFT-5 | Authentication and access control | NFR-5, NFR-6 | Black-box requests; route authorization suite | All refused correctly: **pass** |
| NFT-6 | Rate limiting | NFR-7 | 35 GPS pings in one minute | 25 refused with 429 and `Retry-After`: **pass** |
| NFT-7 | Security headers and CORS | NFR-8 | Response inspection | All headers required by NFR-8 present: **pass**; CSP and COOP not set (follow-up) |
| NFT-8 | Dependency vulnerabilities | NFR-9 | `npm audit`, `pip-audit` | Frontend: 0. Backend: 3 packages with advisories (see §5.4) |
| NFT-9 | Privacy | NFR-10 | Ghost Mode, retention and channel tests | **Pass** |
| NFT-10 | Reliability and concurrency | NFR-11, NFR-12 | Concurrent SOS transitions, retries | **Pass** |
| NFT-11 | Offline behaviour | FR-57, FR-58 | Playwright offline journey; service worker tests | **Pass** |
| NFT-12 | Responsiveness and accessibility | NFR-14, NFR-15 | GUI audit on desktop (1440 px), phone (412 px) and the smallest supported phone (360 px) | **Pass** (see `10_GUI_Testing`) |
| NFT-13 | Portability | NFR-17 | Same migrations on SQLite and PostgreSQL | **Pass** |
| NFT-14 | Browser compatibility | §2.3 of SRS | Tested in Chromium and Google Chrome only | Partly verified: Firefox and Safari not tested |

**Environment.** All measurements were taken on 3 December 2026 on one laptop (Intel Core Ultra 5 225H, 14 cores, 16 GB RAM, Linux), against the final build (`main` at commit 59689be). The backend ran as a single Uvicorn process on a throwaway **SQLite** database (`scripts/e2e_server.py`); production uses PostgreSQL on Supabase and Render's free tier, which behaves differently (network latency, cold starts). The numbers therefore compare endpoints and show trends; they are not production figures. Scripts and raw results are in `testing-artifacts/`.

## 2. Performance and load (NFT-1, NFT-2)

**Script:** `testing-artifacts/nfr_load_test.py`. It creates 20 members in one trip and 40 shared expenses, then sends each scenario's requests with 20 in flight at once (NFT-1), and again one at a time (NFT-2).

| Scenario | Requests | p50 (c = 1) | p95 (c = 1) | p50 (c = 20) | p95 (c = 20) | Throughput (c = 20) | Success |
|---|---|---|---|---|---|---|---|
| `GET /trips/` my trips | 400 | 3.5 ms | 8.1 ms | 69.8 ms | 113.6 ms | 266 req/s | 100% |
| `GET /trips/{id}` trip details | 400 | 3.3 ms | 5.0 ms | 76.8 ms | 108.1 ms | 251 req/s | 100% |
| `POST …/telemetry` GPS ping | 400 | 5.3 ms | 8.7 ms | 100.6 ms | 479.7 ms | 132 req/s | 100% |
| `GET …/convoy/locations` | 400 | 5.0 ms | 9.7 ms | 196.5 ms | 274.8 ms | 101 req/s | 100% |
| `GET …/expenses/dashboard` (40 expenses) | 200 | 27.6 ms | 84.1 ms | 1,962.6 ms | 3,285.8 ms | 8.8 req/s | 100% |
| `POST …/collaboration/chat` | 200 | 5.2 ms | 10.3 ms | 102.8 ms | 618.2 ms | 113 req/s | 100% |

```mermaid
xychart-beta
  title "p95 latency with 20 concurrent users (ms)"
  x-axis ["My trips", "Trip details", "GPS ping", "Convoy locations", "Chat", "Expense dashboard"]
  y-axis "milliseconds" 0 --> 3500
  bar [114, 108, 480, 275, 618, 3286]
```

**Analysis.**

- **NFR-1 (reads p95 ≤ 300 ms at 20 users): pass** for trip list (114 ms), trip details (108 ms) and convoy locations (275 ms).
- **NFR-2 (telemetry p95 ≤ 500 ms at 20 members): pass, narrowly** (480 ms). Writes on SQLite are serialised by a single file lock, so p95 grows with concurrent writers; PostgreSQL does not have this limit.
- **Expense dashboard: recorded as a performance limitation.** The dashboard is not one of the reads listed in NFR-1, but measured against the same 300 ms target it does not meet it under this load. One request alone takes 28 ms, but 20 simultaneous requests take about 2.0 s each (p95 3.3 s). The dashboard recomputes all balances and debt simplification for 20 members on every request. This is acceptable for the expected use (a group opens the dashboard occasionally, not 20 times per second), but it is recorded as a performance limitation with two follow-ups: profile the balance calculation and dashboard serialisation for repeated database work (splits are already batch-loaded), and cache the dashboard per trip until the next expense or settlement.
- No request failed in any scenario.

## 3. Front-end performance (NFT-3, NFT-4)

**Script:** `testing-artifacts/page_load_test.mjs` loads the production build (`vite preview`) five times per case and reports the median. The phone case uses a Pixel 7 profile with 4× CPU slowdown and a "fast 3G" network (150 ms latency, 1.6 Mbit/s).

| Device | Page | First contentful paint | DOM ready | Transferred |
|---|---|---|---|---|
| Desktop | `/` landing | 136 ms | 74 ms | 506 kB |
| Desktop | `/login` | 104 ms | 72 ms | 767 kB |
| Phone, throttled | `/` landing | 1,648 ms | 1,482 ms | 199 kB |
| Phone, throttled | `/login` | 1,560 ms | 1,488 ms | 199 kB |

**NFR-3 (first content within 2 s on a throttled phone): pass** (1.6 s).

On desktop the landing and sign-in pages also download destination photos (pull request #100), which is why they transfer more than the phone runs. The photos are bundled JPEGs of 80–570 kB each and do not delay the first paint, but compressing them (for example to WebP at about 100 kB) would cut desktop page weight by more than half; this is listed as a follow-up.

**Bundle (production build, gzipped).** The initial page loads `index` (52.5 kB), `vendor-react` (60.2 kB), `vendor-supabase` (59.5 kB) and the main CSS (16.3 kB): **about 172 kB of JavaScript**. Heavy parts load only when needed: `TripDetails` 55.2 kB, maps (`vendor-maps`, Leaflet) 45.4 kB, `ExpenseDashboard` 6.6 kB, `AddExpense` 3.9 kB, `TravelWorkspace` 6.3 kB, `AdminDashboard` 2.2 kB. **NFR-4 (initial JS < 250 kB gzipped): pass.**

## 4. Availability (NFR-13)

The production backend runs on Render's free tier, which stops the service after a period without traffic; the first request then takes about 40 seconds. The client handles this: `apiResilience.js` retries idempotent requests with back-off (22 unit tests) and `ServerWakeNotice` tells the user that the server is starting. This was a design constraint (C-1), not a defect; a paid instance or a scheduled health ping would remove it.

## 5. Security (NFT-5 to NFT-8)

### 5.1 Authentication and access control (NFT-5)

| Request | Expected | Actual |
|---|---|---|
| Trip details without a token | 401 | 401 |
| Trip details with a token whose signature was altered | 401 | 401 |
| Outsider opens a trip | 404 (existence hidden) | 404 |
| Outsider reads convoy locations | 403 or 404 | 403 |
| Outsider sends SOS to a trip | 403 or 404 | 403 |

In addition, `test_route_authorization.py` checks **all 96 protected routes** (98 endpoints including the public `/` and `/health`): each refuses unauthenticated requests, and each trip route refuses non-members (293 cases, all pass). `test_database_security.py` checks on PostgreSQL that the Supabase API roles cannot read any table and that Realtime channels admit only current members (116 cases, all pass).

### 5.2 Rate limiting (NFT-6)

One member, who had already sent 20 pings during the load test, sent 35 more within a minute (limit: 30 per minute). **10 were accepted and 25 refused with 429**, and the response carried a `Retry-After` header. The black-box tests confirm the other limits at their boundaries: the 6th join attempt in a minute and the 6th SOS in 10 minutes are refused (ST-13, ST-51).

### 5.3 Security headers and CORS (NFT-7)

| Header | Value | Status |
|---|---|---|
| `X-Content-Type-Options` | `nosniff` | Present |
| `X-Frame-Options` | `DENY` | Present |
| `Referrer-Policy` | `no-referrer` | Present |
| `Permissions-Policy` | `geolocation=(), camera=(), microphone=()` | Present on API responses |
| `Cross-Origin-Resource-Policy` | `same-site` | Present (set in `http_hardening.py`; not captured by the load script) |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | Production only (`production=True`); not present in this local test |
| `Content-Security-Policy` | — | **Not set** (API returns JSON only; recommended for the Vercel frontend) |
| `Cross-Origin-Opener-Policy` | — | **Not set** |

CORS allows only the configured frontend origin (`test_production_config.py`, `test_http_hardening.py`).

### 5.4 Dependency vulnerabilities (NFT-8)

| Ecosystem | Tool | Packages | Result |
|---|---|---|---|
| Frontend (npm, including dev dependencies) | `npm audit` | full lock file | **0** known vulnerabilities |
| Backend (Python) | `pip-audit -r requirements.txt` | 46 | **3** packages with advisories |

| Package | Version | Advisories | Assessment |
|---|---|---|---|
| `starlette` (pulled in by `fastapi==0.115.6`) | 0.41.3 | 7 (multipart form limits, Range header, host header URL reconstruction, static files on Windows, method dispatch) | Several do not apply (no `StaticFiles` on Windows, no form uploads: files are streamed raw). The Range-header and URL-reconstruction issues may apply. **Action: upgrade FastAPI and Starlette together to versions that contain all the fixes (Starlette 1.3.1 or later), then re-run the full test suite.** |
| `python-jose` | 3.5.0 | 1 (key confusion between HMAC and asymmetric keys) | Mitigated: the backend pins the algorithm list for each key (`HS256` with the server secret, only Supabase's asymmetric algorithms with the JWKS), so an attacker cannot switch algorithms. No fixed version exists; replacing it with `PyJWT` is recommended. |
| `ecdsa` (dependency of `python-jose`) | 0.19.2 | 1 (timing attack when **signing** with P-256) | Not applicable: the backend only verifies signatures, it never signs with ECDSA. Removed if `python-jose` is replaced. |

## 6. Privacy (NFT-9)

| Check | Evidence | Result |
|---|---|---|
| Location is shared only after the user turns it on | `locationSharingSession.test.js`, E2E "location sharing keeps running across tabs…" | Pass |
| Ghost Mode hides coordinates from other members, also in Realtime messages | `test_ghost_mode_acceptance.py`, `test_realtime_publishing.py` | Pass |
| Removed members stop receiving positions immediately | E2E "a removed member loses access immediately", epoch tests | Pass |
| Telemetry and closed SOS alerts of ended trips are deleted after the retention period | `test_retention.py` | Pass |
| A previous user's data is cleared from the device on account switch | `authIdentityTransition.test.js`, `offlineTripCache.test.js` | Pass |

## 7. Reliability (NFT-10)

| Check | Evidence | Result |
|---|---|---|
| Two conflicting SOS transitions: exactly one succeeds, the other gets 409 | `test_sos.py`, black-box ST-49 | Pass |
| Planning writes, host transfer and trip ending serialise on a row lock | `require_trip_plan_editor` (`for_update=True`); `test_trip_membership_controls.py` | Pass |
| Failed reads are retried with back-off; writes are not retried blindly | `apiResilience.test.js` (22 tests) | Pass |
| Realtime is optional: SOS falls back to database-change notifications | `sosReceiver.test.js` | Pass |
| External services down: routing, place search and weather degrade gracefully | E2E "meeting point … even when place search is down"; `test_routing.py`, `test_geocoding.py` | Pass |
| Backup can be restored into a fresh database and verified | `test_backup_restore.py` | Pass |

## 8. Offline behaviour (NFT-11)

| Check | Evidence | Result |
|---|---|---|
| Service worker caches the app shell and serves the offline page for uncached navigation | `scripts/pwa-offline.test.mjs` (7 tests) | Pass |
| A trip opened online is readable offline; write buttons are disabled | E2E "offline: saved trips stay readable, and the app recovers on reconnect" | Pass |
| RSVP changes are blocked while offline | `tripRsvpWriteGuard.test.js` | Pass |
| Travel workspace edits made offline are saved only after an explicit save on reconnect | E2E "offline travel writes require an explicit save after reconnect" | Pass |
| Map tiles offline | Not cached; grey map while offline | Known limitation |

## 9. Usability, accessibility and compatibility (NFT-12 to NFT-14)

- **Responsiveness and accessibility:** 23 pages on desktop, a 412 px phone and a 360 px phone have no sideways scrolling and have named controls and fields, and the 20 signed-in views have one main landmark and heading; phone tab targets are at least 44 px (`10_GUI_Testing`, GT-1 to GT-9). Animations respect `prefers-reduced-motion` (global CSS rule).
- **Portability:** the 29 migrations run on PostgreSQL (CI and `test_database_security.py`), and the same models run on SQLite for tests.
- **Browser compatibility:** the app was tested in Chromium and Google Chrome only: the automated suite runs in Chromium on desktop, with a Pixel 7 profile and at 360 px, and manual checks used Google Chrome. Firefox and Safari were not tested. Location sharing on iOS Safari stops when the page is in the background (a browser restriction, assumption A-2).

## 10. Open items

| Item | Recommendation |
|---|---|
| Expense dashboard slow under many simultaneous requests | Cache per trip; one query for splits |
| Starlette advisories | Upgrade FastAPI/Starlette; re-run tests |
| `python-jose` advisory | Replace with PyJWT |
| No CSP / COOP headers; `vercel.json` sets no security headers for the frontend | Add a `headers` section to `vercel.json` with a Content Security Policy, `X-Content-Type-Options` and `Referrer-Policy` |
| Cold starts on the free tier | Paid instance or scheduled health ping |
| Firefox / Safari not tested | Add Playwright `firefox` and `webkit` projects |
| Destination photos of up to 570 kB each | Compress to WebP or resize to the displayed width |
