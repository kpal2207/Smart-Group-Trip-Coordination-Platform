# Trip workspace themes and costs handoff

Branch: `feature/trip-workspace-themes-and-costs`

This branch was created from `origin/develop` at `eff373351edc3845e36ca5d2b06ca31306ee5623` and synced through `4cf9df5`. It adds persistent light/dark appearance, responsive styles for the existing trip header and tabs, currency-grouped spending caps, and a membership-protected expense CSV export. Cost totals use develop's existing `expenses` table and do not depend on planner code.

## Existing feature integration

- `ThemeProvider` is mounted from `frontend/src/main.jsx`; `ThemeToggle` is in the shared `Navbar`, which appears on Trip Details and the Expenses page. No `TripDetails.jsx` markup or tab entry is needed: its existing `.page-header` and `.trip-tabs-bar` receive the responsive workspace styles.
- `TripCostsPanel` is mounted in `frontend/src/pages/ExpenseDashboard.jsx`, immediately after page feedback and before the settlement banners and ledger. It shows the per-currency category totals, lets the host set/remove a cap, and exports the existing ledger to CSV.
- `frontend/package.json` needs no test-script edit; backend feature tests run with `cd backend && pytest tests/test_costs.py`.

## Shared backend wiring to apply during integration

Keep these edits out of the feature commit and apply them once in the integration branch:

1. In `backend/app/models/__init__.py`, add `from app.models.costs import TripSpendingCap` and add `"TripSpendingCap"` to `__all__` so app startup and Alembic register the model.
2. In `backend/app/main.py`, add `costs` to `from app.routers import admin, auth, expense, sos, telemetry, trip, costs`, then add `app.include_router(costs.router)` after `app.include_router(expense.router)`.
3. No `frontend/src/pages/TripDetails.jsx` import or tab entry is required. The cost panel belongs on the existing Expenses dashboard at `/trips/:tripId/expenses`; the Trip Details Expenses tab already links there.
4. No `frontend/package.json` test entry is needed for this backend feature test. Run it directly with the command above.

## Deferred links

No imports from itinerary, bookings, collaboration, files, or journal features are used. The branch only depends on develop's expense ledger, trip membership, auth, and lifecycle helpers.

## Migration

`f1a2b3c4d5e6_add_trip_spending_caps.py` follows develop's `d3e4f5a6b7c8` head and creates `trip_spending_caps` with `(trip_id, currency)` as its key and a cascading trip foreign key.
