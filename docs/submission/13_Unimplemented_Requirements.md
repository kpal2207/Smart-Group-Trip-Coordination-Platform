---
title: "Requirements Not Implemented"
subtitle: "Out-of-scope features, deferred features, partial implementations and known limitations at release"
docid: "G8-NI-001"
version: "1.0"
authors: "Group 8"
---

# Requirements Not Implemented

## 1. Purpose

This document lists what ConvoySync **does not do** at the end of Sprint 5 (3 December 2026), so that the delivered system (`01_SRS`, FR-1 to FR-62, all implemented) is not mistaken for more than it is. Items are grouped as:

- **Out of scope:** decided at the start not to build (SRS §1.2).
- **Deferred:** considered useful during the sprints but not built in time.
- **Partial:** built, but with a known gap against the original intention or a non-functional target.
- **Platform limitations:** caused by browsers or free hosting, not by our code.

For each item we give the reason and what would be needed to build it.

## 2. Out of scope

| ID | Requirement | Reason not implemented | What it would take |
|---|---|---|---|
| NI-1 | Paying or collecting money inside the app (UPI, cards) | Handling payments needs a payment provider, merchant verification and legal compliance; out of a course project's scope. Settlements are **recorded**, not paid. | Payment-gateway integration (for example a UPI intent link) and payment-status webhooks |
| NI-2 | Turn-by-turn navigation with voice guidance | Specialised products already do this; we show the route and distance (OSRM) and link out to map apps | A navigation SDK; not planned |
| NI-3 | Native Android and iOS apps | One web codebase installable as a PWA reaches both platforms with a team of web developers | React Native or Capacitor wrapper |
| NI-4 | Contacting emergency services (112) automatically | The SOS informs the **group** only. Calling emergency services automatically risks false alarms and requires agreements with authorities; the app tells the user to call 112 and can prepare an SMS to members | Not planned |

## 3. Deferred features

| ID | Requirement | Related | Reason | What it would take |
|---|---|---|---|---|
| NI-5 | **Push notifications when the app is closed** (SOS, new expense, trip ended) | FR-18 | Notifications are delivered live while the app is open, and are stored in the notification centre for later. Web Push needs VAPID keys, a push subscription table and a background sender, and iOS supports it only for installed apps. | Web Push in the service worker, `push_subscriptions` table, sending from the backend |
| NI-6 | **Currency conversion** (mixing INR and USD in one trip) | FR-29 | Each trip has one ledger currency; other currencies are refused instead of being added up wrongly. Conversion needs a rate source and rules for which day's rate to use. | Exchange-rate service; store the rate with each expense |
| NI-7 | **Receipt photos attached to expenses** | FR-28, FR-39 | Receipts can be uploaded to trip Files, but are not linked to a specific expense | `receipt_file_id` on expenses; picker in Add Expense |
| NI-8 | **Making changes while offline** in the trip workspace (queue and sync later) | FR-58 | Offline mode is read-only: write buttons are disabled. Syncing queued writes safely needs conflict rules (for example two members editing the same stop). The personal travel workspace keeps unsaved form input while the form remains open; the user must reconnect and explicitly save. | Write queue in IndexedDB, idempotency keys, conflict resolution |
| NI-9 | **Offline map tiles** | FR-58 | Map tiles come from the OpenStreetMap tile server, whose usage policy forbids bulk downloading; offline, the map is grey while the rest of the trip is readable | Licensed tile provider with an offline-download policy |
| NI-10 | **Invitations by email** | FR-10 | Members join with a code or link shared in the group's own chat app; sending email needs a mail provider and handling of bounces and spam | Transactional email service |
| NI-11 | **Deleting one's own account** from the app | — | Users can leave trips; full account deletion (including Supabase Auth identity and their expenses in other people's ledgers) needs a policy for shared financial history | Anonymise the user in ledgers, delete Auth identity via service role |
| NI-12 | **Multiple languages** | — | All text is in English; no translation framework was set up | i18n library and translated strings |
| NI-13 | Recurring expenses (for example a daily car rental) | FR-28 | Each expense is entered once; trips are short | Recurrence rule on expenses |

## 4. Partially met requirements and known limitations

| ID | Requirement | Status in the final release | Evidence | Follow-up |
|---|---|---|---|---|
| PM-1 | **100% unit-test code coverage** (course target) | Backend 93.2% (line + branch), frontend utilities 94.3% lines; 54 of 85 backend files at 100% | `08_Unit_Testing` §5 | Tests listed in `08_Unit_Testing` §7 |
| PM-2 | **Response time** for the expense dashboard (not in NFR-1's list; measured against its 300 ms target) | p95 3.3 s with 20 simultaneous requests on SQLite (target 300 ms); 84 ms for a single user | `12_NonFunctional_Testing` §2 | Profile the balance calculation and dashboard serialisation for repeated database work (splits are already batch-loaded); then cache the dashboard per trip if needed |
| PM-3 | **Mutation score** | First run on the release: 66.9% raw, 69.3% adjusted. After the follow-up tests (pull requests #96, #98, #99, #101), on the final `main`: **94.2% raw, 98.2% adjusted**; four of six modules at 100%. Five mutants still need two short tests (the Smart Stops window and message; a trip with three debtors and three creditors) and two need PostgreSQL row-locking tests | `11_Mutation_Testing` §5 | The tests listed in §5.1 |
| PM-4 | **Security headers** | API sends five hardening headers (plus HSTS in production); no `Content-Security-Policy` or `Cross-Origin-Opener-Policy`, and `frontend/vercel.json` sets no security headers | `12_NonFunctional_Testing` §5.3 | `headers` section in `vercel.json` |
| PM-5 | **Dependency vulnerabilities** | Frontend 0; backend: advisories for `starlette` 0.41.3, `python-jose` 3.5.0, `ecdsa` 0.19.2 (assessed as partly or not applicable) | `12_NonFunctional_Testing` §5.4 | Upgrade FastAPI/Starlette; replace `python-jose` with PyJWT |
| PM-6 | **Browser compatibility** | Tested in Chromium and Google Chrome only (desktop, a 412 px phone profile and the 360 px minimum phone width); Firefox and Safari were not tested | `10_GUI_Testing` | Playwright Firefox and WebKit projects |
| PM-7 | **Automated colour-contrast checks** | Contrast reviewed on screenshots only | `10_GUI_Testing` GUI-4 | axe-core in the GUI tests |
| PM-8 | **Trip open on its last day** | Works as intended (trip ends after its end date). The boundary had no automated test at release; it was found by mutation testing | `11_Mutation_Testing`, `08_Unit_Testing` UT-L4 | Done: test added in pull request #99 |
| PM-9 | **Unused code** | Two helper copies in `dependencies/trip_access.py` are never called | `08_Unit_Testing` §5.2 | Remove them |
| PM-10 | **Removing a member with an open balance** (FR-15, FR-31) | Defect in the release: the removed member's balance dropped out of the ledger, so the trip could not be settled. Found by mutation analysis | `11_Mutation_Testing` §4.8 | Fixed in `develop` by pull request #96 (removal refused until the member settles up). Ledgers of trips affected before the fix still need repair |
| PM-11 | **Photo credits** | The eight destination photos (pull request #100) are public domain or licensed CC0, CC BY and CC BY-SA; their credits are recorded in `frontend/src/utils/destinationPhotos.js` but not shown in the interface, and the CC BY and CC BY-SA licences require visible attribution | `14_UI_UX_Design` §4 | Show the photographer and licence under each photo, or on an About page |

## 5. Platform limitations

| ID | Limitation | Cause | Effect for users | Mitigation in the app |
|---|---|---|---|---|
| PL-1 | Location sharing stops when the phone screen is off or the browser is in the background | Browsers do not allow web pages to read GPS in the background (assumption A-2) | Members may appear "stale" on the convoy map | Markers older than the stale limit are drawn as stale; sharing resumes automatically when the page becomes visible again |
| PL-2 | First request after a quiet period takes about 40 s | Render free tier stops idle services (constraint C-1) | Slow first load | "Server is waking up" notice and automatic retries (US-51) |
| PL-3 | Routing, place search, smart stops and weather depend on free public services (OSRM demo server, Nominatim, Overpass, Open-Meteo) | No paid API budget | These features may be slow or unavailable | Server-side rate limits and caching; the app keeps working without them (manual coordinates, straight-line distance) |
| PL-4 | Free Supabase project limits (database size, Realtime connections, storage) | Free tier | Enough for a class demo, not for public launch | Retention deletes old telemetry (FR-61) |

## 6. Summary

The SRS tracks 62 functional requirements. This document records the remaining limitations and gaps in verification. The items above are either deliberately outside the product (§2), useful extensions that did not fit into five sprints (§3), quality targets we measured and did not fully reach (§4), or limits of the platforms we use (§5). We chose to report the measured gaps rather than adjust the targets after measuring.
