---
title: "User Stories and Product Backlog"
subtitle: "54 user stories with acceptance criteria, grouped by sprint"
docid: "G8-US-002"
version: "2.0 (final release)"
authors: "Manthan (lead), with stories from each module owner"
---

# User Stories and Product Backlog

## 1. How stories are written

Every story follows the form **As a** *role*, **I want** *goal*, **so that** *benefit*. Acceptance criteria use **Given / When / Then**, and every criterion is checked by at least one automated test, except US-3 (the password reset email is sent by Supabase and is shown in the live demo) (see the traceability matrix in `01_SRS` §8 and the test documents `08`–`12`). Estimates are story points from 1 to 8, mostly on the Fibonacci scale (1, 2, 3, 5, 8); US-25 is 6 and US-54 is 4. "Owners" names the backend owner first and the frontend owner second; a single name means one person built both sides.

All 54 stories are **Done**: built, tested and merged into `develop`. Planned stories that were not built are listed in `13_Unimplemented_Requirements` and are not part of this backlog.

## 2. Backlog summary

| Sprint | Dates | Theme | Stories | Points |
|---|---|---|---|---|
| Sprint 1 | 16 Sep – 14 Oct 2026 | Accounts, trips and expense splitting | 10 | 39 |
| Sprint 2 | 15 Oct – 21 Nov 2026 | Supabase sign-in, GPS telemetry, Ghost Mode, PWA | 6 | 29 |
| Sprint 3 | 22 Nov – 30 Nov 2026 | Live convoy map, SOS, RSVP, trip lifecycle, routing | 12 | 47 |
| Sprint 4 | 1 Dec – 2 Dec 2026 | Release readiness: smart stops, offline, admin, security, data retention | 8 | 31 |
| Sprint 5 | 2 Dec – 3 Dec 2026 | Trip workspace and travel workspace | 18 | 64 |
| **Total** | | | **54** | **210** |

```mermaid
xychart-beta
  title "Story points completed per sprint"
  x-axis ["Sprint 1", "Sprint 2", "Sprint 3", "Sprint 4", "Sprint 5"]
  y-axis "Story points" 0 --> 70
  bar [39, 29, 47, 31, 64]
```

## 3. Sprint 1: Accounts, trips and expense splitting

| ID | User story | Acceptance criteria | Owners | Pts |
|---|---|---|---|---|
| US-1 | As a **guest**, I want to create an account with my name, email and password, so that I can plan trips. | Given valid details, when I sign up, then I land on my dashboard; given a password under 8 characters, then I see an error and no account is made. | Ruhan / Bhavin | 3 |
| US-3 | As a **user** who forgot my password, I want a reset link by email, so that I can get back into my account. | When I request a reset, then a reset email is sent; when I open the link and set a new password, then I can sign in with it. | Bhavin | 2 |
| US-5 | As a **traveller**, I want to create a trip with a title, destination and dates, so that my group has one place to plan. | Given an end date before the start date, then the trip is refused with a message; given valid data, then I become host and get an 8-character join code. | Kanika / Bhavin | 5 |
| US-6 | As a **friend**, I want to join a trip with a code or invite link, so that I don't need the host to add me. | Given a valid code, then I become a member; given a wrong code, then I see "Trip not found"; given more than 5 tries in a minute, then I must wait. | Kanika / Bhavin | 3 |
| US-7 | As a **traveller**, I want to see all my trips, so that I can open the one I need. | When I open My Trips, then I see each trip I belong to, filtered into live, upcoming and past. | Kanika / Bhavin | 2 |
| US-8 | As a **member**, I want my trip to be private to the group, so that strangers cannot see our plans. | Given I am not a member, when I open the trip's URL or API, then I get "not found" (404), the same as a trip that does not exist. | Kanika / Bhavin | 3 |
| US-21 | As a **member**, I want to record what I paid and split it equally, so that everyone pays their share. | Given an amount and members, when I save, then each share is equal and the shares add up exactly to the amount (paise spread deterministically). | Kavish / Rahul | 5 |
| US-23 | As a **member**, I want to see balances and who owes whom, so that we settle with the fewest payments. | Given expenses, then each member's paid, share and net balance is shown, and the "who owes whom" list uses the fewest transfers. | Kavish / Rahul | 5 |
| US-24 | As a **member**, I want to dispute my share with a reason, and as **host** I want to review it, so that mistakes are corrected fairly. | When I dispute, then the expense is marked disputed and the host is notified; when the host keeps or modifies the split, then the dispute closes and balances update. | Kavish / Rahul | 5 |
| US-25 | As a **member** who owes money, I want to record a payment, so that my balance goes to zero. | When I record a settlement, then both balances change by that amount; when all balances are zero, then the trip shows "settled". | Kavish / Rahul | 6 |

## 4. Sprint 2: Supabase sign-in, GPS telemetry, Ghost Mode, PWA

| ID | User story | Acceptance criteria | Owners | Pts |
|---|---|---|---|---|
| US-2 | As a **user**, I want to sign in with email or Google, so that sign-in is quick. | Given a valid Supabase session, then the backend accepts the token and creates my user record on first use; given an expired or altered token, then the request gets 401. | Ruhan / Bhavin | 8 |
| US-4 | As a **user** sharing a phone, I want signing out to clear my data, so that the next person does not see my trips. | When I sign out or another account signs in, then cached trips, queries and offline data of the previous user are removed. | Bhavin | 3 |
| US-34 | As a **member**, I want to share my GPS position with my group, so that they know where I am on the road. | Given the trip has not ended and I allowed location, when I turn on sharing, then pings with latitude, longitude, speed and heading are stored; given an ended trip, then pings are refused. | Kanika / Jay | 8 |
| US-36 | As a **member**, I want Ghost Mode, so that I can stay in the convoy list without revealing my exact position. | Given Ghost Mode is on, then other members see me listed without coordinates; when I turn it off, then my marker appears again. | Kanika / Jay | 3 |
| US-39 | As a **developer**, I want a convoy simulator, so that we can demo and test the live map without driving. | In a development build, when I start the simulation, then simulated members move along a highway route at realistic speeds; it is absent from production builds. | Kaushal | 5 |
| US-49 | As a **user**, I want to install the app on my phone, so that it opens like a native app. | Given a supported browser, then the app offers installation (manifest, icons, service worker); when offline with nothing cached, then a friendly offline page appears. | Bhavin | 2 |

## 5. Sprint 3: Live convoy map, SOS, RSVP, trip lifecycle, routing

| ID | User story | Acceptance criteria | Owners | Pts |
|---|---|---|---|---|
| US-9 | As a **member**, I want to RSVP going, maybe or declined, and as **host** set a deadline, so that we know who is coming. | When I change my RSVP, then the summary updates for everyone; after the deadline, then RSVP changes are refused. | Kanika / Jay | 3 |
| US-10 | As a **host**, I want to transfer host rights and remove members, so that the group stays managed. | When I transfer, then the other member gets host controls and I lose them; when I remove a member, then they lose access immediately; a member with an open balance cannot be removed until they settle up (pull request #96); I cannot remove myself. | Kanika / Jay | 5 |
| US-11 | As a **host**, I want to end the trip, so that the group's records become final. | When I confirm End trip, then every member sees it ended and read-only; expenses can still be settled; trips also end after their end date. | Kanika / Bhavin | 3 |
| US-15 | As a **member**, I want to see the driving route between stops, so that we know distances and times. | Given two or more stops with coordinates, then the route, distance and duration are shown; when routing fails, then straight-line distances are shown instead. | Kavish / Rahul | 5 |
| US-22 | As a **member**, I want to split by exact amounts or percentages, so that unequal costs are fair. | Given custom amounts, then they must add up to the total; given percentages, then they must add up to 100; otherwise the expense is refused with a reason. | Kavish / Rahul | 3 |
| US-26 | As a **host**, I want to nudge members who still owe money, so that the trip gets settled. | When I send a nudge, then each member with a debt gets a notification with the amount. | Kavish / Rahul | 2 |
| US-35 | As a **member**, I want a live map of the convoy, so that I can see where everyone is. | Given members share location, then their markers move live; a member with no update for 60 s is shown as stale; the map can fit the whole convoy. | Jay | 8 |
| US-37 | As a **member**, I want a warning when someone falls behind, so that we can regroup. | Given a member is more than 2.0 km from the leader, then a separation alert appears; when they are back within 1.8 km, then it clears. | Jay | 3 |
| US-40 | As a **member in trouble**, I want to send an SOS with one long press, so that my group knows immediately. | When I hold SOS for 2 s, then a 5-second cancel countdown starts; if I don't cancel, then the alert is sent with my latest fresh position. | Kaushal | 5 |
| US-41 | As a **member**, I want to receive SOS alerts live, so that I can help quickly. | When a member sends SOS, then every other member sees a full-screen alert and gets a notification; outsiders never receive it. | Ruhan / Kaushal | 5 |
| US-42 | As a **host**, I want to acknowledge and resolve SOS alerts, so that the sender knows help is coming. | When I acknowledge, then the sender is notified; when I resolve, then the alert closes for everyone; a second conflicting action returns 409; non-hosts cannot do this. | Ruhan / Kaushal | 3 |
| US-43 | As a **member without data connection**, I want a ready-made SMS with my location, so that I can still ask for help. | Given the network is down, when I send SOS, then the app opens an SMS draft containing my coordinates and a map link. | Kaushal | 2 |

## 6. Sprint 4: Release readiness

| ID | User story | Acceptance criteria | Owners | Pts |
|---|---|---|---|---|
| US-12 | As a **member**, I want notifications for trip events, so that I don't miss expenses, payments or SOS updates. | When an event concerns me, then a notification appears in the bell menu; I can mark one or all as read. | Kavish, Ruhan / Bhavin | 3 |
| US-16 | As a **driver**, I want fuel, food and rest stop suggestions along the route, so that we plan breaks. | Given a route, then nearby places are suggested by type; when the places service fails, then a clear message is shown. | Kavish / Rahul | 5 |
| US-44 | As the **team**, we want SOS and other actions to be rate limited, so that the system cannot be flooded. | Given more than 5 SOS in 10 minutes, then the next is refused with 429 and a "call emergency services" message; similar limits apply to joins, uploads, telemetry and place search. | Ruhan | 3 |
| US-50 | As a **traveller with poor signal**, I want my trips readable offline, so that I can see plans on the road. | Given I opened a trip online, when I go offline, then the trip still opens read-only and changes are disabled; when I reconnect, then live data returns. | Bhavin | 5 |
| US-51 | As a **user**, I want to know when the server is waking up, so that I wait instead of thinking the app is broken. | Given the backend is cold-starting, then requests are retried and a "server is starting" notice is shown until it responds. | Bhavin | 3 |
| US-52 | As an **administrator**, I want usage reports, so that I can see how the app is used. | Given I am an admin, then I see totals, active trips, group sizes, SOS and expense statistics; non-admins get 403. | Manthan / Rahul | 5 |
| US-53 | As the **team**, we want old location and SOS data deleted, so that we keep personal data only as long as needed. | Given a trip ended more than the retention period ago, when cleanup runs, then its telemetry and closed SOS alerts are deleted; dry-run only counts them. | Mrunali | 3 |
| US-54 | As an **operator**, I want verified backup and restore, so that data can be recovered. | When the backup script runs, then a dump is created; when restored into a fresh database, then a verification script confirms the data. | Rahul | 4 |

## 7. Sprint 5: Trip workspace and travel workspace

| ID | User story | Acceptance criteria | Owners | Pts |
|---|---|---|---|---|
| US-13 | As a **host**, I want to build a day-by-day itinerary, so that everyone knows the plan. | I can add, edit, delete and drag to reorder stops and timed activities per day; an activity needs a time; members see the plan read-only and anyone can export it as an .ics calendar file. | Kavish / Rahul | 5 |
| US-14 | As a **host**, I want to save places for later, so that ideas are not lost. | I can save a place with category and location, schedule it onto a day, or delete it; members see the list. | Kavish / Rahul | 3 |
| US-17 | As a **member**, I want to see the next stop with its weather, so that we prepare for it. | When the host marks a next stop, then members see it on the overview with the forecast; if weather is unavailable, the stop still shows. | Kavish / Rahul | 3 |
| US-18 | As a **host**, I want to pick the meeting point on a map, so that nobody goes to the wrong place. | I can search a place or click the map; when place search is down, then clicking the map still works; the meeting point appears on the convoy map. | Ruhan, Kavish / Rahul | 5 |
| US-19 | As a **host**, I want to record bookings, so that stays and tickets are in one place for the group. | I can add lodging, parking and activity bookings with dates, time, confirmation number and status; members see them; non-hosts get 403 on changes. | Kavish / Kaushal | 3 |
| US-20 | As a **host**, I want to record flights and trains with time zones, so that times are shown correctly. | I can add transport with departure and arrival time, zone and place; an arrival not after the departure is refused. | Kavish / Kaushal | 3 |
| US-27 | As a **host**, I want a spending cap and CSV export, so that we control and keep records of costs. | All expenses use the trip's currency; I can set a cap per currency and members see spending against it; anyone can download a CSV of expenses. | Kavish / Rahul | 5 |
| US-28 | As a **member**, I want a group chat in the trip, so that conversation stays with the plan. | Messages (1–1000 characters) appear live for all members, newest last. | Kanika / Jay | 3 |
| US-29 | As a **member**, I want to post notes and links, so that useful information is easy to find. | Notes and links appear in their own columns; only the author or host can delete them. | Kanika / Jay | 2 |
| US-30 | As a **host**, I want to run polls, so that the group can decide quickly. | I can create a poll with 2–8 options and close it; every member votes once and can change the vote; results are visible to all. | Kanika / Jay | 3 |
| US-31 | As a **host**, I want packing and to-do lists with assignees, so that nothing is forgotten. | I can add items with assignee, due date and quantity; the assigned member or I can tick an item done; others cannot. | Kanika / Kaushal | 3 |
| US-32 | As a **member**, I want to share files like tickets, so that everyone has a copy. | I can upload PDF, text or image files up to 5 MB (25 per trip); a file whose content does not match its type is refused; members download through a signed link. | Kavish / Jay | 5 |
| US-33 | As a **host**, I want to keep a trip journal with photos, so that the group remembers the trip. | I can write dated entries with a title, notes and photos (up to 25 per trip), and edit or delete them; members read the journal. | Kavish / Jay | 3 |
| US-38 | As a **member**, I want location sharing to continue while I use other pages, so that I can plan and share at the same time. | When I leave the convoy page, then sharing continues and a navbar indicator shows it with a one-tap stop; Ghost Mode stays as I set it. | Jay | 5 |
| US-45 | As a **traveller**, I want an Atlas of all my trips' places, so that I see where I have been and will go. | The map shows stops, meeting points and saved places of my trips; I can search the list. | Kavish | 3 |
| US-46 | As a **traveller**, I want private collections of places, so that I can plan future trips. | I can save places as idea, planned or visited; nobody else can see them. | Kavish | 2 |
| US-47 | As a **traveller**, I want a private journey diary linked to trips, so that I keep my own story. | I can write journey entries and link them to my trips; linking a trip I am not a member of is refused. | Kavish | 3 |
| US-48 | As a **working traveller**, I want to plan my leave, so that I stay within my yearly allowance. | I can add vacation, half day, holiday and flex days; a half day must be one date; used days are compared with my yearly allowance. | Kavish | 5 |

## 8. Supporting work items (not user-facing)

These items were planned in the sprints alongside the stories. They are tracked as tasks rather than stories.

| Sprint | Task | Owner |
|---|---|---|
| 1 | ERD and relational schema; first Alembic migrations (users, trips, members, expenses) | Mrunali |
| 1 | SRS v1.0, Sprint 1 user stories and concept poster | Manthan |
| 2 | Supabase project (Auth, Realtime), Docker Compose development setup | Ruhan |
| 2 | CI pipeline (backend tests, frontend tests, build) | Rahul |
| 2 | Telemetry table, constraints and indexes; database check workflow | Mrunali |
| 2 | API reference (`sprint2-api.md`) and testing guide | Manthan |
| 3 | RLS policies for SOS alerts and private Realtime channels | Mrunali |
| 3 | Route authorization tests on every endpoint | Ruhan |
| 4 | Security headers, request size limits, persistent rate limits | Ruhan |
| 4 | Production deployment on Vercel and Render, backup and restore | Rahul |
| 4 | End-to-end browser test suite and isolated test backend | Manthan |
| 5 | Storage bucket and signed file links (Ruhan); trip workspace tables (Mrunali); travel workspace table and its two migrations (Kavish) | Ruhan, Mrunali, Kavish |
| 5 | System, GUI, mutation and non-functional test reports; final documents and slides | Manthan |
