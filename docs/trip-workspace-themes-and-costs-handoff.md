# Trip workspace themes and costs handoff

Branch: `feature/trip-workspace-themes-and-costs`

This branch was created from `origin/develop` at `eff373351edc3845e36ca5d2b06ca31306ee5623` and synced through `4cf9df5`. It adds persistent light/dark appearance, responsive styles for the existing trip header and tabs, currency-grouped spending caps, and a membership-protected expense CSV export. Cost totals use develop's existing `expenses` table and do not depend on planner code.

## Existing feature integration

- `ThemeProvider` is mounted from `frontend/src/main.jsx`; `ThemeToggle` is in the shared `Navbar`, which appears on Trip Details and the Expenses page. No `TripDetails.jsx` markup or tab entry is needed: its existing `.page-header` and `.trip-tabs-bar` receive the responsive workspace styles.
- `TripCostsPanel` is mounted in `frontend/src/pages/ExpenseDashboard.jsx`, immediately after page feedback and before the settlement banners and ledger. It shows the per-currency category totals, lets the host set/remove a cap, and exports the existing ledger to CSV.
- `frontend/package.json` needs no test-script edit; backend feature tests run with `cd backend && pytest tests/test_costs.py`.

## Backend integration

The main FastAPI app registers the costs router and `TripSpendingCap` model. The costs tests use the main app and its regular authentication fixtures.

## Deferred links

No imports from itinerary, bookings, collaboration, files, or journal features are used. The branch only depends on develop's expense ledger, trip membership, auth, and lifecycle helpers.

## Migration

`f1a2b3c4d5e6_add_trip_spending_caps.py` follows develop's `d3e4f5a6b7c8` head and creates `trip_spending_caps` with `(trip_id, currency)` as its key and a cascading trip foreign key.
