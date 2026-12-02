# Testing

| Suite | Command | Runs against | Covers |
|---|---|---|---|
| Backend | `cd backend && python -m pytest tests/ -q` | in-memory SQLite | API behaviour, auth and account binding, route-wide authorization sweep, storage (fake Storage backend + mocked HTTP), Realtime publishing (captured at the publishing seam), rate limits, expenses and currency, retention |
| Backend + PostgreSQL | `CONVOYSYNC_TEST_POSTGRES_ADMIN_URL=postgresql+psycopg2://postgres:postgres@127.0.0.1:5432/postgres python -m pytest tests/ -q` | a **disposable** local PostgreSQL (the harness refuses non-local hosts and creates/drops `convoysync_sec_test_*` databases) | real migrations with Supabase stand-ins: RLS on every table, no Data API grants, Realtime policies (receive/send, epoch revocation, exact topics), `realtime.send()` publishing, account binding in policies, storage bucket and deletion trigger, shared rate limiter, downgrade/upgrade |
| Frontend unit | `cd frontend && npm run test:unit` | Node | pure logic in `src/utils/` and `scripts/` |
| Frontend components | `cd frontend && npm run test:components` | Vitest + jsdom | error boundary, confirmation dialog (focus, Escape), toasts, trip card |
| Browser journeys | `cd frontend && npx playwright test` | real React app (Vite) + real FastAPI on a throwaway SQLite file, Chromium desktop and Pixel 7 | the user journeys below, responsive layout, baseline accessibility |
| Screenshots | `SCREENSHOTS=1 npx playwright test e2e/screens.spec.js` | same | captures every major screen in light/dark at desktop/tablet/mobile into `test-results/screens/` |

`npm test` runs unit + component tests. CI runs everything above (PostgreSQL in a service container).

## User journeys (e2e/journeys.spec.js)

1. A new user signs up and lands on the dashboard; the backend provisions the account. Wrong passwords are refused; signed-out visitors are redirected.
2–3. A host creates a trip; a friend opens the invite link, joins and sees the trip.
4. The host adds an itinerary stop; members see it but cannot edit (UI and API).
5. The host ends the trip after a confirmation dialog; members see it ended and GPS writes are refused. Host transfer moves permissions.
6. A member uploads a file and the host downloads it; a disguised HTML “image” is refused.
7. Bookings are recorded; an expense in rupees shows rupees everywhere and a second currency is refused.
8. Convoy positions from members appear on the convoy screen; ghost-mode coordinates never reach other members; outsiders cannot submit positions.
9–10. An SOS appears in the host's active alerts and notifications; outsiders see nothing.
11. A removed member loses access immediately (UI and every API path) and the live-GPS channel epoch moves on.
12. Outsiders opening a trip URL see no trip data.
13. Offline: saved trips stay readable and read-only; reconnecting restores live data and write actions.

## What is emulated, and why

- **Supabase Auth** is emulated in the browser tests (`e2e/support.js`): sign-in/sign-up calls return sessions whose tokens are signed with the e2e backend's own secret. The backend's real verification, account resolution and authorization run unchanged.
- **Supabase Realtime and Storage** are not available locally. Realtime is covered at two layers: the backend tests capture every published message (topic, event, payload, identity), and the PostgreSQL tests prove the policies and `realtime.send()` behaviour on the real SQL. Storage is covered with a fake backend and HTTP-level mocks.

## What needs a real Supabase project

Run these against a **development** Supabase project after applying the migrations (never production first):

1. Two browsers, two members of one trip: start “Share GPS” in one; the other sees the marker move within seconds.
2. A signed-in non-member opening DevTools and joining `convoy:<trip>:<epoch>` gets a channel error.
3. A member calling `channel.send()` on `convoy:…` fails (no INSERT policy); `convoy-sim:…` works.
4. The host removes a member while their convoy page is open; the removed member's map stops updating.
5. Ending a trip and SOS create/acknowledge reach the other browser without refresh.
6. A new notification appears for its recipient only.
7. `curl "$SUPABASE_URL/rest/v1/trips" -H "apikey: <anon key>"` returns a permission error (no rows).
8. With `TRIP_FILE_STORAGE=supabase`: upload, signed-link download (works, then expires after ~60 s), direct object URL is refused, deleting the file removes the object.
9. Sign in with Google and with email; confirm the account is bound (`users.auth_subject` set).
10. The backend database role can execute `realtime.send(jsonb, text, text, boolean)`; if not, the API logs `Realtime publish failed`.
