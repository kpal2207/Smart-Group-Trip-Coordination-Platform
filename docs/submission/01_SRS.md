---
title: "Software Requirements Specification"
subtitle: "Functional, non-functional and domain requirements, use cases"
docid: "G8-SRS-002"
version: "2.0 (final release)"
authors: "Manthan (lead), with requirement sections from each module owner"
---

# Software Requirements Specification

## 1. Introduction

### 1.1 Purpose

This document specifies the requirements of **ConvoySync**, a web application that helps a group plan a trip together and then travel as one convoy. It replaces the Sprint 1 SRS (CS-SRS-001 v1.0). The requirements here describe the system **as delivered at the end of Sprint 5** (3 December 2026), and every requirement is traced to the code, the user stories (`02_User_Stories`) and the tests (`08`–`12`). Requirements that were planned but not built are listed separately in `13_Unimplemented_Requirements`.

### 1.2 Scope

ConvoySync covers the whole life of a group trip:

- **Before the trip:** create a trip, invite friends with a join code, collect RSVPs, plan a day-by-day itinerary on a map, record bookings and transport, keep packing and to-do lists, chat, vote in polls, and share files.
- **During the trip:** share live GPS positions on a convoy map, get separation and regroup alerts, hide your position with Ghost Mode, and send an SOS to the group (hold for 2 seconds, followed by a 5-second cancellation window).
- **Money:** record shared expenses, split them equally, by amount or by percentage, dispute a split, see who owes whom with simplified debts, and settle up.
- **After the trip:** the trip becomes read-only, a journal keeps notes and photos, and the personal travel workspace (Atlas, Collections, Journey, Vacay) keeps a record of places and time off.

Out of scope: payments processing, turn-by-turn navigation, native mobile apps, and contacting emergency services (the SOS informs the group only and tells the user to call 112).

### 1.3 Definitions

| Term | Meaning |
|---|---|
| Trip | A planned journey with a title, destination, start and end date, owned by one host |
| Host | The member who created the trip (or received host rights by transfer); can manage members and end the trip |
| Member | A user who joined the trip with its join code |
| Outsider | A signed-in user who is not a member of a given trip |
| Join code | 8-character code (A–Z, 0–9) used to join a trip |
| Convoy | The members of a trip travelling together, shown on the live map |
| Telemetry ping | One GPS position report (latitude, longitude, speed, heading) |
| Ghost Mode | A member keeps sharing presence but hides their coordinates from others |
| SOS alert | An emergency broadcast to every member of the trip |
| Ledger | All expenses and settlements of a trip, netted into balances |
| Ended trip | A trip ended by the host, or whose end date has passed; it is read-only |
| Realtime | Supabase Realtime: WebSocket channels that push live updates to browsers |
| RLS | Row Level Security: PostgreSQL policies that limit which rows a user can see |
| PWA | Progressive Web App: installable web app that works partly offline |

### 1.4 References

- IEEE 29148-2018: Systems and software engineering: Life cycle processes: Requirements engineering
- IT314 project instructions (Autumn 2026-27)
- `04_System_Design`, `05_Object_Design`, `06_Database_Design` (this submission)

## 2. Overall Description

### 2.1 Product perspective

ConvoySync is a new, self-contained system. It is made of a React single-page application (installable as a PWA), a FastAPI REST backend, and Supabase for PostgreSQL, sign-in, live channels and file storage. It uses free external services for maps (OpenStreetMap tiles), driving routes (OSRM), roadside places (Overpass API), weather (Open-Meteo) and place search (Nominatim, through the backend).

### 2.2 User classes

| User class | Description | Main goals |
|---|---|---|
| Guest | Not signed in | Learn about the app, sign up, sign in |
| Traveller (member) | Signed-in user who belongs to a trip | Plan, chat, split costs, share location, send SOS |
| Host | Member who manages a trip | Everything a member can do, plus edit the shared plan (itinerary, bookings, lists, polls, journal), manage members, RSVP deadline, meeting point, spending caps, end trip, acknowledge and resolve SOS, review disputes |
| Administrator | User with `is_admin` set | Read usage reports |
| Maintainer (developer/operator) | Team member | Deploy, migrate, back up and restore, run the convoy simulator in development |

### 2.3 Operating environment

- Browsers: current Chrome, Edge, Firefox and Safari on desktop and Android/iOS phones; screens from 360 px wide.
- GPS features need a device with location services and HTTPS (or localhost).
- Backend: Python 3.13, FastAPI, SQLAlchemy 2, Alembic. Database: PostgreSQL 15 on Supabase.
- Hosting: Vercel (frontend), Render (backend), Supabase (database, auth, realtime, storage).

### 2.4 Technology stack

| Layer | Technology | Why it was chosen |
|---|---|---|
| Frontend | React 18, Vite 5, React Router, TanStack Query | Fast builds, component model the team knew, server-state caching |
| Maps | Leaflet with react-leaflet, OpenStreetMap tiles | Free, no API key, works on phones |
| Backend | FastAPI, Pydantic 2, SQLAlchemy 2 | Automatic validation and OpenAPI docs, async-friendly |
| Migrations | Alembic (29 migrations) | Versioned schema changes, same chain for SQLite tests and PostgreSQL |
| Database | PostgreSQL (Supabase) | Relational data with constraints; RLS for Realtime |
| Auth | Supabase Auth (email and Google), ES256 JWT verified through JWKS | No password storage in our backend |
| Live updates | Supabase Realtime (broadcast, presence, database changes) | Push updates without running our own WebSocket server |
| Files | Supabase Storage (private bucket, signed links) | Keeps uploads out of the database |
| Testing | PyTest, Node test runner, Vitest, Playwright, mutmut | White-box, component, black-box and mutation testing |
| DevOps | GitHub Actions, Docker Compose (development), Vercel, Render | CI on pull requests and pushes to `develop` and `main` that change code or workflows, reproducible local setup |

### 2.5 Design and implementation constraints

- C-1: Free hosting tiers only. The Render backend sleeps when idle and takes about 40 seconds to wake.
- C-2: The backend owns all business logic and writes; browsers talk to Supabase only for sign-in, Realtime and the SOS fallback.
- C-3: Internal user IDs are integers; users are matched to Supabase accounts by email.
- C-4: The public OSRM, Overpass, Nominatim and Open-Meteo services have usage limits; the app must degrade gracefully when they fail.
- C-5: Browser location is only available over HTTPS and with the user's permission.
- C-6: One currency per trip ledger, so balances never add different currencies.

### 2.6 Assumptions and dependencies

- A-1: Members of a trip know each other; the join code is shared privately.
- A-2: Phones keep the app open (foreground) while sharing location; browsers stop GPS in the background.
- A-3: Supabase and the free map services stay available during the demo.

## 3. Functional Requirements

Priority: **H** = must have, **M** = should have, **L** = nice to have. Status: **Done** = built and tested. Owner: backend / frontend owner.

### 3.1 Accounts and authentication (M1)

| ID | Requirement | Priority | Owner | Status |
|---|---|---|---|---|
| FR-1 | A guest shall sign up with name, email and password (minimum 8 characters) through Supabase Auth. | H | Ruhan / Bhavin | Done |
| FR-2 | A user shall sign in with email and password or with Google. | H | Ruhan / Bhavin | Done |
| FR-3 | A user shall be able to reset a forgotten password through an emailed link. | M | Bhavin | Done |
| FR-4 | The backend shall accept only valid Supabase access tokens (ES256, verified with the project's JWKS) and reject any other token with 401. | H | Ruhan | Done |
| FR-5 | On the first valid request of a new account, the backend shall create the user record from the token's email and name. | H | Ruhan | Done |
| FR-6 | Signing out, or switching account, shall clear the previous user's cached data on the device. | H | Bhavin | Done |
| FR-7 | Pages that need an account shall redirect guests to sign in and return them afterwards. | H | Bhavin | Done |

### 3.2 Trips and membership (M2)

| ID | Requirement | Priority | Owner | Status |
|---|---|---|---|---|
| FR-8 | A user shall create a trip with title (1–200 characters), destination, start date, end date (not before start) and optional description; the creator becomes host. | H | Kanika / Bhavin | Done |
| FR-9 | Each trip shall get a unique, randomly generated 8-character join code. | H | Kanika | Done |
| FR-10 | A user shall join a trip by entering the code or opening an invite link; at most 5 join attempts per minute are allowed per user. | H | Kanika / Bhavin | Done |
| FR-11 | A user shall see the list of their trips, filtered into live, upcoming and past. | H | Kanika / Bhavin | Done |
| FR-12 | Only members shall see a trip; an outsider receives "not found" (404), the same as for a trip that does not exist. | H | Kanika | Done |
| FR-13 | A member shall set their RSVP to going, maybe or declined; the host may set an RSVP deadline, after which RSVPs are locked; all members see the RSVP summary. | M | Kanika / Jay | Done |
| FR-14 | The host shall transfer host rights to another member. | M | Kanika / Jay | Done |
| FR-15 | The host shall remove a member; the removed member loses access immediately. | H | Kanika / Jay | Done |
| FR-16 | The host shall end a trip after confirming. An ended trip (ended by the host, or past its end date) is read-only, except that members can still settle debts. | H | Kanika / Bhavin | Done |
| FR-17 | The host shall set the meeting point by searching for a place or by clicking on a map. | M | Kavish / Rahul | Done |
| FR-18 | Members shall receive in-app notifications for trip events (expenses, settlements, nudges, SOS updates) and can mark them read. | M | Kavish, Ruhan / Bhavin | Done |

### 3.3 Itinerary, routing and places (M3)

| ID | Requirement | Priority | Owner | Status |
|---|---|---|---|---|
| FR-19 | The host shall add, edit, delete and reorder itinerary items per day (a stop, or an activity with a time, with optional location and map coordinates); all members see the plan. | H | Kavish / Rahul | Done |
| FR-20 | The host shall keep a list of saved places and schedule a saved place onto a day; members see them. | M | Kavish / Rahul | Done |
| FR-21 | The host shall mark one stop as the next stop; members see it with a weather forecast. | M | Kavish / Rahul | Done |
| FR-22 | The system shall show the driving route, distance and duration between the itinerary stops (OSRM); when routing fails it shows straight-line distances instead. | M | Kavish / Rahul | Done |
| FR-23 | The system shall suggest fuel, food and rest stops along the route (Overpass API). | L | Kavish / Rahul | Done |
| FR-24 | The location picker shall search places by name and find the address of a clicked map point (place search proxy, 30 searches per minute per user). | M | Ruhan / Rahul | Done |
| FR-25 | Members shall export the itinerary as a calendar file (.ics). | L | Rahul | Done |

### 3.4 Bookings and transport (M4)

| ID | Requirement | Priority | Owner | Status |
|---|---|---|---|---|
| FR-26 | The host shall record bookings (lodging, parking, activity) with dates, time, confirmation number and status (planned, confirmed, cancelled). | M | Kavish / Kaushal | Done |
| FR-27 | The host shall record transport legs (flight, train, ferry, other) with departure and arrival time, time zone and place. | M | Kavish / Kaushal | Done |

### 3.5 Expenses and settlements (M5)

| ID | Requirement | Priority | Owner | Status |
|---|---|---|---|---|
| FR-28 | A member shall add an expense with title, amount (> 0, 2 decimals), currency (3-letter ISO code), category, payer and split: equal, custom amounts (must add up to the total) or percentages (must add up to 100). | H | Kavish / Rahul | Done |
| FR-29 | The first expense fixes the trip's ledger currency; an expense in another currency is rejected. | H | Kavish | Done |
| FR-30 | Each member in a split shall accept their share or dispute it with a reason; the host resolves a dispute by keeping or changing the split. | H | Kavish / Rahul | Done |
| FR-31 | The system shall compute each member's balance and a simplified "who owes whom" list with the fewest payments. | H | Kavish / Rahul | Done |
| FR-32 | A member shall record a settlement payment to another member; when all balances are zero the trip is marked settled. | H | Kavish / Rahul | Done |
| FR-33 | The host shall send a payment reminder (nudge) to members who still owe money. | L | Kavish / Rahul | Done |
| FR-34 | The host shall set a spending cap per currency; members see spending against the cap and can export all expenses as CSV. | L | Kavish / Rahul | Done |

### 3.6 Collaboration, lists, files and journal (M6, M7)

| ID | Requirement | Priority | Owner | Status |
|---|---|---|---|---|
| FR-35 | Members shall chat in a trip chat (messages up to 1000 characters) that updates live. | M | Kanika / Jay | Done |
| FR-36 | Members shall post notes and links; the author or the host can delete them. | M | Kanika / Jay | Done |
| FR-37 | The host shall create polls with 2–8 options and close them; every member votes once and can change the vote. | M | Kanika / Jay | Done |
| FR-38 | The host shall keep packing and to-do lists with assignee, due date and quantity; the assigned member or the host marks an item done. | M | Kanika / Kaushal | Done |
| FR-39 | Members shall upload files (PDF, text, JPEG, PNG, WebP; at most 5 MB each, 25 files per trip); the content must match the extension; members download through short-lived signed links; the uploader or the host can delete a file. | M | Kavish / Jay | Done |
| FR-40 | The host shall write dated journal entries with photos (up to 25 photos per trip); all members read the journal. | L | Kavish / Jay | Done |

### 3.7 Live convoy and Ghost Mode (M8)

| ID | Requirement | Priority | Owner | Status |
|---|---|---|---|---|
| FR-41 | While a trip is not ended, a member shall share their GPS position; the app sends a ping at most every few seconds (server limit: 30 per minute per user). | H | Kanika / Jay | Done |
| FR-42 | The convoy map shall show each sharing member's latest position, marked live, stale (no update for 60 s) or offline, with the meeting point and route. | H | Jay | Done |
| FR-43 | A member shall turn on Ghost Mode; others then see the member as present but without coordinates. | H | Kanika / Jay | Done |
| FR-44 | The app shall warn when a member is more than 2.0 km from the convoy leader and clear the warning when they are back within 1.8 km. | M | Jay | Done |
| FR-45 | Location sharing shall keep running while the user moves between pages, with a visible indicator and a one-tap stop. | M | Jay | Done |
| FR-46 | Location submission shall be refused after a trip ends. | H | Kanika | Done |
| FR-47 | In development builds, a convoy simulator shall replay a highway drive for demos and testing. | L | Kaushal | Done |

### 3.8 SOS emergency alerts (M9)

| ID | Requirement | Priority | Owner | Status |
|---|---|---|---|---|
| FR-48 | A member shall send an SOS by holding the SOS button for 2 seconds; a 5-second cancel window follows before the alert is sent. | H | Kaushal | Done |
| FR-49 | The SOS shall include the sender's last GPS position (if fresh) and optional message, and reach every member live and as a notification. | H | Ruhan / Kaushal | Done |
| FR-50 | Only the host shall acknowledge or resolve an SOS; the sender may cancel it; a conflicting change (for example resolving an already resolved alert) returns 409. | H | Ruhan | Done |
| FR-51 | When the network is unavailable, the app shall offer a prepared SMS with the location for the user to send. | M | Kaushal | Done |
| FR-52 | At most 5 SOS alerts per user per 10 minutes are accepted; the response tells the user to call local emergency services. | M | Ruhan | Done |

### 3.9 Personal travel workspace (M10)

| ID | Requirement | Priority | Owner | Status |
|---|---|---|---|---|
| FR-53 | Atlas shall show, on one map, the stops and meeting points of the user's trips and their saved places. | L | Kavish | Done |
| FR-54 | Collections shall keep private places with a status (idea, planned, visited). | L | Kavish | Done |
| FR-55 | Journey shall keep private travel diary entries, optionally linked to the user's trips. | L | Kavish | Done |
| FR-56 | Vacay shall plan time off (vacation, half day, holiday, flex) against a yearly leave allowance. | L | Kavish | Done |

### 3.10 Offline use, administration and data lifecycle (M11, M12)

| ID | Requirement | Priority | Owner | Status |
|---|---|---|---|---|
| FR-57 | The app shall be installable (web app manifest, service worker) and show an offline page when no page is cached. | M | Bhavin | Done |
| FR-58 | Trips opened while online shall stay readable offline; actions that change data are disabled until the connection returns. | M | Bhavin | Done |
| FR-59 | When the backend is waking up, the app shall retry and tell the user it is starting. | M | Bhavin | Done |
| FR-60 | An administrator shall view usage reports: totals, active trips, group sizes, SOS and expense statistics. | L | Manthan / Rahul | Done |
| FR-61 | Telemetry of ended trips, and their resolved or cancelled SOS alerts, shall be deleted after a configurable retention period (days) by a cleanup job. | M | Mrunali | Done |
| FR-62 | Operators shall back up and restore the database with verified scripts. | M | Rahul | Done |

## 4. Non-Functional Requirements

Each NFR has a measurable fit criterion. Results are in `12_NonFunctional_Testing`.

| ID | Category | Requirement and fit criterion | Verified by |
|---|---|---|---|
| NFR-1 | Performance | With 20 concurrent users on one backend instance, 95% of read requests (trip list, trip details, convoy locations) complete within 300 ms. | Load test (NFT-1) |
| NFR-2 | Performance | A telemetry ping is stored and answered within 500 ms for 95% of requests at 20 concurrent members. | Load test (NFT-1) |
| NFR-3 | Performance | The landing and sign-in pages render first content within 2 s on a mid-range phone on a fast 3G connection. | Page-load test (NFT-3) |
| NFR-4 | Performance | The initial JavaScript download stays under 250 kB gzipped; maps, trip workspace and expenses load on demand. | Build report (NFT-4) |
| NFR-5 | Security | Every API route except `/`, `/health` requires a valid token; invalid, expired or altered tokens get 401. | `test_auth.py`, `test_route_authorization.py`, NFT-5 |
| NFR-6 | Security | Trip data (including live location and SOS) is visible only to that trip's members, in the API and in Realtime channels (RLS). | `test_database_security.py`, NFT-5, AT-20, AT-21 |
| NFR-7 | Security | Abuse limits: join 5/min, uploads 20/10 min, telemetry 30/min, place search 30/min, SOS 5/10 min per user; excess requests get 429 with `Retry-After`. | NFT-6 |
| NFR-8 | Security | Responses carry `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and a restrictive `Permissions-Policy`; CORS allows only the configured frontend origin. | `test_http_hardening.py`, NFT-7 |
| NFR-9 | Security | Uploaded files are checked by extension, size and content signature; no secrets are stored in the repository. | `test_trip_file_storage.py`, review |
| NFR-10 | Privacy | Location is shared only after the user turns it on, only with members of that trip, and can be hidden with Ghost Mode; telemetry and SOS data of ended trips are deleted by retention. | AT-17, AT-20, `test_retention.py` |
| NFR-11 | Reliability | SOS state changes are atomic: of two simultaneous requests that change the same alert (for example two resolve requests from the same host), only one succeeds and the other gets 409. | `test_sos.py` |
| NFR-12 | Reliability | Network failures are retried with backoff; offline mode keeps cached trips readable. | `apiResilience.test.js`, AT-22 |
| NFR-13 | Availability | The app tells users when the backend is cold-starting (free tier, about 40 s) instead of failing silently. | `apiResilience.test.js`, manual |
| NFR-14 | Usability | All pages work from 360 px to 1440 px wide without horizontal scrolling; phone navigation is reachable with the thumb; light and dark themes. | `responsive.spec.js`, GUI tests |
| NFR-15 | Accessibility | Controls have accessible names, visible focus, at least 44 px touch targets; animations are disabled when the user prefers reduced motion. | `responsive.spec.js`, review |
| NFR-16 | Maintainability | Layered backend (routers → services → models); automated tests run in CI on pull requests and pushes to `develop` and `main` that change code or workflows; statement coverage at least 90% for backend and frontend utilities. | CI, coverage report |
| NFR-17 | Portability | The same migrations run on SQLite (tests) and PostgreSQL (production); the development stack starts with one Docker Compose command. | CI, `test_database_security.py` |
| NFR-18 | Compliance | Map data is attributed to OpenStreetMap contributors; public API usage limits are respected through server-side limits and caching. | Review, GUI |

## 5. Domain Requirements

Domain requirements come from the travel, mapping, finance and safety domains and apply regardless of the implementation.

| ID | Domain requirement | Where enforced |
|---|---|---|
| DR-1 | Coordinates are WGS-84 decimal degrees: latitude −90..90, longitude −180..180; heading 0..360 degrees clockwise from north; speed is non-negative. | Pydantic schemas and database CHECK constraints on `convoy_telemetry` and `trips` |
| DR-2 | Distances between positions are great-circle (haversine) distances with Earth radius 6371 km. | `utils/geolocation.js` |
| DR-3 | A GPS fix older than 60 seconds is stale and must not be shown as a live position or sent with an SOS. | `locationSharingSession.js`, `sosSender.js` |
| DR-4 | Money uses fixed-point decimals with 2 places, never floating point; a split's shares must add up exactly to the amount; the remaining paise are spread deterministically. | `services/expense/expenses.py` |
| DR-5 | Currencies are ISO 4217 three-letter codes; amounts in different currencies are never added. | `ExpenseCreate`, single-ledger-currency rule |
| DR-6 | Transport times are stored with their IANA time zone so a flight that crosses zones shows the correct local times. | `trip_transports` (`departure_zone`, `arrival_zone`) |
| DR-7 | An app SOS does not replace emergency services; the user is told to call 112 (India) or local emergency numbers. | SOS panel, SOS rate-limit message |
| DR-8 | Personal location data is processed only with consent, for the trip's purpose, and kept no longer than needed (Digital Personal Data Protection Act, 2023, principles). | Opt-in sharing, Ghost Mode, retention job |
| DR-9 | OpenStreetMap data (tiles, Nominatim, Overpass) must be attributed and used within the providers' fair-use policies. | Map attribution, rate limits |
| DR-10 | A trip day is a calendar date in the trip's local time; a trip has ended once its end date has passed. | `trip_lifecycle.py` |

## 6. Business Rules

| ID | Rule |
|---|---|
| BR-1 | Each trip has exactly one host at a time. |
| BR-2 | A user can be a member of a trip at most once. |
| BR-3 | Only the host can remove members, transfer host rights, end the trip, set the RSVP deadline and meeting point, edit the itinerary, saved places, bookings, transport, lists, polls and journal, set spending caps, review disputes, send nudges, and acknowledge or resolve SOS alerts. The host curates the shared plan; members contribute through chat, notes, links, votes, files, expenses, RSVP, location and SOS. |
| BR-4 | After a trip has ended, no new expenses, telemetry, SOS or edits are accepted; settlements are still allowed so debts can be cleared. |
| BR-5 | The host cannot remove themselves; they must transfer host rights first. |
| BR-6 | Notes and links can be deleted only by their author or the host; chat messages are permanent. |
| BR-7 | A disputed expense stays in the balances with its current split until the host keeps or changes the split; balances are then recomputed. |

## 7. Use Cases

### 7.1 Use case diagram

The system has 17 use cases. For readability the diagram is split into two parts. The Host is a specialised Member and inherits every member use case.

**Part A: accounts, planning and money**

```mermaid
flowchart LR
  Guest(["Guest"])
  Member(["Member"])
  Host(["Host"])
  SupA[("Supabase Auth")]
  Ext[("Map services: OSRM, Overpass, Nominatim, Open-Meteo")]
  subgraph A["ConvoySync: planning and money"]
    direction TB
    UC1(["UC-1 Sign up / sign in"])
    UC2(["UC-2 Create trip"])
    UC3(["UC-3 Join trip"])
    UC4(["UC-4 Manage RSVP and members"])
    UC5(["UC-5 Plan itinerary on map"])
    UC6(["UC-6 Record bookings and transport"])
    UC7(["UC-7 Add and split expense"])
    UC8(["UC-8 Dispute and settle up"])
  end
  Guest --- UC1
  Member --- UC2 & UC3 & UC4 & UC5 & UC6 & UC7 & UC8
  Host -- "deadline, remove, review dispute" --- UC4
  Host -. "is a" .-> Member
  UC1 --- SupA
  UC5 --- Ext
```

**Part B: collaboration, travelling, safety and administration**

```mermaid
flowchart LR
  Member(["Member"])
  Host(["Host"])
  Admin(["Administrator"])
  RT[("Supabase Realtime and Storage")]
  subgraph B["ConvoySync: on the road and after"]
    direction TB
    UC9(["UC-9 Chat, notes, polls, lists"])
    UC10(["UC-10 Share files and journal"])
    UC11(["UC-11 Share live location / Ghost Mode"])
    UC12(["UC-12 Send SOS"])
    UC13(["UC-13 Acknowledge and resolve SOS"])
    UC14(["UC-14 End trip"])
    UC15(["UC-15 Use travel workspace"])
    UC17(["UC-17 Use app offline"])
    UC16(["UC-16 View admin reports"])
  end
  Member --- UC9 & UC10 & UC11 & UC12 & UC15 & UC17
  Host --- UC13 & UC14
  Host -. "is a" .-> Member
  Admin --- UC16
  UC9 & UC10 & UC11 & UC12 --- RT
```

### 7.2 Use case descriptions

#### UC-1 Sign up / sign in
- **Actors:** Guest; Supabase Auth.
- **Precondition:** The user is not signed in.
- **Main flow:** 1. The guest opens Sign up and enters name, email, password. 2. Supabase creates the account and returns a session. 3. The app stores the access token and calls `GET /auth/me`. 4. The backend verifies the token and creates the user record if it is new. 5. The dashboard opens.
- **Alternate flows:** 1a. The guest chooses Google sign-in. 2a. The email is already registered: an error is shown. 4a. The token is invalid or expired: 401, the app signs the user out.
- **Postcondition:** The user is signed in and has a backend user record.
- **Requirements:** FR-1, FR-2, FR-4, FR-5.

#### UC-2 Create trip
- **Actor:** Member. **Precondition:** Signed in.
- **Main flow:** 1. The user opens New trip and enters title, destination, dates and description. 2. The backend validates the data, creates the trip, makes the user host and generates a join code. 3. The trip workspace opens and shows the invite code and link.
- **Alternate flow:** 2a. End date before start date or empty title: a validation message is shown, nothing is saved.
- **Requirements:** FR-8, FR-9.

#### UC-3 Join trip
- **Actor:** Member. **Precondition:** Signed in; has a code or invite link.
- **Main flow:** 1. The user enters the code or opens the link. 2. The backend checks the rate limit and the code, and adds the user as member with RSVP "pending". 3. The trip opens.
- **Alternate flows:** 2a. Unknown code: "Trip not found". 2b. Already a member: the trip opens. 2c. More than 5 attempts in a minute: 429 with wait time.
- **Requirements:** FR-10, FR-12.

#### UC-4 Manage RSVP and members
- **Actors:** Member, Host.
- **Main flow:** 1. A member sets RSVP to going, maybe or declined. 2. Everyone sees the summary. 3. The host sets a deadline, transfers host rights or removes a member after confirming.
- **Alternate flows:** 1a. After the deadline the RSVP cannot be changed. 3a. The host tries to remove themselves: refused.
- **Requirements:** FR-13, FR-14, FR-15.

#### UC-5 Plan itinerary on map
- **Actors:** Host (edits), Member (views); external map services.
- **Main flow:** 1. The host opens Plan, picks a day and adds a stop by searching or clicking the map (members see the plan read-only). 2. The stop appears on the map and in the day list. 3. The app requests the driving route and shows distance and time. 4. The host reorders stops by dragging.
- **Alternate flows:** 1a. Place search unavailable: the member clicks on the map instead. 3a. Routing unavailable: straight-line distances are shown.
- **Requirements:** FR-19 to FR-25.

#### UC-6 Record bookings and transport
- **Actors:** Host (adds, edits, deletes), Member (views).
- **Main flow:** 1. The host opens Bookings and adds a stay, parking or activity, or a transport leg (flight, train, ferry), with dates, times and a confirmation number. 2. Every member sees it in the bookings list and on the trip overview.
- **Alternate flows:** 1a. A member who is not the host sees the list read-only. 1b. The trip has ended: 409, the list stays readable.
- **Requirements:** FR-26, FR-27.

#### UC-7 Add and split expense
- **Actor:** Member. **Precondition:** Trip not ended.
- **Main flow:** 1. The member enters title, amount, currency, payer and split type. 2. The backend validates that shares add up, saves the expense and splits, and notifies the members. 3. Balances update for everyone.
- **Alternate flows:** 2a. Shares do not add up: 422 with the reason. 2b. Different currency from the trip ledger: refused. 2c. Trip ended: 409.
- **Requirements:** FR-28, FR-29, FR-31.

#### UC-8 Dispute and settle up
- **Actors:** Member, Host.
- **Main flow:** 1. A member disputes their share with a reason. 2. The host keeps or changes the split. 3. A member who owes money records a payment from "Settle up". 4. When every balance is zero the trip is marked settled.
- **Requirements:** FR-30, FR-32, FR-33.

#### UC-9 Chat, notes, polls and lists
- **Actors:** Member, Host.
- **Main flow:** 1. A member sends a chat message or posts a note or link; others see it live. 2. The host creates a poll and every member votes once (and can change the vote) until the host closes it. 3. The host keeps the packing and to-do lists; the assigned member or the host ticks an item off.
- **Alternate flows:** 2a. The poll is closed: votes are refused. 3a. Someone else tries to tick an item: 403. Any change after the trip ends: 409.
- **Requirements:** FR-35 to FR-38.

#### UC-10 Share files and keep the journal
- **Actors:** Member (uploads files), Host (writes the journal).
- **Main flow:** 1. A member uploads a ticket, PDF or photo; every member can download it. 2. After the trip ends, the host writes dated journal entries with photos; every member reads them.
- **Alternate flows:** 1a. The file's content does not match its type, or it is too large: refused. 1b. Only the uploader or the host can delete a file. 2a. The host tries to write the journal before the trip ends: 409.
- **Requirements:** FR-39, FR-40.

#### UC-11 Share live location
- **Actor:** Member; Supabase Realtime.
- **Precondition:** Trip not ended; the browser has location permission.
- **Main flow:** 1. The member turns on "Share my location". 2. The app watches GPS, filters inaccurate fixes and sends pings to the backend and to the trip's Realtime channel. 3. Other members see the marker move. 4. If a member falls more than 2 km behind the leader, a regroup alert appears.
- **Alternate flows:** 1a. Permission denied: the app explains how to enable it. 2a. Ghost Mode on: coordinates are hidden from others. 2b. No fix for 60 s: the marker becomes stale.
- **Requirements:** FR-41 to FR-46.

#### UC-12 Send SOS
- **Actor:** Member (sender); Supabase Realtime.
- **Precondition:** Trip not ended.
- **Main flow:** 1. The sender holds SOS for 2 seconds. 2. A 5-second cancel countdown runs. 3. The app posts the alert with the latest fresh position. 4. The backend stores it, notifies all members and publishes it on the private SOS channel. 5. Members see a full-screen alert.
- **Alternate flows:** 2a. Sender cancels within 5 s: nothing is sent. 3a. Offline: the app offers a prepared SMS. 4a. More than 5 SOS in 10 minutes: 429 with a "call emergency services" message.
- **Requirements:** FR-48, FR-49, FR-51, FR-52.

#### UC-13 Handle SOS
- **Actor:** Host. **Main flow:** 1. The host sees the alert and acknowledges it; the sender is notified. 2. When the situation is over, the host resolves it. **Alternate flow:** 1a. The alert was already resolved or cancelled: 409, the screen refreshes.
- **Requirements:** FR-50.

#### UC-14 End trip
- **Actor:** Host. **Main flow:** 1. The host chooses End trip and confirms. 2. The trip becomes read-only for everyone; live sharing stops. **Alternate flow:** the end date passes: the trip ends automatically.
- **Requirements:** FR-16, FR-46.

#### UC-15 Use the travel workspace
- **Actor:** Signed-in user (personal, not shared with a trip).
- **Main flow:** 1. The user opens Atlas and sees the stops, meeting points and saved places of all their trips on one map. 2. They keep private places in Collections, write Journey entries linked to their trips, and plan time off in Vacay against a yearly allowance.
- **Alternate flow:** the connection drops while a form is open: the unsaved input is kept and saved explicitly after reconnecting.
- **Requirements:** FR-53 to FR-56.

#### UC-16 View admin reports
- **Actor:** Administrator.
- **Main flow:** 1. The administrator opens the admin dashboard. 2. They see totals, active trips, group sizes, and SOS and expense statistics.
- **Alternate flow:** a user who is not an administrator is refused (403).
- **Requirements:** FR-60.

#### UC-17 Use the app offline
- **Actor:** Member.
- **Main flow:** 1. While online, the member opens a trip; the app saves it on the device. 2. Without a connection, the member opens the app and reads the saved trips; buttons that change data are disabled.
- **Alternate flow:** a page that was never opened online shows the offline page.
- **Requirements:** FR-57, FR-58.

## 8. Traceability Matrix

| Module | Requirements | User stories | Backend tests | Frontend unit and acceptance tests (AT: `09_System_Testing`) |
|---|---|---|---|---|
| M1 Accounts | FR-1–7, NFR-5 | US-1–US-4 | `test_auth`, `test_route_authorization` | `authIdentityTransition`, AT-1–AT-3 |
| M2 Trips | FR-8–18 | US-5–US-12 | `test_trip`, `test_rsvp`, `test_trip_membership_controls`, `test_trip_join_rate_limit` | AT-4–AT-7, AT-20, AT-21 |
| M3 Itinerary | FR-19–25 | US-13–US-18 | `test_itinerary`, `test_routing`, `test_smart_stops`, `test_geocoding` | `tripRouteUtils`, `locationPicker`, `itineraryCalendar`, AT-8, AT-13 |
| M4 Bookings | FR-26–27 | US-19–US-20 | `test_bookings_and_transport` | `tripRecords`, AT-9 |
| M5 Expenses | FR-28–34 | US-21–US-27 | `test_expense`, `test_expense_currency`, `test_costs`, `test_percentage_and_nudge` | `money`, AT-10–AT-12 |
| M6/M7 Collaboration, files | FR-35–40 | US-28–US-33 | `test_lists_and_collaboration`, `test_trip_files_and_journal`, `test_trip_file_storage` | `collaboration`, `tripFiles`, AT-14, AT-15 |
| M8 Convoy | FR-41–47, NFR-10 | US-34–US-39 | `test_telemetry`, `test_ghost_mode_acceptance`, `test_convoy_telemetry_model` | `geolocation`, `convoyMapUtils`, `locationSharingSession`, `gpsTelemetry`, `convoySimulator`, AT-16–AT-18 |
| M9 SOS | FR-48–52, NFR-11 | US-40–US-44 | `test_sos`, `test_realtime_publishing`, `test_database_security` | `sosSender`, `sosReceiver`, AT-19 |
| M10 Travel workspace | FR-53–56 | US-45–US-48 | `test_travel_workspace` | AT-24–AT-26 |
| M11/M12 Offline, admin, data | FR-57–62 | US-49–US-54 | `test_admin_reporting`, `test_retention`, `test_backup_restore` | `pwa-offline`, `offlineTripCache`, `offlineTripQueries`, AT-22 |
