---
title: "Design Document"
subtitle: "UML class, sequence, activity and state diagrams"
docid: "G8-DD-001"
version: "1.0"
authors: "Module owners; compiled by Manthan"
---

# Design Document

## 1. Index of UML diagrams

This document collects the domain class diagrams, the behavioural diagrams (activity and state) and the remaining sequence diagrams. Structural diagrams that belong to a sprint or a layer are kept with that material and listed here so every diagram can be found from one place.

| Diagram | Type | Location |
|---|---|---|
| Use case diagram (parts A and B) | Use case | `01_SRS` §7.1 |
| Sprint 1 domain model; add-expense sequence | Class, sequence | `03_Sprint_Details`, Sprint 1 |
| Authentication and telemetry; sign-in and telemetry sequence | Class, sequence | `03_Sprint_Details`, Sprint 2 |
| SOS, RSVP and trip lifecycle; SOS sequence | Class, sequence | `03_Sprint_Details`, Sprint 3 |
| Security, reporting, data lifecycle; offline sequence | Class, sequence | `03_Sprint_Details`, Sprint 4 |
| Trip workspace records (A, B); file upload sequence | Class, sequence | `03_Sprint_Details`, Sprint 5 |
| Architecture, deployment, backend layering | Component, deployment | `04_System_Design` §2, §3, §5 |
| Backend platform, services, adapters; frontend modules | Class | `05_Object_Design` §3–§5 |
| Entity-relationship diagrams (three parts) | ERD | `06_Database_Design` §2 |
| Join trip, add expense, live location, SOS, settle up, offline | Activity | this document §2 |
| SOS alert, trip, expense and dispute, location sharing, convoy marker, RSVP | State | this document §3 |
| Remove a member, create trip | Sequence | this document §4 |
| Domain model: trips, planning, convoy, SOS, travel workspace; expenses | Class | this document §5 |

## 2. Activity diagrams

### 2.1 Join a trip

```mermaid
flowchart TD
  A([Start: user has a code or invite link]) --> B{Signed in?}
  B -- No --> C[Sign in or sign up] --> D
  B -- Yes --> D[Submit join code]
  D --> E{More than 5 attempts in 60 s?}
  E -- Yes --> F[Show 'try again in N seconds'] --> Z([End])
  E -- No --> G{Code exists?}
  G -- No --> H[Show 'Trip not found'] --> Z
  G -- Yes --> I{Already a member?}
  I -- Yes --> K[Open trip workspace]
  I -- No --> J[Create membership: role member, RSVP pending] --> K
  K --> Z
```

### 2.2 Add an expense

```mermaid
flowchart TD
  A([Member opens Add expense]) --> B[Enter title, amount, currency, payer, split type]
  B --> C{Split type}
  C -- equal --> D[Select members]
  C -- custom --> E[Enter an amount per member]
  C -- percentage --> F[Enter a percentage per member]
  D & E & F --> G[Submit]
  G --> H{Trip ended?}
  H -- Yes --> X[409: expenses are read-only] --> Z([End])
  H -- No --> I{Valid? amount > 0, shares sum to amount or 100%}
  I -- No --> Y[422: show reason beside the field] --> B
  I -- Yes --> J{Currency equals the trip ledger currency, or first expense?}
  J -- No --> W[409: currency mismatch] --> B
  J -- Yes --> K[Compute shares in paise, spread remainder deterministically]
  K --> L[Save expense + splits + notifications in one transaction]
  L --> M[Members' balances and 'who owes whom' refresh]
  M --> Z
```

### 2.3 Share live location

A GPS timeout or "position unavailable" from the device does not stop sharing: the indicator shows a weak signal and the watcher keeps running (§3.4).

```mermaid
flowchart TD
  A([Member turns on 'Share my location']) --> B{Trip ended?}
  B -- Yes --> Z1[Sharing not offered] --> Z([End])
  B -- No --> C{Browser supports location?}
  C -- No --> U[Show 'not supported'] --> Z
  C -- Yes --> E[Start single app-wide GPS watcher; browser asks permission]
  E --> P{Permission granted?}
  P -- No --> D[Explain how to allow location] --> Z
  P -- Yes --> F[Receive fix]
  F --> G{Fix fresh? not older than 60 s, not in the future}
  G -- No --> F
  G -- Yes --> H{Throttle interval passed? depends on speed}
  H -- No --> F
  H -- Yes --> I[POST telemetry with Ghost Mode flag]
  I --> J{Response}
  J -- 201 --> K[Indicator: live, last synced time]
  J -- 409 trip ended --> M[Stop sharing: trip ended] --> Z
  J -- 401 / 403 / 404 --> R[Stop sharing: no longer a member or signed out] --> Z
  J -- network error, 429 or 5xx --> N[Mark sync problem; retry with the next fix]
  K & N --> O{User stops sharing?}
  O -- No --> F
  O -- Yes --> Q[Stop watcher, clear indicator] --> Z
```

### 2.4 Send an SOS

```mermaid
flowchart TD
  A([Member presses SOS]) --> B{Held for 2 s?}
  B -- No, released early --> Z([Nothing sent])
  B -- Yes --> C[Start 5 s cancel countdown, siren optional]
  C --> D{Cancelled within 5 s?}
  D -- Yes --> Z
  D -- No --> E{Last GPS fix fresher than 60 s?}
  E -- Yes --> F[Attach coordinates]
  E -- No --> G[Send without coordinates]
  F & G --> H{Online?}
  H -- No --> I[Open prepared SMS with location and map link] --> Y([End])
  H -- Yes --> J[POST /trips/id/sos]
  J --> K{Response}
  K -- 201 --> L[Show 'Your group has been alerted' and live status]
  K -- 429 --> M[Show 'call local emergency services 112']
  K -- 409 trip ended --> N[Show trip ended message]
  L --> O{Host acknowledges / resolves, or sender cancels}
  O --> Y
  M & N --> Y
```

### 2.5 Settle up

```mermaid
flowchart TD
  A([Member opens Settle up]) --> B[See simplified 'who owes whom']
  B --> C[Choose payee and amount]
  C --> D{Payee is self or not a member, or amount <= 0?}
  D -- Yes --> E[Show error] --> C
  D -- No --> F[Record settlement, notify payee]
  F --> G[Recompute balances]
  G --> H{All balances zero?}
  H -- Yes --> I[Mark trip settled, notify all, celebration]
  H -- No --> J[Show remaining balances]
  I & J --> Z([End])
```

### 2.6 Open a trip offline

```mermaid
flowchart TD
  A([Open trip]) --> B{Network available?}
  B -- Yes --> C[Fetch from API] --> D{Backend responds?}
  D -- Yes --> E[Show live data, save sanitised snapshot for this user] --> Z([End])
  D -- No, cold start --> F[Retry with backoff, show 'server is starting'] --> D
  B -- No --> G{Snapshot cached for this user?}
  G -- Yes --> H[Show trip read-only, disable edits, show offline banner]
  G -- No --> I[Show offline page]
  H --> J{Back online?}
  J -- Yes --> C
  J -- No --> H
  I --> Z
```

## 3. State diagrams

### 3.1 SOS alert

```mermaid
stateDiagram-v2
  [*] --> Holding: press SOS (client)
  Holding --> [*]: released before 2 s
  Holding --> Countdown: held 2 s
  Countdown --> [*]: cancelled within 5 s
  Countdown --> active: POST /sos succeeds
  state active {
    [*] --> unacknowledged
    unacknowledged --> acknowledged: host acknowledges
  }
  active --> resolved: host resolves
  active --> cancelled: sender or host cancels
  resolved --> [*]: deleted by retention after trip ends
  cancelled --> [*]: deleted by retention after trip ends
  note right of active
    Transitions use a conditional UPDATE
    (WHERE status = 'active'), a second
    conflicting request gets 409.
  end note
```

Server-side states are those stored in `sos_alerts.status`: `active`, `resolved`, `cancelled`. *Holding* and *Countdown* exist only in the sender's browser (`createSosTriggerController`). Acknowledgement is recorded as a notification to the sender; it does not change the stored status.

### 3.2 Trip

A trip has two independent parts of state, shown as two concurrent regions: its **lifecycle** (when it happens) and its **settlement** (whether the group's money is squared up). A trip can be settled while it is upcoming, live or ended, and a live trip that is settled still ends later.

```mermaid
stateDiagram-v2
  [*] --> Trip: host creates trip
  state Trip {
    [*] --> Upcoming
    Upcoming --> Live: start_date reached
    Upcoming --> Ended: host ends trip
    Live --> Ended: host ends trip
    Live --> Ended: end_date passed
    --
    [*] --> Open
    Open --> Settled: a settlement makes all balances zero
    Settled --> Open: new expense recorded (trip not ended)
  }
  note right of Trip
    Ended is read-only: no edits, telemetry,
    SOS or new expenses. Settlements allowed,
    so an ended trip can still become Settled,
    but never return to Open.
  end note
```

Stored values: `trip_status` is `active` or `ended`. *Upcoming* and *Live* are derived from the dates (`utils/tripTiming.js`); *Ended* is `trip_status = ended` **or** `end_date < today` (`trip_lifecycle.py`). The settlement region is `trip_settlement_states.status`: `active` (shown as *Open*) or `settled`. It becomes `settled` when a recorded settlement leaves every balance at zero (`record_settlement_payment`), and returns to `active` when a new expense is recorded (`record_expense`), which is only possible before the trip ends.

### 3.3 Expense and dispute

```mermaid
stateDiagram-v2
  [*] --> pending_review: expense recorded with other members in the split
  [*] --> accepted: payer is the only member in the split
  pending_review --> accepted: every split member has accepted
  pending_review --> disputed: an included member disputes with a reason
  accepted --> disputed: an included member disputes later
  disputed --> accepted: host reviews the dispute (keep or modify the split)
  accepted --> [*]
```

Each dispute has its own state: `pending` when raised, then `resolved_keep_split` or `resolved_modify_split` when the host reviews it (modifying replaces the shares). Only members included in the split can dispute it. A disputed expense stays in the balances with its current shares until the host decides.

### 3.4 Location sharing session (client)

```mermaid
stateDiagram-v2
  [*] --> Off
  Off --> Unsupported: start sharing, browser has no location
  Off --> Active: start sharing
  state Active {
    [*] --> Starting: watcher started, browser may ask permission
    Starting --> Live: fresh fix received
    Starting --> Weak: GPS timeout / position unavailable
    Live --> Weak: GPS timeout / position unavailable
    Weak --> Live: fresh fix received
  }
  Active --> Denied: permission refused
  Active --> Ended: server reports trip ended (409)
  Active --> Revoked: 401 / 403 / 404 (removed or signed out)
  Active --> Off: user stops sharing
  Denied --> Active: start again
  Ended --> Off
  Revoked --> Off
  Unsupported --> Off
```

Stored in `SHARING_STATUS` (`utils/locationSharingSession.js`). Ghost Mode is a preference, not a state: it never starts or stops sharing, and the next ping (or a resend of the last fix) carries the new setting. A failed upload for a network error, 429 or server error sets a `syncError` flag while the state stays *Live*; the next fix retries. Only one GPS watcher runs for the whole app.

### 3.5 Convoy marker (as seen by other members)

```mermaid
stateDiagram-v2
  [*] --> Unavailable: member has not shared
  Unavailable --> Fresh: ping received
  Fresh --> Stale: 60 s without a ping
  Stale --> Fresh: ping received
  Stale --> Unavailable: 5 min without a ping
  Fresh --> Hidden: latest ping has Ghost Mode on
  Stale --> Hidden: latest ping has Ghost Mode on
  Hidden --> Fresh: ping with Ghost Mode off
```

The server computes the status of each member (`fresh` up to 60 s, `stale` up to 5 min, then `unavailable`; `hidden` for Ghost Mode, with coordinates removed), in `routers/telemetry.py`; the map recomputes freshness from the timestamp between refreshes (`utils/convoyMapUtils.js`). Separately, a visible member more than **2.0 km** from the leader raises a separation alert, which clears only when they are back within **1.8 km** (`evaluateVehicleAlertState`, so the alert does not flicker at the boundary).

### 3.6 RSVP

```mermaid
stateDiagram-v2
  [*] --> pending: member joins
  pending --> going
  pending --> maybe
  pending --> declined
  going --> maybe
  going --> declined
  maybe --> going
  maybe --> declined
  declined --> going
  declined --> maybe
  going --> Locked: deadline passes
  maybe --> Locked: deadline passes
  declined --> Locked: deadline passes
  pending --> Locked: deadline passes
  note right of Locked: RSVP changes refused after the host's deadline
```

## 4. Additional sequence diagrams

### 4.1 Host removes a member

```mermaid
sequenceDiagram
  autonumber
  actor H as Host
  participant UI as TripRsvpPanel
  participant API as DELETE /trips/{id}/members/{user}
  participant DB as PostgreSQL
  participant RT as Supabase Realtime
  participant R as Removed member's app
  H->>UI: Remove member, confirm
  UI->>API: request (Bearer token)
  API->>DB: lock trip, caller is host? target is a member and not the host?
  API->>DB: target's expense balance in each currency
  alt balance not zero in any currency
    API-->>UI: 409 "unsettled expense balance ... Settle up before removing them."
  else all balances zero
    API->>DB: DELETE trip_members row
    API->>DB: realtime_epoch = realtime_epoch + 1
    API->>DB: realtime.send(trip-lifecycle:{id}, members_changed)
    DB-->>RT: after commit
    RT-->>UI: members_changed, refetch members
  end
  Note over R,RT: removed member's convoy topic uses the old epoch, so it receives nothing new, and RLS refuses new subscriptions
  R->>API: GET /trips/{id}
  API-->>R: 404 (no longer a member)
```

The balance check (pull request #96) keeps the ledger balanced: a member who still owes or is owed money cannot be removed until they settle up.

### 4.2 Create a trip

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant CT as CreateTrip page
  participant API as POST /trips/
  participant SV as trip service
  participant DB as PostgreSQL
  U->>CT: fill title, destination, dates
  CT->>CT: client-side validation (end ≥ start)
  CT->>API: TripCreate JSON
  API->>API: Pydantic validation
  API->>SV: create_trip(db, data, user)
  loop up to 10 attempts
    SV->>SV: generate 8-char code (secrets.choice)
    SV->>DB: code already used?
  end
  SV->>DB: INSERT trips, trip_members (role host)
  DB-->>SV: committed
  SV-->>API: Trip
  API-->>CT: 201 TripResponse (with trip_code)
  CT-->>U: open trip workspace, show invite link
```

## 5. Class diagrams: domain model

These diagrams show the persistent domain classes (the SQLAlchemy models in `backend/app/models/`) with their main attributes, enumerations and associations. Multiplicities follow the foreign keys; deleting a trip deletes everything that belongs to it. Behaviour lives in the service layer and is shown in `05_Object_Design` §3–§5; the per-sprint diagrams in `03_Sprint_Details` show the same classes as they were added.

### 5.1 Trips, membership, planning, convoy and SOS

```mermaid
classDiagram
  direction LR
  class User {
    +int id
    +str name
    +str email
    +bool is_admin
    +str auth_subject
  }
  class Trip {
    +int id
    +str title
    +str destination
    +date start_date
    +date end_date
    +str trip_code
    +str meeting_point_name
    +datetime rsvp_deadline
    +TripStatus trip_status
    +int realtime_epoch
  }
  class TripMember {
    +MemberRole role
    +RSVPStatus rsvp_status
    +datetime joined_at
  }
  class ItineraryStop {
    +date stop_date
    +int position
    +str title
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
  class ConvoyTelemetry {
    +decimal latitude
    +decimal longitude
    +float speed_kmh
    +bool is_ghost_mode
    +datetime client_sent_at
  }
  class SOSAlert {
    +SOSStatus status
    +float latitude
    +float longitude
    +str message
    +datetime resolved_at
  }
  class TravelRecord {
    +int year_key
    +str kind
    +json data
  }
  class TripStatus {
    <<enumeration>>
    active
    ended
  }
  class MemberRole {
    <<enumeration>>
    host
    member
  }
  class RSVPStatus {
    <<enumeration>>
    pending
    going
    maybe
    declined
  }
  class SOSStatus {
    <<enumeration>>
    active
    resolved
    cancelled
  }
  User "1" --> "0..*" Trip : hosts
  User "1" -- "0..*" TripMember
  Trip "1" *-- "1..*" TripMember : members
  Trip "1" *-- "0..*" ItineraryStop
  Trip "1" *-- "0..*" SavedPlace
  ItineraryStop "0..*" --> "0..1" SavedPlace : based on
  Trip "1" *-- "0..*" ConvoyTelemetry
  User "1" -- "0..*" ConvoyTelemetry : reports
  Trip "1" *-- "0..*" SOSAlert
  User "1" -- "0..*" SOSAlert : raises
  User "1" *-- "0..*" TravelRecord : Atlas, Collections, Journey, Vacay
  Trip ..> TripStatus
  TripMember ..> MemberRole
  TripMember ..> RSVPStatus
  SOSAlert ..> SOSStatus
```

### 5.2 Expenses, disputes and settlements

```mermaid
classDiagram
  direction LR
  class Trip {
    +int id
    +str trip_code
  }
  class User {
    +int id
    +str name
  }
  class Expense {
    +str title
    +decimal amount
    +str currency
    +str category
    +ExpenseStatus status
    +payer_name() str
  }
  class ExpenseSplit {
    +decimal share_amount
    +bool is_accepted
    +user_name() str
  }
  class Dispute {
    +str reason
    +DisputeStatus status
    +str host_notes
    +datetime resolved_at
  }
  class Settlement {
    +decimal amount
    +str currency
    +str notes
    +payer_name() str
    +payee_name() str
  }
  class TripSettlementState {
    +TripSettlementStatus status
    +datetime settled_at
  }
  class TripSpendingCap
  class Notification {
    +str message
    +str notification_type
    +bool is_read
  }
  class ExpenseStatus {
    <<enumeration>>
    pending_review
    accepted
    disputed
  }
  class DisputeStatus {
    <<enumeration>>
    pending
    resolved_keep_split
    resolved_modify_split
  }
  Trip "1" *-- "0..*" Expense
  User "1" --> "0..*" Expense : pays
  Expense "1" *-- "1..*" ExpenseSplit : split into
  User "1" -- "0..*" ExpenseSplit : owes
  Expense "1" *-- "0..*" Dispute
  User "1" --> "0..*" Dispute : raises
  Trip "1" *-- "0..*" Settlement
  User "1" --> "0..*" Settlement : payer / payee
  Trip "1" *-- "0..1" TripSettlementState
  Trip "1" *-- "0..*" TripSpendingCap
  User "1" *-- "0..*" Notification
  Notification "0..*" --> "0..1" Expense : about
  Expense ..> ExpenseStatus
  Dispute ..> DisputeStatus
```

Other persistent classes not drawn here, for readability: `TripBooking`, `TripTransport`, `TripChecklistItem`, `TripPoll`, `TripPollVote`, `TripPost`, `TripFile`, `TripJournalEntry`, `TripNextStop` (each belongs to one trip), and the infrastructure tables `RateLimitCounter` and `StorageDeletion`. All 26 tables are in `06_Database_Design`.
