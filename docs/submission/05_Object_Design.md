---
title: "Object Design"
subtitle: "Classes, interfaces, contracts, design patterns and the API specification"
docid: "G8-ODD-001"
version: "1.0"
authors: "Module owners (Kanika, Kavish, Ruhan, Mrunali, Bhavin, Jay, Kaushal, Rahul); compiled by Manthan"
---

# Object Design

## 1. Purpose and conventions

System design (`04_System_Design`) split ConvoySync into subsystems. This document refines them into classes, modules and interfaces that programmers implement against. The backend is written in Python, where much behaviour lives in **module-level functions** rather than classes; in the diagrams such a module is drawn as a class with the stereotype `<<module>>` and its public functions as operations. Frontend logic modules (`utils/*.js`) are drawn the same way, with `<<frontend>>`. Persistent classes (SQLAlchemy models) are specified in detail in `06_Database_Design`.

Visibility: `+` public, `-` private (leading underscore in code). Types follow the code (`int`, `str`, `Decimal`, `datetime`).

## 2. Object design principles used

| Principle | How it is applied |
|---|---|
| Separation of concerns | Routers handle HTTP only; services hold rules; models describe tables; schemas describe data crossing the API |
| Shared building blocks for access | Membership and host checks are built from the helpers in `dependencies/trip_access.py` (`require_trip`, `require_trip_member`, `require_visible_trip_membership`, `require_trip_host`); feature-specific guards such as the itinerary router's `require_trip_plan_editor` and `dependencies/trip_collaboration_access.py` combine them |
| Explicit contracts | Every request and response body is a Pydantic model; invalid input never reaches a service |
| Pure, testable logic | Frontend maths and timing (GPS filtering, distances, SOS timing, money) are pure functions in `utils/`, unit tested without a browser |
| Fail closed | Unknown tokens, unknown trips, unsupported files and ended trips are refused by default |
| Small interfaces to external services | One adapter per service (OSRM, Overpass, Nominatim, Supabase Storage), each replaceable by a fake in tests |

## 3. Backend: access and platform classes

```mermaid
classDiagram
  direction TB
  class Settings {
    <<pydantic BaseSettings>>
    +ENVIRONMENT: str
    +SECRET_KEY: str
    +SUPABASE_URL: str
    +FRONTEND_URL: str
    +DATABASE_DIALECT: str
    +OSRM_BASE_URL: str
    +GEOCODER_BASE_URL: str
  }
  class auth_dependency {
    <<module dependencies/auth.py>>
    +get_current_user(credentials, db) User
    +require_admin(user) User
    -_extract_verified_email(payload) str
    -_resolve_account(db, email, name, subject) User
  }
  class auth_service {
    <<module services/auth.py>>
    +decode_access_token(token) dict
    +create_access_token(data) str
    -_get_supabase_jwks() dict
  }
  class trip_access {
    <<module dependencies/trip_access.py>>
    +require_trip(db, trip_id, for_update) Trip
    +require_trip_member(db, trip_id, user_id) TripMember
    +require_trip_and_member(db, trip_id, user_id) tuple
    +require_visible_trip_membership(db, trip_id, user_id) tuple
    +require_trip_host(trip, user_id, detail)
  }
  class feature_guards {
    <<itinerary, collaboration, journal routers>>
    +require_trip_plan_editor(trip_id, db, user) Trip
    +require_open_trip_member(trip_id, db, user) Trip
    +require_journal_editor(trip_id, db, user) Trip
  }
  class trip_lifecycle {
    <<module>>
    +trip_end_reason(status, end_date, today) str
    +trip_has_ended(trip) bool
    +require_trip_not_ended(trip, detail)
  }
  class rate_limits {
    <<module services/rate_limits.py>>
    +LIMITS: dict~str, Limit~
    +enforce_rate_limit(scope, subject)
    +reset_rate_limits()
    +delete_expired_counters()
  }
  class Limit {
    +int hits
    +int seconds
    +str message
  }
  class SharedRateLimiter {
    -engine
    -clock
    +consume(scope, subject) int
  }
  class realtime_service {
    <<module services/realtime.py>>
    +convoy_topic(trip_id, epoch) str
    +sos_topic(trip_id) str
    +lifecycle_topic(trip_id) str
    +publish(db, topic, event, payload)
    +publish_trip_changed(db, trip_id, reason)
  }
  class http_hardening {
    <<module>>
    +install_http_hardening(app, production)
  }
  auth_dependency ..> auth_service
  auth_service ..> Settings
  trip_access ..> trip_lifecycle
  feature_guards ..> trip_access
  feature_guards ..> trip_lifecycle
  rate_limits *-- Limit
  rate_limits ..> SharedRateLimiter
  http_hardening ..> Settings
```

## 4. Backend: domain services and adapters

**4a. Trip and expense services**

```mermaid
classDiagram
  direction TB
  class trip_service {
    <<module services/trip.py>>
    +create_trip(db, trip_data, host) Trip
    +join_trip_by_code(db, trip_code, user) tuple
    +submit_rsvp(db, trip_id, user, rsvp_status, now) TripMember
    +update_rsvp_deadline(db, trip_id, user, deadline) Trip
    +get_trip_rsvp_summary(db, trip_id, user, now) TripRSVPSummaryResponse
    -_unique_trip_code(db, max_attempts) str
  }
  class expense_package {
    <<package services/expense>>
    +validate_and_compute_splits(db, trip_id, total, split_type, member_ids, custom, percentage) list
    +record_expense(db, trip_id, data, user) Expense
    +mark_expense_accepted(db, expense_id, user) Expense
    +dispute_expense(db, expense_id, data, user) Dispute
    +review_dispute(db, dispute_id, review, user) Expense
    +calculate_balances_and_simplify_debt(db, trip_id, ledger_currency) tuple
    +record_settlement_payment(db, trip_id, data, user) tuple
    +get_trip_ledger_dashboard(db, trip_id, user) TripLedgerDashboard
    +send_host_payment_nudges(db, trip_id, user) dict
    +require_single_ledger_currency(db, trip_id) str
  }
  expense_package ..> trip_service : membership
```

**4b. Adapters for external services**

```mermaid
classDiagram
  direction TB
  class routing_service {
    <<module, adapter for OSRM>>
    +get_driving_route(request: RouteRequest) RouteResponse
  }
  class smart_stops_service {
    <<module, adapter for Overpass>>
    +find_smart_stops(origin: RoutePoint) SmartStopsResponse
  }
  class geocoding_service {
    <<module, adapter for Nominatim>>
    +search_places(query, limit) tuple
    +reverse_geocode(lat, lng) tuple
  }
  class SupabaseTripFileStorage {
    <<adapter for Supabase Storage>>
    +upload(path, contents, content_type)
    +download(path) bytes
    +signed_download_url(path, filename, expires_in) str
    +delete(path)
  }
```

**4c. File handling, retention and reporting**

```mermaid
classDiagram
  direction TB
  class file_types {
    <<module>>
    +EXTENSION_TYPES: dict
    +sniff_content_type(contents) str or None
    +verified_content_type(filename, contents) str or None
  }
  class storage_queue {
    <<module services/trip_file_storage.py>>
    +new_object_path(trip_id) str
    +enqueue_storage_deletion(db, path)
    +process_storage_deletions(db, storage)
  }
  class retention_service {
    <<module>>
    +clean_ended_trip_data(db, retention_days, dry_run, now) RetentionResult
  }
  class admin_service {
    <<module>>
    +get_overview_report(db)
    +get_active_trips_report(db)
    +get_group_sizes_report(db)
    +get_sos_report(db)
    +get_expenses_report(db)
    +get_trip_reports(db)
  }
  storage_queue ..> file_types
```

## 5. Frontend object design

The frontend is organised in four layers. Pages and components render; hooks and contexts hold shared client state; `api/*.js` modules are thin facades over one shared Axios instance; `utils/*.js` modules hold all non-trivial logic as pure functions or small factory-created objects.

```mermaid
classDiagram
  direction TB
  class AuthContext {
    <<React context>>
    +user
    +isAuthenticated: bool
    +loading: bool
    +login(email, password)
    +loginWithGoogle()
    +signup(name, email, password)
    +forgotPassword(email)
    +updatePassword(password)
    +logout()
  }
  class LocationSharingContext {
    <<React context>>
    +isActive: bool
    +lastFix
    +fixIsStale: bool
    +isSharingTrip(tripId) bool
    +statusFor(tripId)
    +startSharing(tripId)
    +stopSharing(reason)
    +ghostModeFor(tripId) bool
    +setGhostMode(tripId, on)
  }
  class useSosAlerts {
    <<hook>>
    +activeAlerts
    +isRealtimeConnected: bool
    +acknowledgeAlert(sosId)
    +resolveAlert(sosId)
    +cancelAlert(sosId)
  }
  class api_client {
    <<facade api/auth.js>>
    +axios instance with Bearer token
    +installApiResilience()
  }
  class geolocation {
    <<frontend utils/geolocation.js>>
    +calculateHaversineDistance(a, b) km
    +checkConvoyLag(member, reference, options)
    +selectConvoyLeader(vehicles)
    +evaluateVehicleAlertState(prev, distanceKm, options)
    +getSpeedBasedPollingInterval(speed)
  }
  class gpsTelemetry {
    <<frontend>>
    +createGpsSubmissionThrottle()
    +createGpsTelemetryPublisher()
  }
  class locationSharingSession {
    <<frontend>>
    +isFixStale(fix, now, staleAfterMs) bool
  }
  class convoyMapUtils {
    <<frontend>>
    +classifyMember(member, options)
    +buildMapEntries(members, options)
    +getNextStaleAt(markers)
  }
  class sosSender {
    <<frontend>>
    +SOS_HOLD_DURATION_MS = 2000
    +SOS_CANCEL_WINDOW_MS = 5000
    +createSosTriggerController(options)
    +buildFreshSosSmsDraft(fix, message)
    +dispatchServerConfirmedSos(tripId, payload)
  }
  class sosReceiver {
    <<frontend>>
    +createSosRealtimeController(tripId)
    +deduplicateSosAlerts(list)
    +upsertSosAlert(list, alert)
  }
  class offlineTripCache {
    <<frontend>>
    +createOfflineTripCache(storage)
    +makeOfflineTripCacheKey(userId, tripId)
    +sanitizeOfflineTripSnapshot(trip)
  }
  LocationSharingContext ..> gpsTelemetry
  LocationSharingContext ..> geolocation
  LocationSharingContext ..> locationSharingSession
  gpsTelemetry ..> api_client
  convoyMapUtils ..> geolocation
  useSosAlerts ..> sosReceiver
  sosSender ..> api_client
  AuthContext ..> offlineTripCache : clears on account switch
```

## 6. Design patterns

| Pattern | Where | Why |
|---|---|---|
| Layers | Routers → services → models (backend); pages → hooks/contexts → api → utils (frontend) | Changes stay local; each layer is tested on its own |
| Dependency Injection | FastAPI `Depends(...)` provides the database session, current user, trip access checks and storage adapter | Tests override the providers with in-memory databases and fakes |
| Data Transfer Object | Pydantic schemas (`TripCreate`, `ExpenseCreate`, `SOSResponse`, …) | Validation at the boundary; API documentation generated automatically |
| Strategy | Split types `equal`, `custom`, `percentage` in `validate_and_compute_splits`; discriminated union `TravelData = Place \| Leave \| Allowance \| Journey` | One entry point, one rule set per variant |
| State | SOS (`active → resolved / cancelled`), trip (`active → ended`), dispute, settlement state | Transitions are explicit and guarded; see `07_Design_Document` |
| Observer / Publish–Subscribe | `services/realtime.py` publishes to topics; browsers subscribe via Supabase Realtime | Many members are updated without polling |
| Adapter | `SupabaseTripFileStorage`, `routing.py`, `smart_stops.py`, `geocoding.py` | External APIs hidden behind small, mockable interfaces |
| Facade | `frontend/src/api/*.js` | Components call `tripApi.join(code)` instead of building HTTP requests |
| Factory | `createSosTriggerController`, `createOfflineTripCache`, `createGpsSubmissionThrottle`, `createSosRealtimeController` | Objects with private state and injectable clocks, which makes timing testable |
| Singleton | `settings`, the shared rate limiter, the Supabase client, the Axios instance | One configured instance per process or page |
| Guard clauses (fail fast) | `require_*` dependencies and `require_trip_not_ended` | Every forbidden case is refused before any write |

## 7. Interface contracts

Contracts list what callers must guarantee (pre), what the operation guarantees (post) and what always stays true (invariant). They are checked by the unit and API tests named in the last column.

| Operation | Preconditions | Postconditions | Tests |
|---|---|---|---|
| `create_trip(db, trip_data, host)` | `trip_data` valid: title and destination 1–200 characters, `end_date ≥ start_date` | A `Trip` exists with a unique 8-character `trip_code`; `host` is a member with role `host`; `trip_status = active` | `test_trip.py` |
| `join_trip_by_code(db, code, user)` | user signed in; fewer than 5 attempts in the last 60 s | If the code exists: user is a member (created once, never duplicated); else 404 | `test_trip.py`, `test_trip_join_rate_limit.py` |
| `validate_and_compute_splits(...)` | `total > 0`; members belong to the trip | Returns `(user_id, share)` pairs; Σ shares = total exactly; custom amounts must already sum to total, percentages to 100; remainders of 0.01 are given deterministically | `test_expense.py`, `test_percentage_and_nudge.py` |
| `record_expense(db, trip_id, data, user)` | user is a member; trip not ended; currency equals the trip's ledger currency (or ledger empty) | Expense, splits and notifications stored in one transaction; ledger currency fixed by the first expense | `test_expense.py`, `test_expense_currency.py` |
| `calculate_balances_and_simplify_debt(db, trip_id)` | single ledger currency; ledger balanced (every payer and split member is still a member) | Σ net balances = 0; each "who owes whom" amount > 0; at most n − 1 transfers; applying all transfers makes every balance 0 | `test_expense.py` |
| `record_settlement_payment(db, trip_id, data, user)` | payer ≠ payee; payee is a member; amount > 0; single ledger currency | Balances of payer and payee change by `amount`; when all are 0 the settlement state becomes `settled` and members are notified (on a balanced ledger; see `remove_trip_member` below) |
| `remove_trip_member(trip_id, member_user_id)` | caller is the host; member is not the host | Removal is refused with 409 while the member's balance is not zero in any currency (added in pull request #96), so the ledger stays balanced. Trips where a member with a balance was removed before that fix can still have an unbalanced ledger | `test_trip_membership_controls.py` | `test_expense.py` |
| SOS acknowledge / resolve / cancel | alert belongs to the trip; caller is host (cancel: creator or host); alert is `active` | Conditional update succeeds for exactly one caller; status and `resolved_at` set; event published; others get 409 | `test_sos.py` |
| `enforce_rate_limit(scope, subject)` | scope is one of `join`, `upload`, `telemetry`, `geocode`, `sos` | Counter for the current window incremented; if over the limit raises 429 with `Retry-After` | `test_geocoding.py`, `test_database_security.py` |
| `sniff_content_type(contents)`, `verified_content_type(filename, contents)` | — | `sniff_content_type` returns the type the bytes show (PDF, PNG, JPEG, WebP signatures; plain text) or `None`. Text means valid UTF-8 in which the only control characters are tab, line feed, form feed and carriage return; any other ASCII control character or DEL makes it not text. `verified_content_type` returns the type only if the extension is allowed **and** the sniffed type matches it; otherwise `None` | `test_trip_file_storage.py` |
| `trip_has_ended(trip, today)` | — | True if `trip_status = ended` or `end_date < today` (UTC date) | `test_trip.py`, mutation test |
| `calculateHaversineDistance(a, b)` | coordinates in degrees, within WGS-84 ranges | Great-circle distance in km, symmetric, 0 for equal points | `geolocation.test.js` |
| `evaluateVehicleAlertState(prev, km)` | km ≥ 0 | Enters "lagging" above 2.0 km, leaves it only below 1.8 km (hysteresis, no flicker) | `geolocation.test.js` |
| `createSosTriggerController(...)` | injected clock | Fires only after a continuous 2000 ms hold; a release earlier fires nothing; the 5000 ms cancel window aborts dispatch | `sosSender.test.js` |

**Class invariants (enforced in the database):** a user is a member of a trip at most once (`UNIQUE(trip_id, user_id)`); exactly one stop per position per day (`UNIQUE(trip_id, stop_date, position)`); telemetry latitude, longitude, heading and speed within their ranges (CHECK constraints); a trip file is stored either in the database or in Storage, never both (`ck_trip_files_single_location`).

## 8. Exception handling

| Situation | Raised as | Client behaviour |
|---|---|---|
| Missing, invalid or expired token | `HTTPException(401)` | Sign out and redirect to sign-in |
| Not a member of the trip | `HTTPException(404)` (same as missing trip) | "Trip not found" page |
| Member but not allowed (not host) | `HTTPException(403)` with a specific message | Toast with the message; host-only controls are hidden anyway |
| Trip ended, SOS already closed, currency mismatch | `HTTPException(409)` | Refresh the data and show the message |
| Validation error | `422` from Pydantic, or `HTTPException(422)` | Message beside the form field |
| Too many requests | `HTTPException(429)` + `Retry-After` | Show the wait time |
| External service down | `502` / `503` | Fallback (straight-line route, map click instead of search) |
| Unexpected error | Logged with a reference id by `http_hardening`; generic 500 body | "Something went wrong" with retry; error boundary on the page |

## 9. API specification

The API has **98 application operations**, listed below. Every listed operation except `/` and `/health` requires a valid bearer token. "Member" means the caller must be a current member of the trip in the path (outsiders get 404); "Host" means the trip host only (members get 403). Outside production the framework also serves `/docs`, `/redoc` and `/openapi.json` (API documentation, not counted above); in production they are switched off.

| # | Method | Path | Handler | Access | Router (owner) |
|---|---|---|---|---|---|
| 1 | GET | `/auth/me` | `get_me` | Signed-in | auth (Ruhan) |
| 2 | POST | `/auth/logout` | `logout` | Signed-in | auth (Ruhan) |
| 3 | POST | `/trips/` | `create_new_trip` | Signed-in | trip (Kanika) |
| 4 | POST | `/trips/join` | `join_trip` | Signed-in | trip (Kanika) |
| 5 | GET | `/trips/join/{trip_code}` | `join_trip_via_link` | Signed-in | trip (Kanika) |
| 6 | GET | `/trips/` | `list_my_trips` | Signed-in | trip (Kanika) |
| 7 | GET | `/trips/{trip_id}` | `get_trip` | Member | trip (Kanika) |
| 8 | POST | `/trips/{trip_id}/route` | `get_trip_route` | Member | trip, calls routing/smart stops (Kavish) |
| 9 | POST | `/trips/{trip_id}/smart-stops` | `get_trip_smart_stops` | Member | trip, calls routing/smart stops (Kavish) |
| 10 | PATCH | `/trips/{trip_id}/meeting-point` | `update_meeting_point` | Host | trip (Kanika) |
| 11 | POST | `/trips/{trip_id}/end` | `end_trip` | Host | trip (Kanika) |
| 12 | GET | `/trips/{trip_id}/members` | `list_trip_members` | Member | trip (Kanika) |
| 13 | PATCH | `/trips/{trip_id}/host` | `transfer_trip_host` | Host | trip (Kanika) |
| 14 | DELETE | `/trips/{trip_id}/members/{member_user_id}` | `remove_trip_member` | Host; 409 if the member's balance is not zero in any currency (since #96) | trip (Kanika) |
| 15 | PUT | `/trips/{trip_id}/rsvp` | `update_my_rsvp` | Member | trip (Kanika) |
| 16 | GET | `/trips/{trip_id}/rsvp-summary` | `read_rsvp_summary` | Member | trip (Kanika) |
| 17 | PATCH | `/trips/{trip_id}/rsvp-deadline` | `set_rsvp_deadline` | Host | trip (Kanika) |
| 18 | GET | `/trips/{trip_id}/itinerary` | `list_stops` | Member | itinerary (Kavish) |
| 19 | GET | `/trips/{trip_id}/itinerary/snapshot` | `get_itinerary_snapshot` | Member | itinerary (Kavish) |
| 20 | POST | `/trips/{trip_id}/itinerary` | `create_stop` | Host | itinerary (Kavish) |
| 21 | GET | `/trips/{trip_id}/itinerary/next-stop` | `get_next_stop` | Member | itinerary (Kavish) |
| 22 | GET | `/trips/{trip_id}/itinerary/next-stop/weather` | `next_stop_weather` | Member | itinerary (Kavish) |
| 23 | PUT | `/trips/{trip_id}/itinerary/next-stop/{stop_id}` | `designate_next_stop` | Host | itinerary (Kavish) |
| 24 | GET | `/trips/{trip_id}/itinerary/places` | `list_saved_places` | Member | itinerary (Kavish) |
| 25 | POST | `/trips/{trip_id}/itinerary/places` | `create_saved_place` | Host | itinerary (Kavish) |
| 26 | POST | `/trips/{trip_id}/itinerary/places/{place_id}/schedule` | `schedule_place` | Host | itinerary (Kavish) |
| 27 | DELETE | `/trips/{trip_id}/itinerary/places/{place_id}` | `delete_saved_place` | Host | itinerary (Kavish) |
| 28 | PUT | `/trips/{trip_id}/itinerary/days/{day}/order` | `reorder_day` | Host | itinerary (Kavish) |
| 29 | PUT | `/trips/{trip_id}/itinerary/{stop_id}` | `update_stop` | Host | itinerary (Kavish) |
| 30 | DELETE | `/trips/{trip_id}/itinerary/{stop_id}` | `delete_stop` | Host | itinerary (Kavish) |
| 31 | GET | `/trips/{trip_id}/bookings` | `list_bookings` | Member | bookings (Kavish) |
| 32 | POST | `/trips/{trip_id}/bookings` | `create_booking` | Host | bookings (Kavish) |
| 33 | PUT | `/trips/{trip_id}/bookings/{booking_id}` | `update_booking` | Host | bookings (Kavish) |
| 34 | DELETE | `/trips/{trip_id}/bookings/{booking_id}` | `delete_booking` | Host | bookings (Kavish) |
| 35 | GET | `/trips/{trip_id}/transports` | `list_transports` | Member | transports (Kavish) |
| 36 | POST | `/trips/{trip_id}/transports` | `create_transport` | Host | transports (Kavish) |
| 37 | PUT | `/trips/{trip_id}/transports/{transport_id}` | `update_transport` | Host | transports (Kavish) |
| 38 | DELETE | `/trips/{trip_id}/transports/{transport_id}` | `delete_transport` | Host | transports (Kavish) |
| 39 | GET | `/trips/{trip_id}/files` | `list_files` | Member | trip_files (Kavish) |
| 40 | POST | `/trips/{trip_id}/files` | `upload_file` | Member | trip_files (Kavish) |
| 41 | GET | `/trips/{trip_id}/files/{file_id}/download` | `download_file` | Member | trip_files (Kavish) |
| 42 | GET | `/trips/{trip_id}/files/{file_id}/link` | `file_download_link` | Member | trip_files (Kavish) |
| 43 | DELETE | `/trips/{trip_id}/files/{file_id}` | `delete_file` | Uploader or host | trip_files (Kavish) |
| 44 | GET | `/trips/{trip_id}/lists/{kind}` | `list_items` | Member | checklists (Kanika) |
| 45 | POST | `/trips/{trip_id}/lists/{kind}` | `create_item` | Host | checklists (Kanika) |
| 46 | PUT | `/trips/{trip_id}/lists/{kind}/{item_id}` | `update_item` | Host | checklists (Kanika) |
| 47 | PATCH | `/trips/{trip_id}/lists/{kind}/{item_id}/completion` | `set_completion` | Assignee or host | checklists (Kanika) |
| 48 | DELETE | `/trips/{trip_id}/lists/{kind}/{item_id}` | `delete_item` | Host | checklists (Kanika) |
| 49 | GET | `/trips/{trip_id}/collaboration/polls` | `list_polls` | Member | collaboration (Kanika) |
| 50 | POST | `/trips/{trip_id}/collaboration/polls` | `create_poll` | Host | collaboration (Kanika) |
| 51 | PUT | `/trips/{trip_id}/collaboration/polls/{poll_id}/vote` | `vote` | Member | collaboration (Kanika) |
| 52 | PUT | `/trips/{trip_id}/collaboration/polls/{poll_id}/close` | `close_poll` | Host | collaboration (Kanika) |
| 53 | GET | `/trips/{trip_id}/collaboration/notes` | `list_notes` | Member | collaboration (Kanika) |
| 54 | POST | `/trips/{trip_id}/collaboration/notes` | `add_note` | Member | collaboration (Kanika) |
| 55 | DELETE | `/trips/{trip_id}/collaboration/notes/{note_id}` | `delete_note` | Author or host | collaboration (Kanika) |
| 56 | GET | `/trips/{trip_id}/collaboration/chat` | `list_chat_messages` | Member | collaboration (Kanika) |
| 57 | POST | `/trips/{trip_id}/collaboration/chat` | `send_chat_message` | Member | collaboration (Kanika) |
| 58 | GET | `/trips/{trip_id}/journal` | `list_entries` | Member | journal (Kavish) |
| 59 | POST | `/trips/{trip_id}/journal` | `add_entry` | Host, after the trip ends | journal (Kavish) |
| 60 | PUT | `/trips/{trip_id}/journal/{entry_id}` | `update_entry` | Host, after the trip ends | journal (Kavish) |
| 61 | DELETE | `/trips/{trip_id}/journal/{entry_id}` | `delete_entry` | Host, after the trip ends | journal (Kavish) |
| 62 | GET | `/travel/atlas` | `atlas_stops` | Signed-in | travel_workspace (Kavish) |
| 63 | GET | `/travel/records` | `list_records` | Signed-in | travel_workspace (Kavish) |
| 64 | POST | `/travel/records` | `create_record` | Signed-in | travel_workspace (Kavish) |
| 65 | PUT | `/travel/records/{record_id}` | `update_record` | Signed-in | travel_workspace (Kavish) |
| 66 | DELETE | `/travel/records/{record_id}` | `delete_record` | Signed-in | travel_workspace (Kavish) |
| 67 | GET | `/trips/{trip_id}/expenses/dashboard` | `get_trip_expense_dashboard` | Member | expense (Kavish) |
| 68 | POST | `/trips/{trip_id}/expenses` | `add_expense` | Member | expense (Kavish) |
| 69 | POST | `/expenses/{expense_id}/dispute` | `raise_dispute` | Member of the expense's trip | expense (Kavish) |
| 70 | POST | `/disputes/{dispute_id}/review` | `review_dispute` | Host | expense (Kavish) |
| 71 | POST | `/expenses/{expense_id}/accept` | `accept_expense` | Member of the expense's trip | expense (Kavish) |
| 72 | POST | `/trips/{trip_id}/settlements` | `settle_balance` | Member | expense (Kavish) |
| 73 | POST | `/trips/{trip_id}/nudge` | `nudge_pending_members` | Host | expense (Kavish) |
| 74 | POST | `/trips/{trip_id}/expenses/nudge` | `nudge_pending_members` | Host | expense (Kavish) |
| 75 | GET | `/notifications` | `get_user_notifications` | Signed-in | expense (Kavish) |
| 76 | POST | `/notifications/{notification_id}/read` | `mark_notification_read` | Signed-in | expense (Kavish) |
| 77 | POST | `/notifications/read-all` | `mark_all_notifications_read` | Signed-in | expense (Kavish) |
| 78 | GET | `/trips/{trip_id}/costs` | `get_trip_costs` | Member | costs (Kavish) |
| 79 | PUT | `/trips/{trip_id}/costs/caps/{currency}` | `set_spending_cap` | Host | costs (Kavish) |
| 80 | DELETE | `/trips/{trip_id}/costs/caps/{currency}` | `remove_spending_cap` | Host | costs (Kavish) |
| 81 | GET | `/trips/{trip_id}/costs/expenses.csv` | `export_trip_expenses` | Member | costs (Kavish) |
| 82 | POST | `/trips/{trip_id}/telemetry` | `submit_telemetry` | Member | telemetry (Kanika) |
| 83 | GET | `/trips/{trip_id}/convoy/locations` | `get_convoy_locations` | Member | telemetry (Kanika) |
| 84 | GET | `/geocode/search` | `search` | Signed-in | geocoding (Ruhan) |
| 85 | GET | `/geocode/reverse` | `reverse` | Signed-in | geocoding (Ruhan) |
| 86 | POST | `/trips/{trip_id}/sos` | `create_sos_alert` | Member | sos (Ruhan) |
| 87 | GET | `/trips/{trip_id}/sos/active` | `get_active_sos_alerts` | Member | sos (Ruhan) |
| 88 | POST | `/trips/{trip_id}/sos/{sos_id}/acknowledge` | `acknowledge_sos_alert` | Host | sos (Ruhan) |
| 89 | POST | `/trips/{trip_id}/sos/{sos_id}/resolve` | `resolve_sos_alert` | Host | sos (Ruhan) |
| 90 | POST | `/trips/{trip_id}/sos/{sos_id}/cancel` | `cancel_sos_alert` | Sender or host | sos (Ruhan) |
| 91 | GET | `/admin/reports/overview` | `get_admin_overview_report` | Admin | admin (Manthan) |
| 92 | GET | `/admin/reports/active-trips` | `get_active_trips_report` | Admin | admin (Manthan) |
| 93 | GET | `/admin/reports/group-sizes` | `get_group_sizes_report` | Admin | admin (Manthan) |
| 94 | GET | `/admin/reports/sos` | `get_sos_report` | Admin | admin (Manthan) |
| 95 | GET | `/admin/reports/expenses` | `get_expenses_report` | Admin | admin (Manthan) |
| 96 | GET | `/admin/reports/trips` | `get_trips_report` | Admin | admin (Manthan) |
| 97 | GET | `/health` | `health` | Public | main (Ruhan) |
| 98 | GET | `/` | `root` | Public | main (Ruhan) |
