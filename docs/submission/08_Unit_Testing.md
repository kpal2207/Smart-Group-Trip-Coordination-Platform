---
title: "Unit Testing Report"
subtitle: "White-box unit and API integration testing with PyTest, Node test runner and Vitest; code coverage"
docid: "G8-UT-001"
version: "1.0"
authors: "Each module owner for their tests; report compiled by Manthan"
---

# Unit Testing Report

## 1. Summary

| Suite | Tool | Test files | Test cases executed | Result | Coverage |
|---|---|---|---|---|---|
| Backend unit, API integration and database tests | PyTest 8 + pytest-cov | 40 | **913** | 913 passed, 0 failed | **93.2%** line + branch (3,513 / 3,696 statements, 646 / 768 branches) |
| Frontend logic unit tests | Node.js test runner (`node --test`) | 31 | **309** | 309 passed, 0 failed | **94.3%** lines, 82.9% branches, 90.3% functions |
| Frontend component tests | Vitest + Testing Library | 1 | **9** | 9 passed, 0 failed | (rendering checks, not measured) |
| **Total** | | **72** | **1,231** | **all passed** | |

Measured on the final `main` (commit 59689be, the merge of pull request #102) on 3 December 2026, on Linux with Python 3.14 and Node.js 22. The PostgreSQL tests ran against a disposable local PostgreSQL server; without it they are skipped. The coverage reports are in `testing-artifacts/` (`coverage-backend.txt`, `coverage-frontend.txt`). The release-day measurement (merge of pull request #91: 848 backend cases, 92.5% backend coverage) is the figure quoted in the contribution form; the difference comes from the tests added afterwards in pull requests #96, #98, #99, #100 and #101.

**About the 100% coverage target.** The course asks for 100% code coverage. We did not reach it: backend coverage is 93.2% and frontend logic coverage is 94.3%. 54 of 85 backend files and 17 of 30 frontend modules have 100% line coverage. The uncovered code is listed in §5.2 with the reason for each gap. Most of it is error handling for failures the in-memory test setup does not produce (Supabase JWKS download, PostgreSQL-only paths). Some gaps are real missing tests, which we list as follow-up work in §7. We report the real figures rather than excluding these lines from measurement.

## 2. How unit testing was done

### 2.1 Approach

Testing is **white box**: the tests are written by the module owner, who knows the code, and are designed to execute every statement and both outcomes of every decision. Each owner tested their own module (see the Contribution Document). Three kinds of test sit at this level:

- **Unit tests** call one function or module directly. External services (OSRM, Overpass, Nominatim, Supabase Storage, Supabase Realtime, the clock) are replaced by fakes, so the tests are fast and repeatable.
- **API integration tests** call real endpoints through FastAPI's `TestClient` against an in-memory SQLite database created from the models. They check status codes, response bodies, permissions (outsider, member, host) and side effects in the database.
- **Database tests** run the real Alembic migrations and RLS policies on a disposable PostgreSQL server.

### 2.2 Test infrastructure

| Item | Purpose | Owner |
|---|---|---|
| `backend/tests/conftest.py` | Creates a fresh in-memory database per test, a `TestClient`, signed test tokens (`auth_headers`), and resets rate limiters; pins every setting so `backend/.env` is never read | Ruhan |
| `backend/tests/postgres_harness.py` | Creates and drops a throwaway PostgreSQL database per test module; runs migrations up and down | Mrunali |
| Fakes for external services | `httpx` mock transports for OSRM, Overpass and Nominatim; fake Storage client; captured Realtime `_send` | Kavish, Ruhan |
| Injectable clocks | `now=` parameters in services; `clock` / `timestamp` options in frontend factories | All |
| `frontend/package.json` `test:unit` | Lists every Node test file explicitly | Rahul |
| `frontend/vitest.config.js` | jsdom environment for component tests | Bhavin |
| GitHub Actions `main.yml` | Runs all suites on pull requests and pushes to `develop` and `main` that change code or workflows | Rahul |

### 2.3 How to run

```
cd backend
pip install -r requirements.txt pytest pytest-cov
python -m pytest tests/ --cov=app --cov-branch --cov-report=term-missing

# optional: include the PostgreSQL tests
export CONVOYSYNC_TEST_POSTGRES_ADMIN_URL=postgresql+psycopg2://postgres@127.0.0.1:55432/postgres

cd ../frontend
npm ci
npm test                                    # unit tests
node --test --experimental-test-coverage $(node -p "require('./package.json').scripts['test:unit'].slice(12)")
npx vitest run                              # component tests
```

## 3. Backend test inventory

"Functions" is the number of test functions in the file (pytest fixtures whose names start with `test_` are not counted). "Cases" is the number of test cases PyTest actually executed: parametrised tests run once per parameter set, for example `test_route_authorization.py` runs its 7 test functions against all 98 routes, giving 293 cases.

| Test file | Owner | Type | Functions | Cases |
|---|---|---|---|---|
| `test_auth.py` | Ruhan | API integration | 38 | 58 |
| `test_route_authorization.py` | Ruhan | API integration | 7 | 293 |
| `test_http_hardening.py` | Ruhan | API integration | 7 | 7 |
| `test_sos.py` | Ruhan | API integration | 15 | 15 |
| `test_geocoding.py` | Ruhan | API integration (Nominatim mocked) | 7 | 7 |
| `test_realtime_publishing.py` | Ruhan | Unit | 13 | 16 |
| `test_rate_limits.py` | Ruhan | Unit and API integration (PR #98) | 13 | 17 |
| `test_ledger.py` | Ruhan | API integration (PR #101) | 16 | 16 |
| `test_trip_lifecycle.py` | Ruhan | Unit (PR #99) | 4 | 9 |
| `test_trip.py` | Kanika | API integration | 25 | 25 |
| `test_rsvp.py` | Kanika | API integration | 6 | 6 |
| `test_trip_membership_controls.py` | Kanika | API integration | 14 | 14 |
| `test_telemetry.py` | Kanika | API integration | 10 | 15 |
| `test_ghost_mode_acceptance.py` | Kanika | API integration | 3 | 3 |
| `test_lists_and_collaboration.py` | Kanika | API integration | 5 | 5 |
| `test_travel_workspace.py` | Kavish | API integration | 3 | 3 |
| `test_trip_join_rate_limit.py` | Kanika | Unit | 6 | 7 |
| `test_expense.py` | Kavish | API integration | 11 | 12 |
| `test_expense_currency.py` | Kavish | API integration | 7 | 7 |
| `test_costs.py` | Kavish | API integration | 4 | 4 |
| `test_itinerary.py` | Kavish | API integration | 10 | 11 |
| `test_bookings_and_transport.py` | Kavish | API integration | 4 | 4 |
| `test_trip_files_and_journal.py` | Kavish | API integration | 3 | 3 |
| `test_routing.py` | Kavish | Unit (OSRM mocked) | 5 | 7 |
| `test_smart_stops.py` | Kavish | Unit (Overpass mocked) | 12 | 15 |
| `test_trip_file_storage.py` | Kavish | Unit (Storage mocked) | 33 | 56 |
| `test_percentage_and_nudge.py` | Kaushal | API integration (black box) | 7 | 7 |
| `test_production_config.py` | Rahul | Configuration | 3 | 3 |
| `test_admin_reporting.py` | Manthan | API integration | 7 | 17 |
| `test_cross_feature_sprint4.py` | Manthan | API integration | 1 | 1 |
| `test_backup_restore.py` | Manthan | Unit | 19 | 20 |
| `test_database_security.py` | Mrunali | Database (PostgreSQL) | 33 | 116 |
| `test_user_bootstrap.py` | Mrunali | Database / model | 13 | 16 |
| `test_trip_sprint3_model.py` | Mrunali | Model | 7 | 7 |
| `test_convoy_telemetry_model.py` | Mrunali | Model | 12 | 18 |
| `test_startup.py` | Mrunali | Model | 2 | 4 |
| `test_retention.py` | Mrunali | Unit | 6 | 8 |
| `test_seed_convoy_data.py` | Mrunali | Unit | 1 | 1 |
| `test_seed_convoy_data_safety.py` | Mrunali | Unit | 8 | 13 |
| `test_check_dev_target.py` | Mrunali | Unit | 16 | 47 |
| **Total (40 files)** | | | **416** | **913** |

## 4. Frontend test inventory

| Test file (`src/utils/` unless stated) | Owner | Tests |
|---|---|---|
| `geolocation.test.js` | Jay | 52 |
| `convoyMapUtils.test.js` | Jay | 23 |
| `locationSharingSession.test.js` | Jay | 13 |
| `gpsTelemetry.test.js` | Jay | 10 |
| `realtimeChannels.test.js`, `tripRealtime.test.js` | Jay | 4 + 5 |
| `collaboration.test.js`, `tripFiles.test.js`, `tripFileDownload.test.js` | Jay | 2 + 5 + 4 |
| `convoySimulator.test.js` | Manthan | 43 |
| `sosSender.test.js`, `sosReceiver.test.js` | Kaushal | 18 + 11 |
| `tripOverview.test.js`, `tripTiming.test.js`, `tripRecords.test.js` | Kaushal | 11 + 5 + 4 |
| `tripRouteUtils.test.js` | Rahul | 16 |
| `itineraryCalendar.test.js`, `itineraryDrive.test.js`, `locationPicker.test.js`, `money.test.js`, `apiUrl.test.js` | Rahul | 1 + 2 + 4 + 2 + 3 |
| `destinationPhotos.test.js` | Rahul | 6 |
| `apiResilience.test.js`, `authIdentityTransition.test.js` | Ruhan | 22 + 7 |
| `scripts/pwa-offline.test.mjs` | Bhavin | 7 |
| `offlineTripCache.test.js`, `offlineTripQueries.test.js`, `offlineAuthProfile.test.js` | Bhavin | 9 + 9 + 3 |
| `tripRsvpWriteGuard.test.js`, `backendApiAccess.test.js`, `destinationScene.test.js` | Bhavin | 4 + 2 + 2 |
| `components/__tests__/ui.component.test.jsx` (Vitest) | Bhavin | 9 |
| **Total** | | **309 + 9** |

## 5. Code coverage results

### 5.1 Backend coverage by owner

Line + branch coverage combines statements and decision outcomes (pytest-cov `--cov-branch`).

| Owner | Modules | Statements | Covered | Branches | Covered branches | Line + branch coverage |
|---|---|---|---|---|---|---|
| Ruhan | 16 | 669 | 623 | 148 | 120 | 90.9% |
| Kanika | 14 | 730 | 699 | 156 | 132 | 93.8% |
| Kavish (including the travel workspace) | 29 | 1,570 | 1,488 | 374 | 316 | 92.8% |
| Mrunali (models, bootstrap, retention) | 18 | 585 | 561 | 76 | 64 | 94.6% |
| Manthan (admin reporting) | 3 | 136 | 136 | 14 | 14 | 100.0% |
| **Total** | **80** | **3,690** | **3,507** | **768** | **646** | **93.2%** |

The owner table leaves out `schemas/__init__.py` (6 re-export statements), so its total differs slightly from the overall figure.

### 5.2 Backend modules below 90%

| Module | Coverage | Uncovered code and reason |
|---|---|---|
| `database.py` | 70.0% | PostgreSQL engine creation and the production `get_db` session generator; tests use SQLite and override `get_db` |
| `services/auth.py` | 72.4% | Downloading and caching the Supabase JWKS and its failure paths; tests sign tokens locally and stub the key set |
| `dependencies/trip_access.py` | 74.2% | Two helper copies (`require_trip_plan_editor`, `require_open_trip_member`) that routers import from other modules, so this copy is never called: dead code to remove |
| `routers/expense.py`, `services/expense/expenses.py`, `services/expense/disputes.py` | 77–78% | **Missing tests:** accepting an expense through the API, marking one notification as read, and the host resolving a dispute by keeping the split. Also error branches: dispute of a non-existent expense, invalid split type after schema validation |
| `db_bootstrap.py` | 79.9% | Branches for legacy `users` table layouts that only exist in old databases |
| `config.py` | 83.1% | Locating a built frontend folder for optional static serving |
| `schemas/expense.py`, `schemas/sos.py`, `main.py` | 86–87% | Validator error messages and the production-only branch that disables API docs |
| `services/geocoding.py` | 89.2% | Malformed upstream responses |

### 5.3 Frontend coverage by module

The table excludes the test files themselves and build scripts.

| Owner | Module (`src/utils/`) | Lines | Branches | Functions |
|---|---|---|---|---|
| Bhavin | `apiResilience.js` | 98.51% | 89.02% | 92.00% |
| Bhavin | `authIdentityTransition.js` | 97.56% | 82.35% | 100.00% |
| Bhavin | `backendApiAccess.js` | 100.00% | 100.00% | 100.00% |
| Bhavin | `destinationScene.js` | 100.00% | 100.00% | 100.00% |
| Bhavin | `offlineAuthProfile.js` | 100.00% | 100.00% | 100.00% |
| Bhavin | `offlineTripCache.js` | 68.00% | 86.49% | 68.00% |
| Bhavin | `offlineTripQueries.js` | 77.72% | 66.07% | 92.86% |
| Bhavin | `tripRsvpWriteGuard.js` | 100.00% | 83.33% | 100.00% |
| Jay | `collaboration.js` | 100.00% | 100.00% | 100.00% |
| Jay | `convoyMapUtils.js` | 99.60% | 89.62% | 100.00% |
| Jay | `geolocation.js` | 95.28% | 85.86% | 95.24% |
| Jay | `gpsTelemetry.js` | 100.00% | 100.00% | 100.00% |
| Jay | `locationSharingSession.js` | 100.00% | 78.67% | 95.45% |
| Jay | `realtimeChannels.js` | 100.00% | 100.00% | 100.00% |
| Jay | `tripFileDownload.js` | 93.75% | 92.86% | 100.00% |
| Jay | `tripFiles.js` | 100.00% | 78.95% | 100.00% |
| Jay | `tripRealtime.js` | 100.00% | 90.48% | 90.00% |
| Kaushal | `convoySimulator.js` | 98.73% | 91.07% | 100.00% |
| Kaushal | `sosReceiver.js` | 93.59% | 71.09% | 86.67% |
| Kaushal | `sosSender.js` | 92.51% | 76.69% | 75.00% |
| Kaushal | `tripOverview.js` | 93.31% | 75.86% | 100.00% |
| Kaushal | `tripRecords.js` | 100.00% | 60.00% | 100.00% |
| Kaushal | `tripTiming.js` | 100.00% | 76.74% | 100.00% |
| Rahul | `apiUrl.js` | 100.00% | 100.00% | 100.00% |
| Rahul | `destinationPhotos.js` | 100.00% | 90.00% | 100.00% |
| Rahul | `itineraryCalendar.js` | 100.00% | 90.91% | 100.00% |
| Rahul | `itineraryDrive.js` | 95.00% | 78.57% | 100.00% |
| Rahul | `locationPicker.js` | 100.00% | 93.55% | 100.00% |
| Rahul | `money.js` | 100.00% | 86.67% | 100.00% |
| Rahul | `tripRouteUtils.js` | 93.38% | 84.76% | 91.67% |
| **All** | **30 modules** | **94.33%** | **82.93%** | **90.28%** |

Branch coverage is lower than line coverage mainly in defensive defaults (`options.x ?? default`), optional browser APIs that are absent under Node (vibration, `navigator.onLine`), and `localStorage` failure paths in `offlineTripCache.js` and `offlineTripQueries.js`.

## 6. White-box test case design (examples)

Each example shows how test cases were derived from the code's control flow so that every statement and every decision outcome runs at least once. Path IDs refer to the decisions in the code.

### 6.1 `trip_end_reason(trip_status, end_date, today)` (Kanika), `backend/app/trip_lifecycle.py`

```
if trip_status == "ended":                       # D1
    return "host"
if end_date is not None and end_date < today:    # D2 (two conditions)
    return "scheduled"
return None
```

| TC | Input | Decision outcomes | Expected | Automated in |
|---|---|---|---|---|
| UT-L1 | status `ended`, end date tomorrow | D1 true | `host` | `test_trip.py` (host ends trip), `test_expense.py` (ended trip) |
| UT-L2 | status `active`, end date yesterday | D1 false, D2 true | `scheduled` | `test_expense.py` (ended by date) |
| UT-L3 | status `active`, end date tomorrow | D1 false, D2 false | `None` | `test_trip.py` |
| UT-L4 | status `active`, end date **today** (boundary) | D1 false, D2 false | `None` (trip open through its last day) | Pass (`test_trip_lifecycle.py`, added in PR #99 after mutation testing found the gap; see `11_Mutation_Testing`) |
| UT-L5 | status `active`, end date `None` | D1 false, D2 false (first condition) | `None` | `test_trip_sprint3_model.py` |

Statement and branch coverage of this module: **100%**. UT-L4 shows that full coverage is not enough: until PR #99 the `<` vs `<=` boundary was not checked by any test, even though every line and branch ran.

### 6.2 Equal split with remainder (Kavish), `validate_and_compute_splits`

```
cents_total = int(total_amount * 100)
base_cents = cents_total // n
remainder = cents_total % n
for i, uid in enumerate(member_ids):
    share_cents = base_cents + (1 if i < remainder else 0)
```

| TC | Input | Path | Expected | Automated in |
|---|---|---|---|---|
| UT-E1 | 100.00 among 2 members | remainder = 0, condition always false | 50.00, 50.00 | `test_expense.py::test_add_expense_equal_split_success` |
| UT-E2 | 100.00 by percentages 33.34 / 33.33 / 33.33 | percentage branch | 33.34, 33.33, 33.33; sum 100.00 | `test_percentage_and_nudge.py` |
| UT-E3 | custom amounts that do not add up to the total | custom branch, mismatch | 400 / 422, nothing saved | `test_expense.py::test_add_expense_custom_split_mismatch_rejected` |
| UT-E4 | a member id outside the trip | equal branch, membership check true | 400 "not a member of this trip" | `test_expense.py::test_add_expense_non_member_rejected` |
| UT-E5 | amount −10 | schema validator | 422 | `test_expense.py::test_add_expense_validation_amount_negative` |

### 6.3 Separation alert with hysteresis (Jay), `evaluateVehicleAlertState`

| TC | Previous state | Distance | Branch | Expected | Automated in |
|---|---|---|---|---|---|
| UT-G1 | clear | 2.5 km | `> 2.0` and not active | alert active, `newAlertTriggered = true` | `geolocation.test.js` "should emit alert when vehicle newly crosses…" |
| UT-G2 | alert | 2.6 km | `> 2.0` and already active | still active, no new alert (deduplicated) | "should NOT repeatedly emit alerts…" |
| UT-G3 | alert | 1.9 km | hysteresis zone 1.8–2.0 | still active, no regroup | "should prevent alert flapping in the hysteresis zone" |
| UT-G4 | alert | 1.5 km | `< 1.8` and active | alert cleared, `newRegroupTriggered = true` | same describe block |
| UT-G5 | any | `null` / `NaN` | invalid distance | previous state kept, no event | same describe block |

### 6.4 File content sniffing (Kavish), `sniff_content_type`

| TC | Bytes | Branch | Expected | Automated in |
|---|---|---|---|---|
| UT-F1 | `%PDF-1.7…` | PDF signature | `application/pdf` | `test_trip_file_storage.py` (parametrised) |
| UT-F2 | PNG signature | PNG | `image/png` | same |
| UT-F3 | `FF D8 FF` | JPEG | `image/jpeg` | same |
| UT-F4 | `RIFF....WEBP` (≥ 12 bytes) | WebP | `image/webp` | same |
| UT-F5 | UTF-8 text with tabs and CRLF, or with a BOM | text | `text/plain` | same |
| UT-F6 | `<b>hello</b>` | text (never served as HTML) | `text/plain`, downloaded as attachment | same |
| UT-F7 | random binary | no match | `None`, upload refused (422) | same |

### 6.5 SOS hold-to-send timing (Kaushal), `createSosTriggerController`

With an injected fake clock: release at 1999 ms sends nothing; holding 2000 ms starts the countdown; cancelling at 4999 ms of the 5000 ms window sends nothing; letting the window expire dispatches exactly once; a second press during dispatch is ignored (duplicate prevention). All in `sosSender.test.js`.

## 7. Risks guarded by the unit tests, and follow-up

| Risk | How the code handles it | Guarding test |
|---|---|---|
| Balances adding amounts in different currencies | One ledger currency per trip; a mismatching expense is refused | `test_expense_currency.py` |
| Two simultaneous resolve requests for the same SOS (the trip has one host, e.g. two open tabs) | Conditional update; the second request gets 409 | `test_sos.py` |
| Outsiders learning that a trip exists | Uniform 404 for "no trip" and "not a member" on every trip route | `test_route_authorization.py` |
| A file named `photo.png` containing HTML served as an image | Content sniffing; downloads as attachments with `nosniff` | `test_trip_file_storage.py` |
| Separation alert flickering around 2 km | Regroup threshold 1.8 km (hysteresis) | `geolocation.test.js` |
| Removed members still receiving convoy positions | `realtime_epoch` in the convoy topic, rotated on removal | `test_realtime_publishing.py`, `test_database_security.py` |
| Two GPS watchers when moving between pages | One app-wide location sharing session | `locationSharingSession.test.js` |
| A previous user's trips visible after account switch | Per-user cache keys, cleared on identity change | `authIdentityTransition.test.js`, `offlineTripCache.test.js` |

Follow-up tests to add (not done before the deadline): accept an expense through the API; mark one notification as read; host keeps a disputed split; remove the unused helper copies in `dependencies/trip_access.py`.
