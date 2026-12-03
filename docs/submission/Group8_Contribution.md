---
title: "Contribution Document"
subtitle: "IT314 Software Engineering · Autumn 2026-27 · Group 8"
docid: "G8-CON-001"
version: "1.0"
authors: "Group 8"
---

# ConvoySync: Smart Group Trip Coordination Platform

**Course:** IT314 Software Engineering, Autumn 2026-27 · **Group:** 8 · **Group Leader:** Kanika Pal · **Instructor:** Prof. Saurabh Tiwari

ConvoySync helps a group plan a trip together and then travel as one. Before the trip it offers a shared itinerary, bookings, lists, chat and expense splitting. On the road it adds a live convoy map, regroup alerts, Ghost Mode and one-press SOS.

**Technology:** FastAPI, SQLAlchemy and Alembic backend; React 18 and Vite progressive web app; Supabase (PostgreSQL, Auth, Realtime, Storage). Deployed on Vercel (frontend), Render (backend) and Supabase (database and auth).

## Team Members

| # | Student ID | Name | Role |
|---|---|---|---|
| 1 | 202401081 | Kanetiya Manthan Maheshbhai | Documentation Lead; System, GUI, Mutation and Non-functional Testing; Admin Reporting |
| 2 | 202401082 | Kanika Pal (Group Leader) | Backend Developer: Trips, Convoy, Collaboration |
| 3 | 202401083 | Kariya Rahul Ashokbhai | Frontend Developer: Planner, Expenses; DevOps |
| 4 | 202401087 | Kaushal Dodia | Frontend Developer: SOS, Bookings, Overview, Lists |
| 5 | 202401089 | Kavish Naresh Inani | Backend Developer: Expenses, Itinerary, Files; Travel Workspace (full stack) |
| 6 | 202401103 | Kureshi Mohammed Ruhan Arif | Backend Developer: Auth, API and Security, SOS; Supabase; Docker |
| 7 | 202401105 | Lavingiya Jay | Frontend Developer: Live Convoy, Maps, GPS, Collaboration |
| 8 | 202401113 | Thakor Bhavinkumar Madarji | Frontend Developer: Auth, App Shell, Dashboard, Offline/PWA |
| 9 | 202401122 | Mrunali Ravindrasinh Parmar | Database Designer: ERD, Schema, Migrations, Security Policies |
| 10 | 202401141 | Parth Shakyawar | No contribution |

## Division of Work

| Area | Owner(s) |
|---|---|
| Database design, schema, migrations, row-level security | Mrunali |
| Backend: trips and membership, convoy telemetry, collaboration | Kanika |
| Backend: expenses and settlements, itinerary and routing, bookings, files and journal | Kavish |
| Travel workspace (Atlas, Collections, Journey, Vacay), backend and frontend | Kavish |
| Backend: authentication, API setup and security, SOS, Supabase integration, Docker | Ruhan |
| Frontend: sign-in, app shell, dashboard, trip workspace, offline mode | Bhavin |
| Frontend: live convoy map, GPS sharing, collaboration, files and journal | Jay |
| Frontend: SOS, bookings and transport, overview, lists, convoy simulator | Kaushal |
| Frontend: trip planner, location picker, expenses UI; DevOps and deployment | Rahul |
| Documentation; system, GUI, mutation and non-functional testing | Manthan |
| Unit and API tests for each module | That module's owner |

Each member owned a vertical slice of the product: its code, its tests and its design notes. Backend owners defined the API contracts and frontend owners built the screens against them.

## Individual Contributions

### 1. Kanetiya Manthan Maheshbhai

- **Documentation:** led the requirements specification, user stories, sprint documents, design documents, API and testing guides, and compiled the final submission package and presentation.
- **System and acceptance testing:** wrote the end-to-end browser tests for complete user journeys (sign-up to settle-up, convoy, SOS, offline mode) and black-box API tests using equivalence classes and boundary values.
- **GUI testing:** layout and accessibility checks on desktop and phone, and light and dark theme screenshots.
- **Mutation and non-functional testing:** mutation analysis of critical backend modules; load, page-load, bundle-size and dependency checks.
- **Backend:** admin reporting API for usage statistics, with its tests.

### 2. Kanika Pal (Group Leader)

- **Trips and membership:** creating trips, join codes and invite links, RSVP, host transfer, removing members, ending trips, and the access rules that keep trips private to members.
- **Convoy telemetry:** receiving GPS positions and serving convoy locations, with Ghost Mode hiding a member's position.
- **Collaboration:** chat, notes, links, polls and packing/to-do checklists.
- **Testing:** unit and API tests for all of the above, including permissions and ended-trip rules.

### 3. Kariya Rahul Ashokbhai

- **Trip planner:** day-by-day itinerary on a map, saved places, smart stops, next-stop weather, and the reusable map location picker.
- **Expenses UI:** expense dashboard, add-expense form, dispute and settle-up dialogs, and the trip budget.
- **Admin dashboard:** the screen for the usage reports.
- **DevOps:** continuous integration pipeline, frontend build configuration, production deployment on Vercel and Render, backup and restore tooling, and the deployment guide.
- **Testing:** unit tests for route, itinerary, location and money utilities, and production configuration checks.

### 4. Kaushal Dodia

- **SOS:** hold-to-send SOS with a cancel window, siren and SMS fallback, and receiving and handling alerts for trip members.
- **Bookings and transport:** panels for stays, tickets and transport details.
- **Trip overview and lists:** the trip overview card with trip timing, and the packing and to-do lists.
- **Convoy simulator:** a simulated highway drive used for development and demos.
- **Testing:** unit tests for SOS sending and receiving, overview, timing and records; black-box API tests for percentage splits and payment reminders.

### 5. Kavish Naresh Inani

- **Expenses:** recording expenses with equal, custom and percentage splits; disputes reviewed by the host; balances, simplified debts, settlements, payment reminders, budgets and CSV export.
- **Itinerary and routing:** itinerary days and stops, next stop, meeting point, driving routes and smart stop suggestions using map services.
- **Bookings, files and journal:** booking and transport records, trip file sharing with file-type checks and cloud storage, and the post-trip journal.
- **Travel workspace (backend and frontend):** Atlas showing the stops, meeting points and saved places of all the user's trips on one map; Collections of saved places; Journey, a travel diary linked to trips; and Vacay, a leave planner with half days and a yearly allowance. Built end to end: database table, API, screens and browser tests.
- **Release integration:** release pull requests from development into production.
- **Testing:** unit and API tests for expenses, currencies, costs, itinerary, routing, smart stops, bookings, files, storage and the travel workspace, and browser tests for the travel workspace.

### 6. Kureshi Mohammed Ruhan Arif

- **Authentication:** verifying Supabase sign-in tokens (email and Google) and creating user accounts on the backend.
- **API setup and security:** application setup and configuration, CORS, security headers, safe error responses and per-user rate limits.
- **SOS API:** sending, acknowledging, resolving and cancelling alerts, with safe handling of conflicting actions.
- **Supabase integration:** Auth, Realtime live updates published by the server, Storage, and the place-search service.
- **Docker:** the development container setup.
- **Testing:** tests for authentication, access control on every API route, security headers, SOS, Realtime publishing and network resilience; security part of the non-functional tests.

### 7. Lavingiya Jay

- **Live convoy:** the convoy map with member markers, routes, separation and regroup alerts, and the convoy roster.
- **GPS sharing:** location sharing that keeps running across pages, and Ghost Mode controls.
- **Realtime:** live update channels on the frontend.
- **Collaboration, RSVP, files and journal:** the chat, notes, links and polls board, the RSVP and members panel, and the files and journal panels.
- **Testing:** unit tests for geolocation, map logic, the sharing session, telemetry, realtime channels, collaboration and files.

### 8. Thakor Bhavinkumar Madarji

- **Authentication screens:** sign-in, sign-up and password reset, and keeping the session in step with the backend.
- **App shell:** navigation, themes, notifications, error handling, landing page, dashboard, my trips, create and join trip, and the trip workspace.
- **Design system:** colours, typography, components and destination artwork.
- **Offline and installable app:** offline reading of saved trips, service worker, manifest, and the server wake-up notice.
- **Testing:** unit tests for offline storage and service worker behaviour, and component tests; offline part of the non-functional tests.

### 9. Mrunali Ravindrasinh Parmar

- **Database design:** the entity-relationship diagram, relational schema and data models for the core entities: users, trips and members, itinerary, bookings, expenses, convoy telemetry, SOS, collaboration and files.
- **Migrations:** the database migration chain from the first sprint to release.
- **Database security:** row-level security policies for SOS alerts and private live channels.
- **Data lifecycle:** cleanup of old data from ended trips, demo data seeding, and safety checks that stop scripts from touching the wrong database.
- **Testing:** database tests on PostgreSQL for migrations and security policies, and model and script tests.

### 10. Parth Shakyawar

No contribution to the project.

## Testing Summary

| Testing | Owner(s) |
|---|---|
| Unit tests (white box), backend and frontend | Each module's owner |
| API integration tests | Kanika, Kavish, Ruhan, Manthan, Kaushal |
| Database tests | Mrunali |
| Component tests | Bhavin |
| System and acceptance tests (black box) | Manthan; Kavish (travel workspace) |
| GUI tests | Manthan |
| Mutation testing | Manthan, with Kanika, Kavish and Ruhan |
| Non-functional tests | Manthan, with Ruhan (security) and Bhavin (offline) |
| Continuous integration | Rahul |

At release, all automated tests pass: 848 backend tests, 309 frontend unit and component tests, and 34 browser test runs on desktop and phone (one phone-only check is skipped on desktop by design). Code coverage is 92.5% for the backend and 94.0% for the frontend logic.
