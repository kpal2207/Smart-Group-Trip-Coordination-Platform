# Mutation testing on the final main (59689be)

Run with `run_mutation.sh` in this folder (mutmut 2.5.1, `pytest_strict.sh` runner). Results databases are in `mutmut-cache/`; every survivor's diff is in `survivors.txt`.

| Module | Owner | Mutants | Killed | Timeout | Survived | Equivalent | Raw score | Adjusted score | Adjusted at baseline |
|---|---|---|---|---|---|---|---|---|---|
| `trip_lifecycle.py` | Kanika | 11 | 11 | 0 | 0 | 0 | **100%** | **100%** | 72.7% |
| `file_types.py` | Kavish | 55 | 51 | 0 | 4 | 4 | **92.7%** | **100%** | 92.2% |
| `http_hardening.py` | Ruhan | 31 | 30 | 0 | 1 | 1 | **96.8%** | **100%** | 80.0% |
| `trip_join_rate_limit.py` | Kanika | 31 | 31 | 0 | 0 | 0 | **100%** | **100%** | 67.7% |
| `ledger.py` | Kavish | 197 | 179 | 4 | 14 | 9 | **92.9%** | **97.3%** | 69.8% |
| `rate_limits.py` | Ruhan | 89 | 84 | 0 | 5 | 3 | **94.4%** | **97.7%** | 50.0% |
| **Total** | | **414** | **386** | **4** | **24** | **17** | **94.2%** | **98.2%** | 69.3% |


| Module | Mutants | Class | Reason |
|---|---|---|---|
| `file_types.py` | #14–#17 | Equivalent | Change `PHOTO_TYPES`, which is defined but not used anywhere (as at the baseline, §4.7) |
| `http_hardening.py` | #16 | Equivalent | The same equivalent mutant as at the baseline (§4.7) |
| `rate_limits.py` | #37 | Equivalent | `int(now // window)` becomes `int(now / window)`: for a positive time both give the same whole number (as at the baseline) |
| `rate_limits.py` | #62 | Equivalent | Changes only the type annotation of `_shared`; with `from __future__ import annotations` annotations are never evaluated (as at the baseline) |
| `rate_limits.py` | #71 | Equivalent | Changes the starting value of `retry_after`, which every path overwrites before it is read (as at the baseline) |
| `ledger.py` | #45, #47, #48, #71 | Equivalent | Let members with a zero balance into the creditor or debtor list, or allow a zero-amount transfer. Only non-zero balances can reach the matching loop's transfers, so the output is unchanged |
| `ledger.py` | #183–#187 | Equivalent | Change the "No members currently owe money" reply of payment nudges, which cannot be reached: it is checked only when the pending total is above zero, and then at least one member owes money |
| `ledger.py` | #121, #165 | Needs PostgreSQL | Turn off the row lock (`for_update=False`) when recording a settlement and sending nudges. SQLite ignores row locks, so only simultaneous requests on PostgreSQL can show the difference |
| `rate_limits.py` | #22, #23 | Missing test | Change the Smart Stops window (60 s) and its error message; no test checks either value |
| `ledger.py` | #86, #92, #93 | Missing test | Move the debt-matching loop's debtor or creditor position wrongly (`= 1` instead of `+= 1`, or `-= 1`). The tests have at most two debtors and two creditors, where these mistakes give the same result; a trip with three debtors and three creditors would catch all three |

full-suite-rerun.txt: each remaining gap mutant applied and run against the whole backend test suite (exit 1 = killed, 0 = survived).
