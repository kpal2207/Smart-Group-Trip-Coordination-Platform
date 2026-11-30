# ConvoySync Entity-Relationship (ER) Diagram

This document contains the consolidated database schema and Entity-Relationship (ER) model for the **ConvoySync (Smart Group Trip Coordination Platform)** database, updated for **Sprint 3**.

---

## 1. Visual ER Diagram (Mermaid)

```mermaid
erDiagram
    USERS ||--o{ TRIPS : "hosts"
    USERS ||--o{ TRIP_MEMBERS : "joins"
    TRIPS ||--|{ TRIP_MEMBERS : "has"
    USERS ||--o{ CONVOY_TELEMETRY : "reports"
    TRIPS ||--o{ CONVOY_TELEMETRY : "tracks"
    USERS ||--o{ EXPENSES : "pays"
    TRIPS ||--o{ EXPENSES : "contains"
    EXPENSES ||--|{ EXPENSE_SPLITS : "divided into"
    USERS ||--o{ EXPENSE_SPLITS : "owes"
    EXPENSES ||--o{ DISPUTES : "disputed in"
    USERS ||--o{ DISPUTES : "raises"
    TRIPS ||--o{ SETTLEMENTS : "settles"
    USERS ||--o{ SETTLEMENTS : "pays/receives"
    USERS ||--o{ NOTIFICATIONS : "receives"
    TRIPS ||--o{ NOTIFICATIONS : "triggers"
    TRIPS ||--o| TRIP_SETTLEMENT_STATES : "tracks settlement"

    USERS {
        int id PK
        string name
        string email UK
        string password_hash
        datetime created_at
        datetime updated_at
    }

    TRIPS {
        int id PK
        string title
        text description
        string destination
        date start_date
        date end_date
        int host_id FK
        string trip_code UK
        string meeting_point_name "Sprint 3: Nullable"
        numeric meeting_point_lat "Sprint 3: Nullable, range -90 to 90"
        numeric meeting_point_lng "Sprint 3: Nullable, range -180 to 180"
        datetime rsvp_deadline "Sprint 3: Nullable UTC"
        string trip_status "Sprint 3: active or ended, default active"
        datetime created_at
        datetime updated_at
    }

    TRIP_MEMBERS {
        int id PK
        int trip_id FK
        int user_id FK
        string role "host or member"
        datetime joined_at
    }

    CONVOY_TELEMETRY {
        bigint id PK
        int trip_id FK
        int user_id FK
        numeric latitude
        numeric longitude
        float speed_kmh
        numeric heading
        boolean is_ghost_mode
        datetime recorded_at
    }

    EXPENSES {
        int id PK
        int trip_id FK
        int payer_id FK
        string title
        numeric amount
        string currency
        string category
        text description
        string status "pending_review, accepted, or disputed"
        datetime created_at
        datetime updated_at
    }

    EXPENSE_SPLITS {
        int id PK
        int expense_id FK
        int user_id FK
        numeric share_amount
        boolean is_accepted
        datetime created_at
    }

    DISPUTES {
        int id PK
        int expense_id FK
        int raised_by_id FK
        text reason
        string status "open, reviewed, or resolved"
        text host_review_notes
        datetime created_at
        datetime resolved_at
    }

    SETTLEMENTS {
        int id PK
        int trip_id FK
        int payer_id FK
        int payee_id FK
        numeric amount
        string currency
        string payment_method
        text notes
        datetime created_at
    }

    NOTIFICATIONS {
        int id PK
        int user_id FK
        int trip_id FK
        int expense_id FK
        string type
        text message
        boolean is_read
        datetime created_at
    }

    TRIP_SETTLEMENT_STATES {
        int id PK
        int trip_id FK "Unique, references trips.id"
        string status "active or settled"
        datetime settled_at
    }
```

---

## 2. Sprint 3 Additions & Schema Specifications

### `trips` Table Updates
In Sprint 3, the `trips` table is enhanced with meeting point coordination, RSVP deadlines, and trip lifecycle status.

| Column Name | Type | Nullable | Constraints & Defaults | Description |
|---|---|---|---|---|
| `meeting_point_name` | `VARCHAR(200)` | Yes | `NULL` | Human-readable rendezvous point (e.g., "Vadodara Station"). |
| `meeting_point_lat` | `NUMERIC(10, 8)` | Yes | `CHECK (-90 <= lat <= 90)` | Latitude coordinates for the group meeting point. |
| `meeting_point_lng` | `NUMERIC(11, 8)` | Yes | `CHECK (-180 <= lng <= 180)` | Longitude coordinates for the group meeting point. |
| `rsvp_deadline` | `TIMESTAMPTZ` | Yes | `NULL` | Cutoff timestamp in UTC for members to confirm attendance. |
| `trip_status` | `VARCHAR(20)` | No | `DEFAULT 'active'`, `CHECK (trip_status IN ('active', 'ended'))` | Current lifecycle state of the trip. |

### Business & Integrity Rules
1. **Host-Only Control**: Only the trip host (`host_id`) may modify `meeting_point_name`, `meeting_point_lat`, `meeting_point_lng`, `rsvp_deadline`, or mark `trip_status` as `ended`.
2. **Backwards Compatibility**: Existing trips retain full validity. `meeting_point_*` and `rsvp_deadline` are optional (`NULL`), and existing trips default to `trip_status = 'active'`.
3. **Trip Lifecycle**:
   * When `trip_status == 'active'`, members can report telemetry pings.
   * When `trip_status == 'ended'`, location pings and new member joins are rejected.
