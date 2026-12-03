---
title: "Database Design"
subtitle: "ERD, relational schema, constraints, migrations and Row Level Security"
docid: "G8-DB-002"
version: "2.0 (replaces docs/ERD.md)"
authors: "Mrunali (database owner)"
---

# Database Design

## 1. Overview

ConvoySync stores its data in PostgreSQL (hosted by Supabase). The schema has **26 tables**, created and evolved by **29 Alembic migrations**. The same SQLAlchemy models also run on SQLite, which the automated tests use. This document replaces the Sprint 1 `docs/ERD.md`, which described only users, trips, members and expenses.

| Group | Tables |
|---|---|
| Accounts and trips | `users`, `trips`, `trip_members`, `notifications` |
| Money | `expenses`, `expense_splits`, `disputes`, `settlements`, `trip_settlement_states`, `trip_spending_caps` |
| Convoy and safety | `convoy_telemetry`, `sos_alerts` |
| Planning | `itinerary_stops`, `saved_places`, `trip_next_stops`, `trip_bookings`, `trip_transports` |
| Collaboration and files | `trip_checklist_items`, `trip_posts`, `trip_polls`, `trip_poll_votes`, `trip_files`, `trip_journal_entries` |
| Personal travel workspace | `travel_records` |
| Platform | `rate_limit_counters`, `storage_deletion_queue` |

## 2. Entity-Relationship Diagrams

The ERD is drawn in three parts so it stays readable. `users` and `trips` appear in every part. Crow's-foot notation: `||` exactly one, `o|` zero or one, `|{` one or more, `o{` zero or more.

### 2.1 Accounts, trips and money

```mermaid
erDiagram
  direction LR
  USERS ||--o{ TRIP_MEMBERS : "joins as"
  TRIPS ||--|{ TRIP_MEMBERS : has
  USERS ||--o{ TRIPS : hosts
  TRIPS ||--o{ EXPENSES : records
  USERS ||--o{ EXPENSES : pays
  EXPENSES ||--|{ EXPENSE_SPLITS : "split into"
  USERS ||--o{ EXPENSE_SPLITS : owes
  EXPENSES ||--o{ DISPUTES : "disputed by"
  USERS ||--o{ DISPUTES : raises
  TRIPS ||--o{ SETTLEMENTS : "settled by"
  USERS ||--o{ SETTLEMENTS : "pays / receives"
  TRIPS ||--o| TRIP_SETTLEMENT_STATES : "has state"
  TRIPS ||--o{ TRIP_SPENDING_CAPS : "capped by"
  USERS ||--o{ NOTIFICATIONS : receives
  TRIPS ||--o{ NOTIFICATIONS : about
  USERS {
    int id PK
    varchar email UK
    varchar name
    bool is_admin
    varchar auth_subject UK
  }
  TRIPS {
    int id PK
    varchar title
    varchar destination
    date start_date
    date end_date
    int host_id FK
    varchar trip_code UK
    varchar trip_status
    datetime rsvp_deadline
    int realtime_epoch
  }
  TRIP_MEMBERS {
    int id PK
    int trip_id FK
    int user_id FK
    varchar role
    varchar rsvp_status
  }
  EXPENSES {
    int id PK
    int trip_id FK
    int payer_id FK
    numeric amount
    varchar currency
    varchar status
  }
  EXPENSE_SPLITS {
    int id PK
    int expense_id FK
    int user_id FK
    numeric share_amount
    bool is_accepted
  }
  DISPUTES {
    int id PK
    int expense_id FK
    int raised_by_id FK
    text reason
    varchar status
  }
  SETTLEMENTS {
    int id PK
    int trip_id FK
    int payer_id FK
    int payee_id FK
    numeric amount
  }
  TRIP_SETTLEMENT_STATES {
    int trip_id PK
    varchar status
  }
  TRIP_SPENDING_CAPS {
    int trip_id PK
    varchar currency PK
    numeric amount
  }
  NOTIFICATIONS {
    int id PK
    int user_id FK
    int trip_id FK
    int expense_id FK
    varchar notification_type
    bool is_read
  }
```

### 2.2 Convoy, safety and platform

```mermaid
erDiagram
  TRIPS ||--o{ CONVOY_TELEMETRY : "tracks"
  USERS ||--o{ CONVOY_TELEMETRY : "reports"
  TRIPS ||--o{ SOS_ALERTS : "receives"
  USERS ||--o{ SOS_ALERTS : "sends"
  USERS ||--o{ TRAVEL_RECORDS : "keeps"
  CONVOY_TELEMETRY {
    bigint id PK
    int trip_id FK
    int user_id FK
    numeric latitude
    numeric longitude
    float speed_kmh
    numeric heading
    bool is_ghost_mode
    datetime client_sent_at
    datetime recorded_at
  }
  SOS_ALERTS {
    int id PK
    int trip_id FK
    int user_id FK
    varchar status
    float latitude
    float longitude
    text message
    datetime resolved_at
  }
  TRAVEL_RECORDS {
    int id PK
    int user_id FK
    varchar kind
    int year_key
    json data
  }
  RATE_LIMIT_COUNTERS {
    varchar scope PK
    varchar subject PK
    bigint window_start PK
    int hits
  }
  STORAGE_DELETION_QUEUE {
    int id PK
    varchar object_path UK
    int attempts
    varchar last_error
  }
```

`rate_limit_counters` and `storage_deletion_queue` are infrastructure tables without foreign keys: a counter row belongs to a scope and subject (user id), and a queued object path stays valid after its `trip_files` row is gone.

### 2.3 Planning, collaboration and files

```mermaid
erDiagram
  direction LR
  TRIPS ||--o{ ITINERARY_STOPS : plans
  TRIPS ||--o{ SAVED_PLACES : keeps
  SAVED_PLACES |o--o{ ITINERARY_STOPS : "scheduled as"
  TRIPS ||--o| TRIP_NEXT_STOPS : "points to"
  ITINERARY_STOPS ||--o{ TRIP_NEXT_STOPS : "is next"
  TRIPS ||--o{ TRIP_BOOKINGS : has
  TRIPS ||--o{ TRIP_TRANSPORTS : has
  TRIPS ||--o{ TRIP_CHECKLIST_ITEMS : lists
  USERS |o--o{ TRIP_CHECKLIST_ITEMS : "assigned"
  TRIPS ||--o{ TRIP_POSTS : "chat, notes, links"
  USERS |o--o{ TRIP_POSTS : writes
  TRIPS ||--o{ TRIP_POLLS : asks
  TRIP_POLLS ||--o{ TRIP_POLL_VOTES : collects
  USERS ||--o{ TRIP_POLL_VOTES : casts
  TRIPS ||--o{ TRIP_FILES : stores
  USERS |o--o{ TRIP_FILES : uploads
  TRIPS ||--o{ TRIP_JOURNAL_ENTRIES : remembers
  ITINERARY_STOPS {
    int id PK
    int trip_id FK
    date stop_date
    int position
    varchar kind
    time local_time
    int saved_place_id FK
    float latitude
    float longitude
  }
  SAVED_PLACES {
    int id PK
    int trip_id FK
    varchar name
    varchar category
  }
  TRIP_NEXT_STOPS {
    int trip_id PK
    int stop_id FK
  }
  TRIP_BOOKINGS {
    int id PK
    int trip_id FK
    varchar category
    varchar status
    date start_date
  }
  TRIP_TRANSPORTS {
    int id PK
    int trip_id FK
    varchar category
    datetime departure
    varchar departure_zone
    datetime arrival
    varchar arrival_zone
  }
  TRIP_CHECKLIST_ITEMS {
    int id PK
    int trip_id FK
    varchar kind
    int assignee_id FK
    bool completed
  }
  TRIP_POSTS {
    int id PK
    int trip_id FK
    int author_id FK
    varchar kind
    text body
    varchar url
  }
  TRIP_POLLS {
    int id PK
    int trip_id FK
    varchar question
    json options
    bool closed
  }
  TRIP_POLL_VOTES {
    int poll_id PK
    int user_id PK
    int option_index
  }
  TRIP_FILES {
    int id PK
    int trip_id FK
    int uploaded_by FK
    varchar filename
    int size_bytes
    varchar storage_path UK
    bool is_journal_photo
  }
  TRIP_JOURNAL_ENTRIES {
    int id PK
    int trip_id FK
    date entry_date
    varchar title
    json photo_ids
  }
```

## 3. Relational schema

The complete schema, generated from the SQLAlchemy models on the release commit. Types are shown as PostgreSQL types; enumerations are stored as `varchar` with the allowed values listed in §4.

| Table | Columns (PK **bold**, FK → target, NN = not null) | Unique / check constraints |
|---|---|---|
| `convoy_telemetry` | **`id` bigint**; `trip_id` int → trips.id NN; `user_id` int → users.id NN; `latitude` numeric(10, 8) NN; `longitude` numeric(11, 8) NN; `speed_kmh` float NN; `heading` numeric(5, 2); `is_ghost_mode` bool NN; `client_sent_at` timestamp; `recorded_at` timestamp NN | CHECK: ck_convoy_telemetry_speed_nonnegative, ck_convoy_telemetry_latitude_range, ck_convoy_telemetry_heading_range, ck_convoy_telemetry_longitude_range |
| `disputes` | **`id` int**; `expense_id` int → expenses.id NN; `raised_by_id` int → users.id NN; `reason` text NN; `status` varchar(21) NN; `host_notes` text; `created_at` timestamp NN; `resolved_at` timestamp |  |
| `expense_splits` | **`id` int**; `expense_id` int → expenses.id NN; `user_id` int → users.id NN; `share_amount` numeric(10, 2) NN; `is_accepted` bool NN; `created_at` timestamp NN |  |
| `expenses` | **`id` int**; `trip_id` int → trips.id NN; `payer_id` int → users.id NN; `title` varchar(200) NN; `amount` numeric(10, 2) NN; `currency` varchar(3) NN; `category` varchar(50) NN; `description` text; `status` varchar(14) NN; `created_at` timestamp NN; `updated_at` timestamp NN |  |
| `itinerary_stops` | **`id` int**; `trip_id` int → trips.id NN; `stop_date` date NN; `position` int NN; `title` varchar(200) NN; `local_time` time; `location` varchar(200); `notes` text; `kind` varchar(12) NN; `route_details` text; `saved_place_id` int → saved_places.id; `latitude` float; `longitude` float | UNIQUE (trip_id,stop_date,position); CHECK: ck_itinerary_stop_position |
| `notifications` | **`id` int**; `user_id` int → users.id NN; `trip_id` int → trips.id NN; `expense_id` int → expenses.id; `message` text NN; `notification_type` varchar(50) NN; `is_read` bool NN; `created_at` timestamp NN |  |
| `rate_limit_counters` | **`scope` varchar(32)**; **`subject` varchar(64)**; **`window_start` bigint**; `hits` int NN |  |
| `saved_places` | **`id` int**; `trip_id` int → trips.id NN; `name` varchar(200) NN; `location` varchar(200); `category` varchar(20) NN; `latitude` float; `longitude` float |  |
| `settlements` | **`id` int**; `trip_id` int → trips.id NN; `payer_id` int → users.id NN; `payee_id` int → users.id NN; `amount` numeric(10, 2) NN; `currency` varchar(3) NN; `notes` varchar(255); `created_at` timestamp NN |  |
| `sos_alerts` | **`id` int**; `trip_id` int → trips.id NN; `user_id` int → users.id NN; `status` varchar(9) NN; `latitude` float; `longitude` float; `message` text; `created_at` timestamp NN; `updated_at` timestamp NN; `resolved_at` timestamp |  |
| `storage_deletion_queue` | **`id` int**; `object_path` varchar(300) NN; `enqueued_at` timestamp NN; `attempts` int NN; `last_error` varchar(200) | UNIQUE (object_path) |
| `travel_records` | **`id` int**; `user_id` int → users.id NN; `year_key` int; `kind` varchar(16) NN; `data` json NN | UNIQUE (user_id,year_key) |
| `trip_bookings` | **`id` int**; `trip_id` int → trips.id NN; `title` varchar(200) NN; `category` varchar(20) NN; `status` varchar(20) NN; `start_date` date NN; `end_date` date; `local_time` time; `confirmation` varchar(100) |  |
| `trip_checklist_items` | **`id` int**; `trip_id` int → trips.id NN; `kind` varchar(20) NN; `title` varchar(200) NN; `assignee_id` int → users.id; `due_date` date; `quantity` int; `completed` bool NN |  |
| `trip_files` | **`id` int**; `trip_id` int → trips.id NN; `uploaded_by` int → users.id; `filename` varchar(200) NN; `size_bytes` int NN; `content_type` varchar(100); `contents` bytea; `storage_path` varchar(300); `is_journal_photo` bool NN; `uploaded_at` timestamp NN | UNIQUE (storage_path); CHECK: ck_trip_files_single_location |
| `trip_journal_entries` | **`id` int**; `trip_id` int → trips.id NN; `entry_date` date NN; `title` varchar(200) NN; `notes` text NN; `photo_ids` json NN |  |
| `trip_members` | **`id` int**; `trip_id` int → trips.id NN; `user_id` int → users.id NN; `role` varchar(6) NN; `rsvp_status` varchar(8) NN; `rsvp_updated_at` timestamp; `joined_at` timestamp NN | UNIQUE (trip_id,user_id) |
| `trip_next_stops` | **`trip_id` int** → trips.id; `stop_id` int → itinerary_stops.id NN |  |
| `trip_poll_votes` | **`poll_id` int** → trip_polls.id; **`user_id` int** → users.id; `option_index` int NN |  |
| `trip_polls` | **`id` int**; `trip_id` int → trips.id NN; `question` varchar(200) NN; `options` json NN; `closed` bool NN; `created_at` timestamp NN |  |
| `trip_posts` | **`id` int**; `trip_id` int → trips.id NN; `author_id` int → users.id; `kind` varchar(12) NN; `title` varchar(200); `body` text; `url` varchar(2083); `created_at` timestamp NN |  |
| `trip_settlement_states` | **`trip_id` int** → trips.id; `status` varchar(7) NN; `settled_at` timestamp; `updated_at` timestamp NN |  |
| `trip_spending_caps` | **`trip_id` int** → trips.id; **`currency` varchar(3)**; `amount` numeric(12, 2) NN |  |
| `trip_transports` | **`id` int**; `trip_id` int → trips.id NN; `title` varchar(200) NN; `category` varchar(20) NN; `departure` timestamp NN; `departure_zone` varchar(100) NN; `departure_place` varchar(200); `arrival` timestamp NN; `arrival_zone` varchar(100) NN; `arrival_place` varchar(200) |  |
| `trips` | **`id` int**; `title` varchar(200) NN; `description` text; `destination` varchar(200) NN; `start_date` date NN; `end_date` date NN; `host_id` int → users.id NN; `trip_code` varchar(8) NN UQ; `meeting_point_name` varchar(200); `meeting_point_lat` numeric(10, 8); `meeting_point_lng` numeric(11, 8); `rsvp_deadline` timestamp; `trip_status` varchar(20) NN; `realtime_epoch` int NN; `created_at` timestamp NN; `updated_at` timestamp NN | CHECK: ck_trips_meeting_point_longitude_range, ck_trips_status_valid, ck_trips_meeting_point_latitude_range, ck_trips_realtime_epoch_positive |
| `users` | **`id` int**; `name` varchar(100) NN; `email` varchar(255) NN UQ; `password_hash` varchar(255) NN; `is_admin` bool NN; `auth_subject` varchar(64); `created_at` timestamp NN; `updated_at` timestamp NN | UNIQUE (auth_subject) |

## 4. Domain values (enumerations)

| Column | Allowed values |
|---|---|
| `trips.trip_status` | `active`, `ended` |
| `trip_members.role` | `host`, `member` |
| `trip_members.rsvp_status` | `pending`, `going`, `maybe`, `declined` |
| `expenses.status` | `pending_review`, `accepted`, `disputed`, `resolved_keep_split`, `resolved_modify_split` |
| `disputes.status` | `pending`, `resolved_keep_split`, `resolved_modify_split` |
| `trip_settlement_states.status` | `active`, `settled` |
| `sos_alerts.status` | `active`, `resolved`, `cancelled` |
| `itinerary_stops.kind` | `stop`, `activity` (an activity must have `local_time`) |
| `saved_places.category` | `fuel`, `ev`, `food`, `rest`, `lodging`, `sight`, `other` |
| `trip_bookings.category` / `status` | `lodging`, `parking`, `activity` / `planned`, `confirmed`, `cancelled` |
| `trip_transports.category` | `flight`, `train`, `ferry`, `other` |
| `trip_checklist_items.kind` | `task`, `packing` |
| `trip_posts.kind` | `chat`, `note`, `link` |
| `travel_records.kind` | `place` (status `idea`, `planned`, `visited`), `leave` (`vacation`, `half_day`, `holiday`, `flex`), `allowance`, `journey` |

## 5. Integrity rules

**Keys and uniqueness.** Every table has a surrogate integer primary key except the association and state tables, which use composite or shared keys: `trip_poll_votes (poll_id, user_id)` (one vote per member per poll), `trip_spending_caps (trip_id, currency)`, `trip_settlement_states (trip_id)`, `trip_next_stops (trip_id)` (one next stop per trip) and `rate_limit_counters (scope, subject, window_start)`. Further unique constraints: `users.email`, `users.auth_subject`, `trips.trip_code`, `trip_members (trip_id, user_id)`, `itinerary_stops (trip_id, stop_date, position)`, `trip_files.storage_path`, `storage_deletion_queue.object_path`, `travel_records (user_id, year_key)` (one leave allowance per year).

**CHECK constraints.** Telemetry latitude −90..90, longitude −180..180, heading 0..360 and speed ≥ 0; meeting point latitude and longitude ranges; `trips.trip_status` in (`active`, `ended`); `realtime_epoch` > 0; itinerary `position` ≥ 0; a trip file is stored either in the database or in Storage, never both (`ck_trip_files_single_location`).

**Referential actions.** 34 foreign keys use `ON DELETE CASCADE`, so deleting a trip removes all its records. Five use `ON DELETE SET NULL` so history survives the deletion of the referenced row: checklist assignee, post author, file uploader, notification's expense, and a stop's saved place.

**Money.** Amounts are `numeric(10,2)` (caps `numeric(12,2)`), never floating point. Splits must add up to the expense amount; this is enforced in the service layer inside the same transaction.

**Indexes.** Besides primary keys and unique constraints there are indexes for the most frequent queries: telemetry by `(trip_id, user_id, recorded_at)` for "latest position per member", SOS by `(trip_id, status)` and `created_at`, trips by status and dates for admin reports, expenses by trip, and posts by `(trip_id, kind, id)` for paging chat, notes and links.

## 6. Normalisation

The schema is in **third normal form** for all relational data: every non-key attribute depends on the whole key and only on the key. Examples: a member's role and RSVP depend on the pair (trip, user) and live in `trip_members`, not in `users` or `trips`; each share of an expense lives in `expense_splits` instead of repeating columns in `expenses`; poll votes are a separate table instead of counters in `trip_polls`.

Three deliberate, documented exceptions:

1. `trip_polls.options` and `trip_journal_entries.photo_ids` are small JSON arrays. They are always read and written as a whole, never queried by element, and an option's position is its identity in `trip_poll_votes.option_index`.
2. `travel_records.data` is JSON validated by a discriminated Pydantic union. These records are private to one user and never joined with other tables, so one flexible table replaced four very small ones.
3. `itinerary_stops` copies a saved place's name and coordinates when it is scheduled (a "location snapshot"), so later edits to the saved place do not silently move a planned stop.

## 7. Security in the database

The FastAPI backend connects as the database owner and performs every read and write. Browsers use Supabase only for sign-in and Realtime. Migration 20 makes this explicit:

- **RLS is enabled on every application table** and the privileges of the Supabase API roles (`anon`, `authenticated`) are revoked, so no table is reachable through the Supabase Data API with the public key.
- Membership checks for policies run in `SECURITY DEFINER` helper functions in a private schema (`app_private`), because policies evaluated as `authenticated` cannot see the protected `trip_members` table.

| Policy | On | Allows |
|---|---|---|
| `convoy_members_select_private_channel` | `realtime.messages` | Receive on `convoy:<trip>:<epoch>` only for members of an active trip with the current epoch |
| `sos_members_select_private_channel` | `realtime.messages` | Receive on `sos-alerts:<trip>` only for members of the trip |
| `trip_lifecycle_members_select_private_channel` | `realtime.messages` | Receive on `trip-lifecycle:<trip>` only for members |
| `sos_alerts_members_select` | `public.sos_alerts` | Members read their trip's alerts (database-change fallback) |
| `notifications_owner_select` | `public.notifications` | A user reads only their own notifications |
| insert policies on `realtime.messages` | | Removed by migrations 22 and 26: browsers cannot publish; only the backend does (`realtime.send`) |

The user's identity in policies is `auth.jwt() ->> 'email'`, matched to `users.email`. All Supabase-specific SQL is guarded so the migrations also run on plain PostgreSQL (CI) and are skipped on SQLite.

## 8. Migrations

Migrations live in `backend/alembic/versions/`. Each has an `upgrade` and a `downgrade`. The chain is linear except for one merge (29), created when the travel workspace and the telemetry change were developed in parallel. Production applies them with `alembic upgrade head` when the backend starts; `db_bootstrap.py` first validates an existing `users` table. `scripts/check_dev_target.py` refuses to run development tooling against a non-development database.

| # | Revision | Change | Sprint |
|---|---|---|---|
| 1 | `a2915d65f34b` | Create users table | 1 |
| 2 | `c431288f5de9` | Add trips and trip members | 1 |
| 3 | `e87b2190f331` | Add expense management tables (expenses, splits, disputes, settlements, notifications, settlement states) | 1 |
| 4 | `a91f6b2c7d40` | Add convoy telemetry table with coordinate checks | 2 |
| 5 | `b71e8f3d9a12` | Add SOS alerts table | 3 |
| 6 | `b3e8c1f9d2a0` | Add meeting point, RSVP deadline and status to trips | 3 |
| 7 | `b7c8d9e0f1a2` | Add RSVP fields to trip members | 3 |
| 8 | `c8d9e0f1a2b3` | Private SOS Realtime channel and `sos_alerts` RLS policies | 3 |
| 9 | `d1e2f3a4b5c6` | Admin role and reporting indexes | 4 |
| 10 | `e2f3a4b5c6d7` | Add trip itinerary stops | 5 |
| 11 | `f3a4b5c6d7e8` | Saved places and location snapshots on stops | 5 |
| 12 | `a4b5c6d7e8f9` | Link the meeting point to a chosen itinerary stop (next stop) | 5 |
| 13 | `c2d3e4f5a6b7` | Typed timed activities in the day plan | 5 |
| 14 | `b5c6d7e8f9a0` | Trip bookings | 5 |
| 15 | `c6d7e8f9a0b1` | Transport legs with local time and IANA time zone | 5 |
| 16 | `c9d0e1f2a3b4` | Checklists, polls and collaboration posts | 5 |
| 17 | `d7e8f9a0b1c2` | Member-scoped trip documents (files) | 5 |
| 18 | `d3e4f5a6b7c8` | Dated trip journal entries | 5 |
| 19 | `f1a2b3c4d5e6` | Per-trip spending caps by currency | 5 |
| 20 | `e5f6a7b8c9d0` | RLS on every application table, revoke API-role privileges, private convoy channels | 4 |
| 21 | `f6a7b8c9d0e1` | Trip files in a private Supabase Storage bucket | 5 |
| 22 | `a7b8c9d0e1f2` | Server-attested Realtime: only the backend publishes | 4 |
| 23 | `b8c9d0e1f2a3` | Storage deletion queue filled when a file row is deleted | 5 |
| 24 | `a8c3e1f5d7b9` | Bind each account to its Supabase Auth user id (`auth_subject`) | 4 |
| 25 | `d0e1f2a3b4c5` | Shared rate-limit counters | 4 |
| 26 | `b9c0d1e2f3a4` | Close the member-writable convoy simulation channel | 5 |
| 27 | `c0d1e2f3a4b5` | Record client send time of GPS updates (`client_sent_at`) | 5 |
| 28 | `e1f2a3b4c5d6` | Account-private travel workspace records | 5 |
| 29 | `e2f3a4b5c6d8` | Merge the travel workspace and telemetry migration branches | 5 |

## 9. Data lifecycle

- **Retention.** `services/retention.py` (run by `scripts/cleanup_ended_trip_data.py`) deletes telemetry of ended trips older than `RETENTION_DAYS`, and SOS alerts of ended trips that were resolved or cancelled before the cutoff. A dry run only counts rows. The whole clean-up is one transaction.
- **Files.** Deleting a `trip_files` row inserts its Storage path into `storage_deletion_queue` (database trigger), and a worker deletes the object with retries, so a failed Storage call never leaves an orphaned file unnoticed.
- **Seed data.** `scripts/seed_convoy_data.py` creates the demo trip "Goa Coastal Weekend" (trip code `GOASP2DM`) with four members, convoy positions, bookings, a ferry transport, checklists, posts and a poll (extended in pull request #100); it refuses a remote database unless `--allow-remote` is given, and clearing its telemetry also needs `--confirm-trip-code GOASP2DM`.
- **Backups.** Verified backup and restore scripts (see `04_System_Design` §3).

## 10. Database testing

| Test file | Tests | What it proves |
|---|---|---|
| `test_database_security.py` (PostgreSQL) | 33 | RLS is on for every model table; the security migration downgrades and re-applies cleanly; the storage migration refuses to downgrade over stored objects; API roles have no table privileges; Realtime policies admit members and refuse outsiders and removed members; browsers cannot publish |
| `test_user_bootstrap.py` | 13 | An existing `users` table is validated before migrations |
| `test_trip_sprint3_model.py` | 7 | Trip status, meeting point and epoch constraints |
| `test_convoy_telemetry_model.py` | 12 | Coordinate, heading and speed checks; indexes |
| `test_startup.py` | 2 | The application starts on a fresh database |
| `test_retention.py` | 6 | Retention deletes only eligible rows, dry run changes nothing |
| `test_seed_convoy_data.py`, `test_seed_convoy_data_safety.py` | 1 + 8 | Seeding is repeatable and refuses unsafe targets |
| `test_check_dev_target.py` | 16 | Development tooling refuses a non-development database |

The PostgreSQL tests run against a disposable local server (`postgres_harness.py`); they are skipped automatically when `CONVOYSYNC_TEST_POSTGRES_ADMIN_URL` is not set.
