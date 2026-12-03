# ConvoySync — Smart Group Trip Coordination

ConvoySync helps a group plan a trip together and then travel as one: a shared itinerary, bookings, lists, chat and costs before the trip, and a live convoy map, regroup alerts and one-press SOS on the road.

IT314 Software Engineering group project. FastAPI + PostgreSQL backend, React + Vite PWA frontend, Supabase for Auth, Realtime and Storage.

The full project documentation (requirements, design, testing reports and slides, each as PDF and Markdown) is in [docs/submission/](docs/submission/); start with [00_README](docs/submission/00_README.md).

| Document | What it covers |
|---|---|
| [01 Software Requirements Specification](docs/submission/01_SRS.pdf) | Scope, functional and non-functional requirements, use cases |
| [04 System Design](docs/submission/04_System_Design.pdf) | Architecture, deployment, real-time design, security architecture |
| [06 Database Design](docs/submission/06_Database_Design.pdf) | ER diagrams, schema, integrity rules, row-level security |
| [08 Unit Testing](docs/submission/08_Unit_Testing.pdf) to [12 Non-Functional Testing](docs/submission/12_NonFunctional_Testing.pdf) | Test suites, coverage, mutation, GUI and non-functional results |
| [14 UI/UX Design](docs/submission/14_UI_UX_Design.pdf) | Design goals, wireframes, design system, delivered screens |

## Features

**Planning together**
- Trips with join codes, invite links and QR codes; RSVP with optional deadlines
- Day-by-day itinerary with stops, timed activities, saved places, drive estimates and a planning map
- Bookings (stays, parking, activities), transport legs, packing and task lists
- Polls, notes and links, group chat, trip files (PDF, text, images) and a post-trip journal

**Money**
- Expenses with equal, custom or percentage splits in the trip’s currency
- Accept or dispute a split; host review of disputes
- “Who owes whom” with the fewest payments, settlements, payment nudges, spending caps

**On the road**
- Live convoy map: each member’s position, freshness, lead vehicle and separation warnings (> 2 km)
- Ghost mode (share that you are moving without revealing where)
- One-press SOS (hold 2 s, 5 s to cancel) with host acknowledge/resolve and an offline SMS draft
- Meeting point, next stop, smart stops (fuel, food, rest) and live weather

**Travel workspace**
- Atlas: the stops, meeting points and saved places of all your trips on one map
- Collections of saved places, Journey (a travel diary linked to trips) and Vacay (a leave planner with half days and a yearly allowance)

**Platform**
- Installable PWA; trips you opened stay readable offline
- Light and dark themes, responsive from phones to desktops, keyboard and screen-reader friendly
- Admin reports for administrators

## Quick start (local development)

Prerequisites: Python 3.12+, Node 22+, and either SQLite (zero setup) or a **development** PostgreSQL/Supabase project.

> Never point a local `.env` at the production database. Docker Compose and `alembic` write to whatever database the env file names.

```bash
# Backend
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt pytest
cp .env.example .env            # fill in a development database and SECRET_KEY (≥ 32 chars)
alembic upgrade head            # against your development database only
uvicorn app.main:app --reload   # http://localhost:8000 (API docs at /docs outside production)

# Frontend
cd ../frontend
npm ci
cp .env.example .env            # VITE_API_URL, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
npm run dev                     # http://localhost:5173
```

Environment variables are listed, with placeholder values, in `backend/.env.example` and `frontend/.env.example`; deployment is described in [04 System Design](docs/submission/04_System_Design.pdf).

## Tests

```bash
cd backend && python -m pytest tests/ -q                       # API, auth, authorization, storage, realtime publishing
CONVOYSYNC_TEST_POSTGRES_ADMIN_URL=... python -m pytest tests/ # + real-PostgreSQL RLS/Realtime/migration tests
cd frontend && npm test                                        # utilities (node:test) + components (Vitest)
cd frontend && npx playwright test                             # browser user journeys, responsive + a11y checks
cd frontend && npm run build                                   # production build + PWA precache
```

Details and results are in the testing reports [08](docs/submission/08_Unit_Testing.pdf) to [12](docs/submission/12_NonFunctional_Testing.pdf).

## Repository layout

```
backend/
  app/
    routers/        HTTP endpoints, one module per feature
    services/       business logic (expenses, realtime publishing, storage, rate limits, retention…)
    models/         SQLAlchemy models (every model is imported in models/__init__.py)
    schemas/        Pydantic request/response models
    dependencies/   auth and trip-access helpers shared by routers
  alembic/versions/ linear migration chain (includes Supabase RLS/Realtime/Storage setup)
  scripts/          maintenance jobs (retention + storage cleanup, seed data, e2e server)
  tests/            pytest suites (SQLite by default, PostgreSQL harness optional)
frontend/
  src/pages/        route screens        src/components/  feature panels and ui/ primitives
  src/utils/        pure, unit-tested logic (realtime, offline cache, geolocation, money, timing…)
  src/styles/       tokens.css (design tokens) + per-area stylesheets
  e2e/              Playwright journeys, responsive/a11y checks, screenshot capture
docs/submission/    final project documents 00-15 (PDF + Markdown), screenshots, test artifacts
```

## Team and workflow

Group 8, IT314 Software Engineering, Autumn 2026-27. Group leader: Kanika Pal.

| Member | Role |
|---|---|
| Kanika Pal (Group Leader) | Backend: trips and membership, convoy telemetry, collaboration |
| Kavish Naresh Inani | Backend: expenses and settlements, itinerary and routing, bookings, files and journal; travel workspace (backend and frontend) |
| Kureshi Mohammed Ruhan Arif | Backend: authentication, API setup and security, SOS API, Supabase integration, Docker |
| Mrunali Ravindrasinh Parmar | Database: ER design, schema, migrations, row-level security, data lifecycle |
| Thakor Bhavinkumar Madarji | Frontend: sign-in, app shell, dashboard, trip workspace, design system, offline/PWA |
| Lavingiya Jay | Frontend: live convoy map, GPS sharing, realtime, collaboration, files and journal |
| Kaushal Dodia | Frontend: SOS, bookings and transport, trip overview, lists, convoy simulator |
| Kariya Rahul Ashokbhai | Frontend: trip planner, location picker, expenses UI, admin dashboard; DevOps and deployment |
| Kanetiya Manthan Maheshbhai | Documentation; system, GUI, mutation and non-functional testing; admin reporting API |

Each member wrote the unit and API tests for the modules they own.

Branches: `main` (production) ← `develop` (integration) ← `feature/<sprint>-<topic>`. Open PRs into `develop`; never push to `main` or `develop` directly. Commits use `feat(sprintN): …` / `fix(sprintN): …`. CI (`.github/workflows/main.yml`) runs the backend suite, the PostgreSQL security suite, frontend tests and build, and the Playwright journeys on every PR.
