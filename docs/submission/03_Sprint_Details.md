---
title: "Sprint Details"
subtitle: "Goals, backlog, owners, sequence and class diagrams, review and retrospective for Sprints 1–5"
docid: "G8-SPR-001"
version: "1.0"
authors: "Manthan (compiled), with each sprint's module owners"
---

# Sprint Details

## Overview

The project ran in five sprints using Scrum. Work was planned in GitHub issues and pull requests; each member worked on a personal feature branch, opened a pull request into `develop`, and CI (backend tests, frontend tests and build) had to pass before merging. `main` holds the released version. Discussion and stand-up updates happened in the team Slack channel.

| Sprint | Dates | Goal | Stories | Points | Main pull requests |
|---|---|---|---|---|---|
| 1 | 16 Sep – 14 Oct | A user can sign up, create or join a trip and split expenses | US-1, 3, 5–8, 21, 23–25 | 39 | #1–#4, #6–#11 |
| 2 | 15 Oct – 21 Nov | Secure sign-in through Supabase, GPS telemetry with Ghost Mode, installable app | US-2, 4, 34, 36, 39, 49 | 29 | #12, #13, #15–#17, #19–#24, #26–#28, #34, #35, #37 |
| 3 | 22 Nov – 30 Nov | The convoy travels together: live map, SOS, RSVP, trip lifecycle, routing | US-9–11, 15, 22, 26, 35, 37, 40–43 | 47 | #36, #38, #39, #42, #45–#47, #49, #51–#58 |
| 4 | 1 Dec – 2 Dec | Release readiness: security, offline, admin, retention, deployment | US-12, 16, 44, 50–54 | 31 | #60, #63, #64, #67, #68, #70, #72, #73, #75–#77 |
| 5 | 2 Dec – 3 Dec | Full trip workspace and personal travel workspace | US-13, 14, 17–20, 27–33, 38, 45–48 | 64 | #79–#81, #83–#85, #88, #90, #91 |

Tested work was released from `develop` to `main` through release pull requests #5 (Sprint 1), #59 (Sprints 2 and 3), #74 (Sprint 4), and #86 and #93 (Sprint 5). After #93, pull requests #95 (README team roles), #96 (a member with an open balance can no longer be removed), #98 (security header and rate-limit tests), #87 (Smart Stops: choose a search location and discard out-of-date results), #99 (trip-ending, join-limit and file-type tests), #101 (ledger tests and 360 px layout checks) and #100 (licensed destination photos, a wider trip details page and richer demo data) were merged into `develop` and released to `main` with #97. Kanika's final phone-layout pass (#102, styles only) was merged straight into `main`. The final `main` is commit `59689be`.

Team roles are constant across sprints (see the Contribution Document): Mrunali owns the database in every sprint, Manthan owns documentation and system testing in every sprint, and Rahul owns CI and deployment from Sprint 2 onward. Parth Shakyawar did not contribute.

<div class="page-break"></div>

## Sprint 1: Accounts, trips and expense splitting

**Dates:** 16 September – 14 October 2026. **Goal:** a user can create an account, create a trip, invite friends with a code, and split shared expenses.

### Sprint backlog

| Story / task | Owner(s) | Result |
|---|---|---|
| US-1 sign up; US-3 password reset | US-1: Ruhan (API), Bhavin (pages); US-3: Bhavin (reset page; the email is sent by Supabase) | Done |
| US-5 create trip, US-6 join with code, US-7 my trips, US-8 private trips | Kanika (API), Bhavin (pages) | Done |
| US-21 equal split, US-23 balances, US-24 disputes, US-25 settle up | Kavish (API), Rahul (expense UI) | Done |
| ERD, relational schema, first migrations | Mrunali | Done |
| SRS v1.0, user stories, concept poster | Manthan | Done |

### Sequence diagram: add an expense with an equal split

```mermaid
sequenceDiagram
  autonumber
  actor M as Member
  participant UI as AddExpense page (React)
  participant API as POST /trips/{id}/expenses (FastAPI)
  participant Auth as get_current_user
  participant Acc as require_trip_member
  participant Svc as expense service
  participant DB as PostgreSQL
  M->>UI: enter title, amount, payer, members
  UI->>API: JSON body + Bearer token
  API->>Auth: verify token
  Auth-->>API: User
  API->>Acc: is user a member and trip not ended?
  Acc-->>API: TripMember
  API->>Svc: add_expense(trip, data, user)
  Svc->>Svc: validate split, compute shares in paise
  Svc->>DB: INSERT expense, expense_splits, notifications
  DB-->>Svc: committed
  Svc-->>API: ExpenseResponse
  API-->>UI: 201 Created
  UI-->>M: balances refresh (React Query)
```

### Class diagram: Sprint 1 domain model

```mermaid
classDiagram
  direction TB
  class User {
    +int id
    +str name
    +str email
    +bool is_admin
  }
  class Trip {
    +int id
    +str title
    +str destination
    +date start_date
    +date end_date
    +str trip_code
    +int host_id
  }
  class TripMember {
    +int trip_id
    +int user_id
    +MemberRole role
    +datetime joined_at
  }
  class Expense {
    +int id
    +str title
    +Decimal amount
    +str currency
    +str category
    +ExpenseStatus status
  }
  class ExpenseSplit {
    +int user_id
    +Decimal share_amount
    +bool is_accepted
  }
  class Dispute {
    +str reason
    +DisputeStatus status
    +str host_notes
  }
  class Settlement {
    +int payer_id
    +int payee_id
    +Decimal amount
    +str currency
  }
  class Notification {
    +str message
    +str notification_type
    +bool is_read
  }
  class MemberRole {
    <<enumeration>>
    host
    member
  }
  class ExpenseStatus {
    <<enumeration>>
    pending_review
    accepted
    disputed
    resolved_keep_split
    resolved_modify_split
  }
  User "1" --> "*" TripMember
  Trip "1" *-- "*" TripMember
  Trip "1" *-- "*" Expense
  Expense "1" *-- "1..*" ExpenseSplit
  Expense "1" *-- "*" Dispute
  Trip "1" *-- "*" Settlement
  User "1" --> "*" Notification
  TripMember --> MemberRole
  Expense --> ExpenseStatus
```

### Review and retrospective

- **Delivered:** sign-up and sign-in, trip creation with join codes, membership, equal and custom splits, disputes, settlements, notifications. Tests: `test_auth.py`, `test_trip.py`, `test_expense.py`.
- **Went well:** splitting backend work by module (auth, trips, expenses) let three people work in parallel.
- **To improve:** the first auth used our own password table; it was replaced in Sprint 2 by Supabase Auth to avoid storing passwords. Pydantic schemas were agreed late, which caused frontend rework.

<div class="page-break"></div>

## Sprint 2: Supabase sign-in, GPS telemetry, Ghost Mode, PWA

**Dates:** 15 October – 21 November 2026. **Goal:** move sign-in to Supabase, start the convoy feature with GPS telemetry and Ghost Mode, make the app installable, and add CI.

### Sprint backlog

| Story / task | Owner(s) | Result |
|---|---|---|
| US-2 Supabase and Google sign-in (JWKS verification, user provisioning) | Ruhan (backend, Supabase project), Bhavin (auth context) | Done |
| US-4 clear data on account switch | Bhavin | Done |
| US-34 GPS telemetry, US-36 Ghost Mode | Kanika (API), Jay (geolocation, GPS utilities) | Done |
| US-39 convoy simulator | Kaushal | Done |
| US-49 installable PWA | Bhavin | Done |
| Telemetry table, constraints, indexes | Mrunali | Done |
| Docker Compose development setup | Ruhan | Done |
| CI workflow on pull requests | Rahul | Done |
| API reference and testing guide | Manthan | Done |

### Sequence diagram: Supabase sign-in and a telemetry ping

```mermaid
sequenceDiagram
  autonumber
  actor M as Member
  participant App as React app
  participant SA as Supabase Auth
  participant API as FastAPI
  participant JW as JWKS cache
  participant DB as PostgreSQL
  M->>App: sign in (email or Google)
  App->>SA: signInWithPassword / OAuth
  SA-->>App: session (ES256 access token)
  App->>API: GET /auth/me (Bearer token)
  API->>JW: get signing key (kid)
  JW-->>API: public key
  API->>API: verify signature, expiry, audience
  API->>DB: _resolve_account: find user by email, create if missing
  API-->>App: user profile
  loop every few seconds while sharing
    App->>App: geolocation fix, accuracy filter, throttle
    App->>API: POST /trips/{id}/telemetry {lat, lng, speed, heading, is_ghost_mode}
    API->>API: member? trip not ended? rate limit 30/min
    API->>DB: INSERT convoy_telemetry
    API-->>App: 201 TelemetryPingResponse
  end
```

### Class diagram: authentication and telemetry

```mermaid
classDiagram
  direction TB
  class AuthDependency {
    <<module dependencies/auth.py>>
    +get_current_user(credentials, db) User
    +require_admin(user) User
    -_extract_verified_email(payload)
    -_resolve_account(db, email, name, subject) User
  }
  class AuthService {
    <<module services/auth.py>>
    +decode_access_token(token) dict
    +create_access_token(data) str
    -_get_supabase_jwks()
  }
  class Settings {
    +SECRET_KEY
    +SUPABASE_URL
    +FRONTEND_URL
    +DATABASE_HOST, PORT, NAME, USER, PASSWORD
  }
  class User {
    +int id
    +str email
    +str auth_subject
  }
  class ConvoyTelemetry {
    +int id
    +int trip_id
    +int user_id
    +Decimal latitude
    +Decimal longitude
    +float speed_kmh
    +Decimal heading
    +bool is_ghost_mode
    +datetime recorded_at
  }
  class TelemetryPingCreate {
    +float latitude
    +float longitude
    +float speed_kmh
    +float heading
    +bool is_ghost_mode
  }
  class ConvoyLocationResponse {
    +int user_id
    +str name
    +float latitude
    +float longitude
    +bool is_ghost_mode
    +datetime recorded_at
  }
  class TelemetryRouter {
    <<router>>
    +submit_telemetry()
    +get_convoy_locations()
  }
  class geolocation_js {
    <<frontend module>>
    +normalizeCoordinates()
    +calculateHaversineDistance()
    +getSpeedBasedPollingInterval()
    +getMemberLocationStatus()
  }
  class gpsTelemetry_js {
    <<frontend module>>
    +createGpsSubmissionThrottle()
    +createGpsTelemetryPublisher()
  }
  AuthDependency ..> Settings
  AuthDependency ..> AuthService
  AuthDependency ..> User
  TelemetryRouter ..> AuthDependency
  TelemetryRouter ..> TelemetryPingCreate
  TelemetryRouter ..> ConvoyLocationResponse
  TelemetryRouter ..> ConvoyTelemetry
  ConvoyTelemetry --> User
  gpsTelemetry_js ..> geolocation_js
  gpsTelemetry_js ..> TelemetryRouter : HTTP
```

### Review and retrospective

- **Delivered:** Supabase sign-in with Google, token verification through JWKS, telemetry API with Ghost Mode, convoy simulator, PWA, Docker setup, CI. Tests: `test_auth.py` (expanded), `test_telemetry.py`, `test_ghost_mode_acceptance.py`, `geolocation.test.js`, `gpsTelemetry.test.js`, `convoySimulator.test.js`, `pwa-offline.test.mjs`.
- **Went well:** CI caught broken merges early; the simulator made convoy work testable without driving.
- **To improve:** most of the sprint's pull requests were merged close together near its end, which caused merge conflicts. We agreed to merge smaller pull requests more often.

<div class="page-break"></div>

## Sprint 3: Live convoy map, SOS, RSVP, trip lifecycle, routing

**Dates:** 22 November – 30 November 2026. **Goal:** the group can travel together: see each other live on a map, get regroup alerts, send and handle SOS, and manage the trip's lifecycle.

### Sprint backlog

| Story / task | Owner(s) | Result |
|---|---|---|
| US-35 live convoy map, US-37 separation alerts | Jay | Done |
| US-40 hold-to-send SOS, US-43 SMS fallback | Kaushal | Done |
| US-41 SOS delivery, US-42 host acknowledge and resolve | Ruhan (SOS API), Kaushal (receiver UI) | Done |
| US-9 RSVP, US-10 host transfer and removal, US-11 end trip | Kanika (API), Jay and Bhavin (UI) | Done |
| US-15 driving route (OSRM) | Kavish (API), Rahul (route utilities) | Done |
| US-22 percentage splits, US-26 nudges | Kavish (API), Rahul (UI); Kaushal (tests) | Done |
| RLS policies for SOS alerts and private Realtime channels; trip lifecycle migration | Mrunali | Done |
| Route authorization tests for every endpoint | Ruhan | Done |

### Sequence diagram: send and acknowledge an SOS

```mermaid
sequenceDiagram
  autonumber
  actor S as Sender
  participant SP as SosSenderPanel
  participant API as FastAPI /trips/{id}/sos
  participant DB as PostgreSQL
  participant RT as Supabase Realtime
  participant R as Other members' apps
  actor H as Host
  S->>SP: hold SOS button 2 s
  SP->>SP: 5 s cancel countdown
  SP->>API: POST /trips/{id}/sos {lat, lng, message}
  API->>API: member? trip active? rate limit 5 / 10 min
  API->>DB: INSERT sos_alerts (status = active), notifications
  API->>DB: realtime.send(topic sos-alerts:{trip})
  DB-->>RT: message after commit (RLS: members only)
  RT-->>R: broadcast {alert id, status}
  R->>API: GET /trips/{id}/sos/active
  API-->>R: alert details
  R-->>H: full-screen SOS alert
  H->>API: POST /trips/{id}/sos/{sos_id}/acknowledge
  API->>DB: conditional UPDATE where status = active
  alt row updated
    API-->>H: 200, sender notified
  else already resolved or cancelled
    API-->>H: 409 Conflict
  end
```

### Class diagram: SOS, RSVP and trip lifecycle

```mermaid
classDiagram
  direction TB
  class Trip {
    +int id
    +int host_id
    +TripStatus trip_status
    +date end_date
    +datetime rsvp_deadline
    +str meeting_point_name
    +Decimal meeting_point_lat
    +Decimal meeting_point_lng
    +int realtime_epoch
  }
  class TripMember {
    +MemberRole role
    +RSVPStatus rsvp_status
    +datetime rsvp_updated_at
  }
  class SOSAlert {
    +int id
    +int trip_id
    +int user_id
    +SOSStatus status
    +float latitude
    +float longitude
    +str message
    +datetime resolved_at
  }
  class SOSStatus {
    <<enumeration>>
    active
    resolved
    cancelled
  }
  class RSVPStatus {
    <<enumeration>>
    pending
    going
    maybe
    declined
  }
  class TripStatus {
    <<enumeration>>
    active
    ended
  }
  class SosRouter {
    <<router>>
    +create_sos_alert()
    +get_active_sos_alerts()
    +acknowledge_sos_alert()
    +resolve_sos_alert()
    +cancel_sos_alert()
    -_apply_active_sos_transition()
  }
  class TripLifecycle {
    <<module>>
    +trip_has_ended(trip) bool
    +trip_end_reason(trip) str
    +require_trip_not_ended(trip)
  }
  class TripAccess {
    <<module>>
    +require_trip_member()
    +require_trip_host()
    +require_visible_trip_membership()
  }
  class RealtimeService {
    <<module>>
    +convoy_topic(trip_id, epoch)
    +sos_topic(trip_id)
    +lifecycle_topic(trip_id)
    +publish(db, topic, event, payload)
  }
  class sosSender_js {
    <<frontend>>
    +createSosTriggerController()
    +buildFreshSosSmsDraft()
    +dispatchServerConfirmedSos()
    +createSosSiren()
  }
  class sosReceiver_js {
    <<frontend>>
    +createSosRealtimeController()
    +deduplicateSosAlerts()
    +upsertSosAlert()
  }
  Trip "1" *-- "*" TripMember
  Trip "1" *-- "*" SOSAlert
  SOSAlert --> SOSStatus
  TripMember --> RSVPStatus
  Trip --> TripStatus
  SosRouter ..> TripAccess
  SosRouter ..> TripLifecycle
  SosRouter ..> RealtimeService
  SosRouter ..> SOSAlert
  sosSender_js ..> SosRouter : HTTP
  sosReceiver_js ..> RealtimeService : subscribes
```

### Review and retrospective

- **Delivered:** live convoy map with stale markers and regroup alerts, SOS with cancel window, SMS fallback and host handling, RSVP with deadline, host transfer, member removal, trip ending, OSRM routes, percentage splits, nudges, RLS. Tests: `test_sos.py`, `test_rsvp.py`, `test_trip_membership_controls.py`, `test_routing.py`, `test_database_security.py`, `convoyMapUtils.test.js`, `sosSender.test.js`, `sosReceiver.test.js`.
- **Went well:** atomic SOS transitions (conditional update) removed a race where two simultaneous requests (for example from the host's two open tabs) could both resolve the same alert.
- **To improve:** removed members could still listen on an old Realtime channel; fixed by adding `realtime_epoch` to the convoy topic so removal rotates the channel.

<div class="page-break"></div>

## Sprint 4: Release readiness

**Dates:** 1 – 2 December 2026. **Goal:** make the app safe and reliable enough to deploy: security hardening, offline use, admin reports, data retention, backups and production deployment.

### Sprint backlog

| Story / task | Owner(s) | Result |
|---|---|---|
| US-16 smart stops (Overpass) | Kavish (API), Rahul (panel) | Done |
| US-44 rate limits; security headers, request limits | Ruhan | Done |
| US-12 notification centre | Kavish and Ruhan (API), Bhavin (UI) | Done |
| US-50 offline trip view, US-51 server wake notice | Bhavin | Done |
| US-52 admin reports | Manthan (API), Rahul (dashboard) | Done |
| US-53 retention cleanup | Mrunali | Done |
| US-54 backup and restore; Vercel and Render deployment | Rahul | Done |
| SOS over private Realtime channel with database-change fallback | Ruhan, Kaushal | Done |
| End-to-end browser test suite, isolated test backend | Manthan | Done |

### Sequence diagram: offline trip view and recovery

```mermaid
sequenceDiagram
  autonumber
  actor M as Member
  participant UI as TripDetails page
  participant RQ as React Query
  participant OC as offlineTripCache (localStorage)
  participant SW as Service worker
  participant API as FastAPI
  M->>UI: open trip (online)
  UI->>RQ: useQuery(trip)
  RQ->>API: GET /trips/{id}
  API-->>RQ: trip data
  RQ->>OC: save snapshot for this user
  Note over M,API: connection lost
  M->>UI: open trip again
  UI->>SW: load app shell
  SW-->>UI: cached HTML, JS, CSS
  UI->>RQ: useQuery(trip)
  RQ->>API: request fails (offline)
  RQ->>OC: read snapshot
  OC-->>UI: trip (read-only, edit buttons disabled)
  Note over M,API: connection restored
  UI->>RQ: invalidate and refetch
  RQ->>API: GET /trips/{id}
  API-->>UI: live data, edits enabled again
```

### Class diagram: security, reporting and data lifecycle

```mermaid
classDiagram
  direction TB
  class HttpHardening {
    <<module>>
    +install_http_hardening(app)
  }
  class SharedRateLimiter {
    +consume(scope, subject) int
  }
  class RateLimits {
    <<module>>
    +LIMITS: dict
    +enforce_rate_limit(scope, subject)
    +delete_expired_counters()
  }
  class Limit {
    +int hits
    +int seconds
    +str message
  }
  class RateLimitCounter {
    +str scope
    +str subject
    +int window_start
    +int hits
  }
  class AdminService {
    <<module>>
    +get_overview_report(db)
    +get_active_trips_report(db)
    +get_group_sizes_report(db)
    +get_sos_report(db)
    +get_expenses_report(db)
    +get_trip_reports(db)
  }
  class AdminRouter {
    <<router>>
    +get_admin_overview_report()
    +get_sos_report()
    +get_expenses_report()
  }
  class RetentionService {
    <<module>>
    +clean_ended_trip_data(db, retention_days, dry_run) RetentionResult
  }
  class RetentionResult {
    +datetime cutoff
    +int telemetry_count
    +int sos_count
    +bool dry_run
  }
  class offlineTripCache_js {
    <<frontend>>
    +createOfflineTripCache()
    +makeOfflineTripCacheKey(userId, tripId)
    +sanitizeOfflineTripSnapshot()
  }
  class apiResilience_js {
    <<frontend>>
    +installApiResilience(axios)
    +shouldRetryRequest()
    +getRetryDelayMs()
    +warmUpBackend()
  }
  RateLimits *-- Limit
  RateLimits ..> SharedRateLimiter
  SharedRateLimiter ..> RateLimitCounter : upsert
  AdminRouter ..> AdminService
  RetentionService ..> RetentionResult
  apiResilience_js ..> offlineTripCache_js
```

### Review and retrospective

- **Delivered:** smart stops, rate limits stored in the database, security headers, notification centre, offline trip view, wake-up notice, admin reports, retention job, verified backup and restore, production deployment, end-to-end tests. Tests: `test_http_hardening.py`, `test_admin_reporting.py`, `test_retention.py`, `test_backup_restore.py`, `offlineTripCache.test.js`, `apiResilience.test.js`, Playwright `journeys.spec.js`.
- **Went well:** the browser test suite runs against a throwaway database, so it never touches production data.
- **To improve:** in-memory rate limits reset when Render restarted; they were moved into the `rate_limit_counters` table.

<div class="page-break"></div>

## Sprint 5: Trip workspace and travel workspace

**Dates:** 2 – 3 December 2026. **Goal:** turn each trip into a complete workspace (plan, bookings, lists, chat, files, journal, costs) and add a personal travel workspace.

### Sprint backlog

| Story / task | Owner(s) | Result |
|---|---|---|
| US-13 itinerary, US-14 saved places, US-17 next stop and weather | Kavish (API), Rahul (planner) | Done |
| US-18 map location picker and meeting point | Ruhan (place search API), Kavish (meeting point), Rahul (picker) | Done |
| US-19 bookings, US-20 transport | Kavish (API), Kaushal (panels) | Done |
| US-27 currency lock, spending caps, CSV | Kavish (API), Rahul (costs panel) | Done |
| US-28 chat, US-29 notes and links, US-30 polls | Kanika (API), Jay (board) | Done |
| US-31 packing and to-do lists | Kanika (API), Kaushal (lists) | Done |
| US-32 files, US-33 journal | Kavish (API, storage), Jay (panels) | Done |
| US-38 location sharing across pages | Jay | Done |
| US-45 Atlas, US-46 Collections | Kavish (API and pages) | Done |
| US-47 Journey, US-48 Vacay | Kavish (API and pages) | Done |
| Tables and migrations for all new records, except the travel workspace table and its two migrations (Kavish) | Mrunali | Done |
| Storage bucket, signed links; Realtime refresh signals | Ruhan | Done |
| System, GUI, mutation and non-functional testing; final documents | Manthan | Done |

### Sequence diagram: upload and download a trip file

```mermaid
sequenceDiagram
  autonumber
  actor M as Member
  participant FP as TripFilesPanel
  participant API as FastAPI /trips/{id}/files
  participant FT as file_types
  participant ST as trip_file_storage
  participant SS as Supabase Storage
  participant DB as PostgreSQL
  M->>FP: choose file (ticket.pdf)
  FP->>API: POST /trips/{id}/files?filename=ticket.pdf (stream)
  API->>API: member? trip active? upload limit 20 / 10 min
  API->>API: read in chunks, stop if > 5 MB
  API->>FT: detect type from extension and content signature
  FT-->>API: application/pdf
  API->>DB: count files (max 25 per trip)
  API->>ST: upload(bytes, path)
  ST->>SS: PUT object (service key)
  API->>DB: INSERT trip_files (storage_path)
  API-->>FP: 201 file metadata
  M->>FP: download
  FP->>API: GET /trips/{id}/files/{file_id}/link
  API->>ST: create signed URL (short expiry)
  ST-->>API: signed URL
  API-->>FP: URL
  FP->>SS: GET signed URL
  SS-->>M: file
```

### Class diagram: trip workspace records

**Part A: planning, bookings and costs**

```mermaid
classDiagram
  direction TB
  class Trip {
    +int id
  }
  class ItineraryStop {
    +date stop_date
    +int position
    +str title
    +str kind
    +time local_time
    +float latitude
    +float longitude
  }
  class SavedPlace {
    +str name
    +str category
    +float latitude
    +float longitude
  }
  class TripNextStop {
    +int trip_id
    +int stop_id
  }
  class TripBooking {
    +str title
    +str category
    +str status
    +date start_date
    +str confirmation
  }
  class TripTransport {
    +str category
    +datetime departure
    +str departure_zone
    +datetime arrival
    +str arrival_zone
  }
  class TripSpendingCap {
    +str currency
    +Decimal amount
  }
  Trip "1" *-- "*" ItineraryStop
  Trip "1" *-- "*" SavedPlace
  SavedPlace "0..1" <-- "*" ItineraryStop : scheduled from
  Trip "1" *-- "0..1" TripNextStop
  TripNextStop --> ItineraryStop
  Trip "1" *-- "*" TripBooking
  Trip "1" *-- "*" TripTransport
  Trip "1" *-- "*" TripSpendingCap
```

**Part B: lists, board, files and journal**

```mermaid
classDiagram
  direction TB
  class Trip {
    +int id
  }
  class TripChecklistItem {
    +str kind
    +str title
    +int assignee_id
    +date due_date
    +int quantity
    +bool completed
  }
  class TripPost {
    +str kind
    +str title
    +str body
    +str url
    +int author_id
  }
  class TripPoll {
    +str question
    +list options
    +bool closed
  }
  class TripPollVote {
    +int user_id
    +int option_index
  }
  class TripFile {
    +str filename
    +int size_bytes
    +str content_type
    +str storage_path
    +bool is_journal_photo
  }
  class TripJournalEntry {
    +date entry_date
    +str title
    +str notes
    +list photo_ids
  }
  Trip "1" *-- "*" TripChecklistItem
  Trip "1" *-- "*" TripPost
  Trip "1" *-- "*" TripPoll
  TripPoll "1" *-- "*" TripPollVote
  Trip "1" *-- "*" TripFile
  Trip "1" *-- "*" TripJournalEntry
  TripJournalEntry ..> TripFile : photo_ids
```

`TravelRecord` belongs to a user, not a trip: one table stores Collections places, Vacay leave days and allowances, and Journey entries, told apart by `kind` and validated by a discriminated Pydantic union.

### Review and retrospective

- **Delivered:** the complete trip workspace (Plan, Bookings, Lists, Board, Files, Journal, Costs), the map location picker, app-wide location sharing, and the travel workspace (Atlas, Collections, Journey, Vacay). Tests: `test_itinerary.py`, `test_bookings_and_transport.py`, `test_lists_and_collaboration.py`, `test_trip_files_and_journal.py`, `test_trip_file_storage.py`, `test_costs.py`, `test_expense_currency.py`, `test_travel_workspace.py`, `travel.spec.js`, `responsive.spec.js`.
- **Went well:** the agreed layering (router → service → model, frontend `api/` → `utils/` → components) let many features be added in two days without breaking earlier ones; the full regression suite stayed green.
- **To improve:** the sprint was too short for its size; some planned items were moved to the "not implemented" list (`13_Unimplemented_Requirements`).
