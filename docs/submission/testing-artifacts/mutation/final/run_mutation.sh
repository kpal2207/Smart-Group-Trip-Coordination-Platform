#!/bin/bash
# Reproduce the mutation testing in 11_Mutation_Testing.
# Needs Bash 4+ (associative arrays). Usage, from the root of a separate checkout
# (for the final run: git checkout 59689be, the final main), with the backend virtualenv active:
#   pip install mutmut==2.5.1
#   /absolute/path/to/mutation/run_mutation.sh [module ...]
# Runs on in-memory SQLite like the normal test suite; never point it at a real database.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$HERE/mutmut-cache"
cd "$(git rev-parse --show-toplevel)/backend"

declare -A FILE=(
  [trip_lifecycle]=app/trip_lifecycle.py
  [file_types]=app/services/file_types.py
  [http_hardening]=app/http_hardening.py
  [trip_join_rate_limit]=app/services/trip_join_rate_limit.py
  [ledger]=app/services/expense/ledger.py
  [rate_limits]=app/services/rate_limits.py
)
declare -A TESTS=(
  [trip_lifecycle]="tests/test_trip_lifecycle.py tests/test_expense.py tests/test_trip.py tests/test_telemetry.py"
  [file_types]="tests/test_trip_files_and_journal.py tests/test_trip_file_storage.py"
  [http_hardening]="tests/test_http_hardening.py"
  [trip_join_rate_limit]="tests/test_trip_join_rate_limit.py tests/test_trip.py"
  [ledger]="tests/test_ledger.py tests/test_trip_membership_controls.py tests/test_expense.py tests/test_percentage_and_nudge.py tests/test_expense_currency.py tests/test_costs.py"
  [rate_limits]="tests/test_rate_limits.py tests/test_geocoding.py tests/test_trip_files_and_journal.py tests/test_cross_feature_sprint4.py tests/test_route_authorization.py tests/test_database_security.py"
)
MODULES=("$@"); [ ${#MODULES[@]} -eq 0 ] && MODULES=(trip_lifecycle file_types http_hardening trip_join_rate_limit ledger rate_limits)

for m in "${MODULES[@]}"; do
  echo "== $m"
  rm -f .mutmut-cache
  mutmut run --paths-to-mutate "${FILE[$m]}" --runner "sh $HERE/pytest_strict.sh ${TESTS[$m]}" >/dev/null 2>&1
  mutmut results
  cp .mutmut-cache "$HERE/mutmut-cache/$m.sqlite"
  git checkout -q -- "${FILE[$m]}"   # mutmut restores the file; this is a safety net
done
rm -f .mutmut-cache
