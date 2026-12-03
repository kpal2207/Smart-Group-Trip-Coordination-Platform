---
title: "System and Acceptance Testing"
subtitle: "Black-box test cases (equivalence partitioning, boundary values, state) and acceptance tests per user story"
docid: "G8-ST-001"
version: "1.0"
authors: "Manthan (system and acceptance testing); Kavish (travel workspace acceptance tests)"
---

# System and Acceptance Testing

## 1. Summary

| Level | Technique | Tool | Cases | Result |
|---|---|---|---|---|
| System (black box, API) | Equivalence partitioning, boundary value analysis, state transitions | Python script over HTTP (`testing-artifacts/blackbox_system_test.py`) | 55 | **55 passed** |
| Acceptance (black box, browser) | User journeys derived from user stories | Playwright, Chromium, desktop 1440×900 | 35 | **34 passed**, 1 phone-only check skipped on desktop by design |
| Acceptance on phone layout | Layout and navigation checks | Playwright, Pixel 7 profile (412 px) and the smallest supported phone width (360 px) | 4 + 4 | **8 passed** |
| **Browser tests, total** | | | **43 run** | **42 passed**, 1 skipped by design |

All runs used the final `main` (commit 59689be, the merge of pull request #102) on 3 December 2026, in Chromium and Google Chrome. Results files: `testing-artifacts/blackbox-results.md`, `testing-artifacts/playwright-results.txt`.

## 2. Test environment

System tests run the **real application**: the production FastAPI code and the production React build served by Vite, in a real browser. Only the data store and identity provider are replaced, so tests never touch Supabase or production data:

- `backend/scripts/e2e_server.py` starts the real API on a **new SQLite file in a temporary folder**, pins every setting (so `backend/.env` is never read) and accepts only locally signed test tokens.
- `frontend/e2e/support.js` emulates Supabase Auth by giving the browser such a token, and creates users, trips and data through the public API, exactly as a user would.
- External services (OSRM, Overpass, Nominatim, weather) are pointed at an unreachable address, so the tests also verify the fallbacks.

```
cd frontend
npx playwright install chromium
npx playwright test                  # starts both servers, runs desktop and mobile projects
```

## 3. Black-box test design

The tester used only the requirements in `01_SRS`. For each input the valid and invalid **equivalence classes** were identified, and test values were chosen at the **boundaries** (minimum, maximum, just outside). Role-based classes (outsider, member, host) and **state-based** cases (actions on ended trips, repeated SOS transitions) complete the set.

### 3.1 Equivalence classes and boundaries

| Input (requirement) | Valid classes | Invalid classes | Boundary values tested |
|---|---|---|---|
| Trip title (FR-8) | 1–200 characters | empty; more than 200 | 0, 200, 201 |
| Trip dates (FR-8) | end ≥ start | end < start | end = start, end = start − 1 |
| Join code (FR-10) | existing code | unknown code; more than 5 attempts per minute | 6th attempt |
| Caller role (FR-12, BR-3) | member; host for host-only actions | no token; bad signature; outsider; member on host-only action | — |
| Expense amount (FR-28) | > 0 with 2 decimals | 0; negative | 0.01, 0.00, −5 |
| Currency (FR-28, FR-29) | 3-letter code equal to the trip ledger currency | 2 letters; different currency from ledger | `RS`, `USD` after `INR` |
| Split (FR-28) | percentages sum 100; custom sum = amount | sum ≠ 100; sum ≠ amount | 99.99 %, total + 0.01 |
| Latitude / longitude (DR-1) | −90..90 / −180..180 | outside the range | 90, 90.0001, −180, −180.1 |
| Speed / heading (DR-1) | speed ≥ 0; heading 0..360 | negative speed; heading > 360 | −0.1, 360, 360.5 |
| Chat message (FR-35) | 1–1000 characters after trimming | empty or spaces only; > 1000 | 1, 1000, 1001 |
| Poll options (FR-37) | 2–8 | fewer than 2; more than 8 | 1, 2, 8, 9 |
| File (FR-39) | allowed type, content matches, ≤ 5 MiB | other extension; content does not match; > 5 MiB | exactly 5 MiB, 5 MiB + 1 byte |
| SOS rate (FR-52) | ≤ 5 per 10 minutes | 6th within 10 minutes | 5th, 6th |
| Trip state (BR-4) | active trip | ended trip (writes refused; settlements allowed) | — |

### 3.2 Test cases and results

| ID | Req. | Technique | Input | Expected | Actual | Result |
|---|---|---|---|---|---|---|
| ST-1 | FR-8 | EP valid | title 'Goa', end after start | 201 | 201 | Pass |
| ST-2 | FR-8 | BVA min-1 | title '' (empty) | 422 | 422 | Pass |
| ST-3 | FR-8 | BVA max | title 200 characters | 201 | 201 | Pass |
| ST-4 | FR-8 | BVA max+1 | title 201 characters | 422 | 422 | Pass |
| ST-5 | FR-8 | BVA | end date = start date (1-day trip) | 201 | 201 | Pass |
| ST-6 | FR-8 | BVA | end date = start date − 1 | 422 | 422 | Pass |
| ST-7 | FR-10 | EP valid | correct join code | 200 or 201 | 200 | Pass |
| ST-8 | FR-10 | EP invalid | unknown code 'ZZZZZZZZ' | 404 | 404 | Pass |
| ST-9 | FR-12 | EP invalid | outsider opens the trip | 404 | 404 | Pass |
| ST-10 | NFR-5 | EP invalid | no token | 401 | 401 | Pass |
| ST-11 | NFR-5 | EP invalid | token with altered signature | 401 | 401 | Pass |
| ST-12 | BR-3 | EP invalid | member tries to end the trip | 403 | 403 | Pass |
| ST-13 | FR-10 | BVA max+1 | 6th join attempt within 60 s | 429 | 429 | Pass |
| ST-14 | FR-28 | BVA min | amount 0.01 | 201 | 201 | Pass |
| ST-15 | FR-28 | BVA min-1 | amount 0.00 | 422 | 422 | Pass |
| ST-16 | FR-28 | EP invalid | amount −5 | 422 | 422 | Pass |
| ST-17 | FR-28 | EP invalid | currency 'RS' (2 letters) | 422 | 422 | Pass |
| ST-18 | FR-29 | EP invalid | currency USD after the ledger is INR | 400 or 409 or 422 | 409 | Pass |
| ST-19 | FR-28 | BVA | percentages 50 + 50 = 100 | 201 | 201 | Pass |
| ST-20 | FR-28 | BVA max-1 | percentages 50 + 49.99 = 99.99 | 400 or 422 | 422 | Pass |
| ST-21 | FR-28 | EP valid | custom 60 + 40 = 100 | 201 | 201 | Pass |
| ST-22 | FR-28 | BVA | custom 60 + 40.01 ≠ 100 | 400 or 422 | 422 | Pass |
| ST-23 | DR-1 | BVA max | latitude 90 | 201 | 201 | Pass |
| ST-24 | DR-1 | BVA max+ | latitude 90.0001 | 422 | 422 | Pass |
| ST-25 | DR-1 | BVA min | longitude −180 | 201 | 201 | Pass |
| ST-26 | DR-1 | BVA min− | longitude −180.1 | 422 | 422 | Pass |
| ST-27 | DR-1 | BVA min− | speed −0.1 km/h | 422 | 422 | Pass |
| ST-28 | DR-1 | BVA max | heading 360 | 201 | 201 | Pass |
| ST-29 | DR-1 | BVA max+ | heading 360.5 | 422 | 422 | Pass |
| ST-30 | NFR-6 | EP invalid | outsider reads convoy locations | 403 or 404 | 403 | Pass |
| ST-31 | FR-35 | BVA min | chat message 1 character | 201 | 201 | Pass |
| ST-32 | FR-35 | BVA max | chat message 1000 characters | 201 | 201 | Pass |
| ST-33 | FR-35 | BVA max+1 | chat message 1001 characters | 422 | 422 | Pass |
| ST-34 | FR-35 | EP invalid | chat message of spaces only | 422 | 422 | Pass |
| ST-35 | FR-37 | BVA min-1 | poll with 1 option | 422 | 422 | Pass |
| ST-36 | FR-37 | BVA min | poll with 2 options | 201 | 201 | Pass |
| ST-37 | FR-37 | BVA max | poll with 8 options | 201 | 201 | Pass |
| ST-38 | FR-37 | BVA max+1 | poll with 9 options | 422 | 422 | Pass |
| ST-39 | BR-3 | EP invalid | member creates a poll | 403 | 403 | Pass |
| ST-40 | FR-39 | EP valid | ticket.pdf with PDF content | 201 | 201 | Pass |
| ST-41 | FR-39 | BVA max | PDF of exactly 5 MiB | 201 | 201 | Pass |
| ST-42 | FR-39 | BVA max+1 | PDF of 5 MiB + 1 byte | 413 | 413 | Pass |
| ST-43 | FR-39 | EP invalid | setup.exe | 422 | 422 | Pass |
| ST-44 | FR-39 | EP invalid | photo.png containing HTML | 422 | 422 | Pass |
| ST-45 | FR-49 | EP invalid | outsider sends SOS | 403 or 404 | 403 | Pass |
| ST-46 | FR-49 | EP valid | member sends SOS | 201 | 201 | Pass |
| ST-47 | FR-50 | EP invalid | member acknowledges (not host) | 403 | 403 | Pass |
| ST-48 | FR-50 | EP valid | host resolves | 200 | 200 | Pass |
| ST-49 | FR-50 | State | host resolves the same alert again | 409 | 409 | Pass |
| ST-50 | FR-52 | BVA max | 5th SOS within 10 minutes | 201 | 201 | Pass |
| ST-51 | FR-52 | BVA max+1 | 6th SOS within 10 minutes | 429 | 429 | Pass |
| ST-52 | FR-16 | EP valid | host ends the trip | 200 | 200 | Pass |
| ST-53 | BR-4 | State | expense on ended trip | 409 | 409 | Pass |
| ST-54 | FR-46 | State | GPS ping on ended trip | 409 | 409 | Pass |
| ST-55 | BR-4 | State | settlement on ended trip still allowed | 201 | 201 | Pass |


Technique: EP = equivalence partitioning, BVA = boundary value analysis, State = state-transition testing.

## 4. Acceptance testing

Acceptance tests check that each user story's acceptance criteria hold from the user's point of view, through the browser. Every test signs in real (test) users, clicks through the interface and checks what is visible on screen; several tests use two or three browser contexts at once to check what other members see.

| ID | Acceptance test (Playwright) | User stories | Result |
|---|---|---|---|
| AT-1 | A new traveller signs up and lands on their dashboard | US-1 | Pass |
| AT-2 | A returning traveller signs in; a wrong password is refused | US-2 | Pass |
| AT-3 | Signed-out visitors are sent to sign in | US-8 | Pass |
| AT-4 | A host creates a trip and an invited friend joins through the link | US-5, US-6, US-7 | Pass |
| AT-5 | A wrong join code is explained, not silently ignored | US-6 | Pass |
| AT-6 | The host ends the trip after confirming, and members see it ended | US-11 | Pass |
| AT-7 | Host transfer moves permissions to the new host | US-10 | Pass |
| AT-8 | The host adds an itinerary stop and members see it | US-13 | Pass |
| AT-9 | Bookings: the host records a stay | US-19 | Pass |
| AT-10 | Expenses: a member logs a cost in rupees and balances use rupees | US-21, US-23, US-27 | Pass |
| AT-11 | Celebrates only after the last cent is settled | US-25 | Pass |
| AT-12 | An ended trip keeps its expense history read-only but still settles up | US-11, US-25 | Pass |
| AT-13 | The host sets the meeting point with the map picker, even when place search is down | US-18 | Pass |
| AT-14 | Collaboration board: chat, notes and links each have their own column | US-28, US-29 | Pass |
| AT-15 | Members share a file and the host downloads it | US-32 | Pass |
| AT-16 | Convoy positions from authorised members appear on the live convoy screen | US-34, US-35 | Pass |
| AT-17 | Location sharing keeps running across tabs and Ghost Mode survives GPS toggles | US-36, US-38 | Pass |
| AT-18 | The development build can start and stop the convoy simulation | US-39 | Pass |
| AT-19 | An SOS reaches the host's alerts and notifications, not outsiders | US-40, US-41, US-12 | Pass |
| AT-20 | A removed member loses access immediately | US-10 | Pass |
| AT-21 | Outsiders cannot open another group's trip | US-8 | Pass |
| AT-22 | Offline: saved trips stay readable, and the app recovers on reconnect | US-50, US-49 | Pass |
| AT-23 | Unknown pages show a friendly way back | — (usability) | Pass |
| AT-24 | The travel workspace saves a collection, tracks leave, and writes a linked journey (`travel.spec.js`, Kavish) | US-46, US-47, US-48 | Pass |
| AT-25 | A journey edit keeps its linked trips when the trip list temporarily fails | US-47 | Pass |
| AT-26 | Unsaved travel form input is kept while the form stays open, and is saved explicitly after reconnecting | US-50 | Pass |
| AT-27 | Signed-in user reaches the dashboard (smoke test) | US-2 | Pass |
| AT-28–30 | Signed-in and public pages fit the screen; planner map priority (desktop; the phone-navigation check is skipped on desktop) | NFR-14 (see `10_GUI_Testing`) | Pass |
| AT-31 | Smart Stops searches a chosen location without GPS or a meeting point | US-16 | Pass |
| AT-32 | Smart Stops hides results already shown once the meeting point changes | US-16 | Pass |
| AT-33 | Smart Stops discards a search still in progress when the meeting point changes | US-16 | Pass |
| AT-34 | Destination photos load, fall back to a nearby or default picture when an image URL is broken, and the trip details layout fits the screen (`verify-photos-and-layout.spec.js`, Rahul) | — (usability) | Pass |

### 4.1 Stories accepted by other evidence

Some stories are hard to drive end-to-end in a browser without real external services or real time passing. Their acceptance criteria are checked by the API-level and unit tests below; the items marked *demo* are also to be shown in the live demo on the deployed site.

| Stories | Evidence |
|---|---|
| US-3 password reset | Supabase-hosted email flow; *demo* |
| US-4 sign-out clears data | `authIdentityTransition.test.js` (logout clears the previous account's cache), `offlineTripCache.test.js` (sign-out removes only that user's saved trips) |
| US-9 RSVP and deadline | `test_rsvp.py` |
| US-14, US-17, US-20 saved places, next stop and weather, transport | `test_itinerary.py`, `test_bookings_and_transport.py` |
| US-15, US-16 routes and smart stops | `test_routing.py`, `test_smart_stops.py` (OSRM and Overpass mocked); *demo* |
| US-22, US-24, US-26 splits, disputes, nudges | `test_expense.py`, `test_percentage_and_nudge.py`, black-box ST-19 to ST-22 |
| US-30, US-31, US-33 polls, lists, journal | `test_lists_and_collaboration.py`, `test_trip_files_and_journal.py`, ST-35 to ST-39 |
| US-37 separation alerts | `geolocation.test.js` hysteresis tests; demo with the convoy simulator |
| US-42, US-43, US-44 SOS handling, SMS fallback, rate limit | `test_sos.py`, `sosSender.test.js`, ST-46 to ST-51 |
| US-45 Atlas | `test_travel_workspace.py`; screenshots in `14_UI_UX_Design` |
| US-51 server wake notice | `apiResilience.test.js`; *demo* (Render cold start) |
| US-52 admin reports | `test_admin_reporting.py` |
| US-53, US-54 retention, backup and restore | `test_retention.py`, `test_backup_restore.py` |

## 5. Defects and observations

No test failed on the final `main`. During this final test cycle the following were observed and recorded; none blocks release:

| ID | Observation | Severity | Status |
|---|---|---|---|
| OBS-1 | With 20 users requesting the dashboard at the same time, the 40-expense dashboard takes about 2.0 s (median) and 3.3 s (p95) on SQLite, because balances are recomputed on every request; see NFT-1 in `12_NonFunctional_Testing` | Low | Follow-up: cache the dashboard per trip (`13_Unimplemented_Requirements`, PM-2) |
| OBS-2 | The backend does not send `Content-Security-Policy` or `Cross-Origin-Opener-Policy` headers (the API returns JSON only) | Low | Follow-up (see `13_Unimplemented_Requirements`) |
| OBS-3 | A trip whose end date is today is treated as still open, as intended, but no automated test checks this boundary | Low | Found by mutation testing; test added in pull request #99 (`test_trip_lifecycle.py`) |
| OBS-4 | Removing a member with an open balance dropped their balance from the ledger, so the trip could not be settled (found by mutation analysis, `11_Mutation_Testing` §4.8) | Medium | Fixed in pull request #96 |
