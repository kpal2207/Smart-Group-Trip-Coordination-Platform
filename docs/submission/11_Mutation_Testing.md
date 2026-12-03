---
title: "Mutation Testing"
subtitle: "Measuring how well the backend tests detect injected faults, with mutmut"
docid: "G8-MT-001"
version: "1.2"
authors: "Manthan (mutation testing), with module owners Kanika, Kavish and Ruhan"
---

# Mutation Testing

## 1. What mutation testing measures

Code coverage (`08_Unit_Testing`) shows which lines the tests **run**. It does not show whether the tests would **notice** if a line were wrong. Mutation testing checks this: a tool makes one small change (a *mutant*) to the source code, for example `<` becomes `<=`, `+=` becomes `-=`, `True` becomes `False`, or a string is changed, and runs the tests again.

- If at least one test fails, the mutant is **killed**: the tests detect this fault.
- If all tests still pass, the mutant **survived**: either the tests are missing an assertion, or the change makes no observable difference (an *equivalent mutant*).
- A mutant that makes the tests hang is stopped and counted as a **timeout** (detected).

**Mutation score** = (killed + timeout) ÷ total mutants. We report it twice: the **raw score** over all mutants, and the **adjusted score**, which leaves out equivalent mutants because no test can ever kill them: (killed + timeout) ÷ (total − equivalent). Every equivalent mutant was identified by hand and is listed with its reason in §4.7.

## 2. Setup

| Item | Value |
|---|---|
| Tool | `mutmut` 2.5.1 (Python) |
| Code | Two runs, each in a separate working copy (the repository was never modified): the **baseline**, release code `develop` at commit `9307164` (pull request #91), analysed in §3 and §4; and the **final run** on the final `main` at commit `59689be`, after the follow-up tests, reported in §5. Both on 3 December 2026 |
| Test runner | `python -m pytest -q -x` on the test files relevant to each module (below), through `pytest_strict.sh` (see §3.1) |
| Database | In-memory SQLite. `test_database_security.py` runs only when a disposable PostgreSQL server is configured; the survivor re-run used SQLite only and confirmed the same survivors |
| Command | `testing-artifacts/mutation/run_mutation.sh` (runs `mutmut run --paths-to-mutate <module> --runner "sh pytest_strict.sh <tests>"` for each module) |

The modules were chosen because they hold critical business rules (trip lifecycle, money), security checks (file types, headers) or abuse protection (rate limits), and are small enough for every mutant to be run against the tests (each mutant needs a full test run; the whole suite takes about 60 seconds).

| Module | Owner | What it does | Tests used |
|---|---|---|---|
| `app/trip_lifecycle.py` | Kanika | Decides whether a trip has ended and why | `test_expense.py`, `test_trip.py`, `test_telemetry.py` |
| `app/services/file_types.py` | Kavish | Checks uploaded file content against its extension | `test_trip_files_and_journal.py`, `test_trip_file_storage.py` |
| `app/http_hardening.py` | Ruhan | Security headers and safe error responses | `test_http_hardening.py` |
| `app/services/trip_join_rate_limit.py` | Kanika | In-process limit on join attempts | `test_trip_join_rate_limit.py`, `test_trip.py` |
| `app/services/expense/ledger.py` | Kavish | Balances, debt simplification, settlements, nudges | `test_expense.py`, `test_percentage_and_nudge.py`, `test_expense_currency.py`, `test_costs.py` |
| `app/services/rate_limits.py` | Ruhan | Shared per-user rate limits (database-backed) | `test_geocoding.py`, `test_trip_files_and_journal.py`, `test_cross_feature_sprint4.py`, `test_route_authorization.py`, `test_database_security.py` |

## 3. Results

| Module | Owner | Mutants | Killed | Timeout | Survived | Equivalent | Raw score | Adjusted score | Line + branch coverage |
|---|---|---|---|---|---|---|---|---|---|
| `trip_lifecycle.py` | Kanika | 11 | 8 | 0 | 3 | 0 | **72.7%** | **72.7%** | 100% |
| `file_types.py` | Kavish | 55 | 47 | 0 | 8 | 4 | **85.5%** | **92.2%** | 100% |
| `http_hardening.py` | Ruhan | 31 | 24 | 0 | 7 | 1 | **77.4%** | **80.0%** | 100% |
| `trip_join_rate_limit.py` | Kanika | 31 | 21 | 0 | 10 | 0 | **67.7%** | **67.7%** | 92.9% |
| `ledger.py` | Kavish | 174 | 116 | 2 | 56 | 5 | **67.8%** | **69.8%** | 91.6% |
| `rate_limits.py` | Ruhan | 85 | 41 | 0 | 44 | 3 | **48.2%** | **50.0%** | 84.0% |
| **Total** | | **387** | **257** | **2** | **128** | **13** | **66.9%** | **69.3%** | |

```mermaid
xychart-beta
  title "Adjusted mutation score by module (%)"
  x-axis ["trip_lifecycle", "file_types", "http_hardening", "join_rate_limit", "ledger", "rate_limits"]
  y-axis "score %" 0 --> 100
  bar [72.7, 92.2, 80.0, 67.7, 69.8, 50.0]
```

**Reading the results.** Every module has high coverage (84–100% line + branch), yet in five of them between one in seven and one in three of their mutants survive; in `rate_limits.py` half survive. Mutation testing therefore found weaknesses that coverage alone hides, and in one case a real defect (§4.8). Of the 128 survivors, only 13 are equivalent; the other 115 could be killed by a test:

| Class of survivor | Count | Meaning |
|---|---|---|
| Missing assertion | 57 | The code runs in a test, but no test checks the value it produces |
| Message or log wording | 21 | Only the text of an error message, notification or log line changes; tests check status codes, not wording |
| Needs PostgreSQL | 21 | Code that only runs on PostgreSQL (shared rate limiter, row locking); the unit tests use SQLite |
| Untested boundary | 12 | A value exactly on a limit (end date today, 12-byte header, amounts below 1) is never tested |
| Unbalanced ledger | 4 | Only detectable when the ledger does not balance, which happens after removing a member who has an open balance (§4.8) |
| Equivalent | 13 | No test can kill them (§4.7) |

### 3.1 Correction to the first run

mutmut 2.5.1 counts a mutant as killed only when the test command exits with code **1**. When a mutant breaks an import, pytest stops during collection and exits with code **4**, so mutmut recorded those mutants as **survived**. We re-ran all 130 original survivors with `pytest_strict.sh`, which turns any non-zero exit into 1. Two mutants in `rate_limits.py` were mis-recorded this way (`LIMITS = None` and removing `@dataclass` from `Limit`; both crash at import) and are counted as killed above. The other 128 survivors were confirmed. The first run had reported 255 killed and a raw score of 66.4%.

## 4. Survivor analysis

### 4.1 `trip_lifecycle.py` (Kanika)

| Line | Mutation | Group | Explanation |
|---|---|---|---|
| 14 | `end_date < today` → `end_date <= today` | **Untested boundary** | No test uses a trip whose end date is **today**. With the mutant, the trip would close on its last day; the tests do not notice. |
| 15 | `"scheduled"` → another string | Missing assertion | Tests check that an ended trip refuses writes, not the reason value returned |
| 25 | Default error message changed | Low value | Message wording |

**Recommended test:** a trip with `end_date = today` still accepts an expense; with `end_date = yesterday` it is refused.

### 4.2 `file_types.py` (Kavish)

| Line | Mutation | Group | Explanation |
|---|---|---|---|
| 18 | Remove a type from `PHOTO_TYPES` (4 mutants) | **Equivalent** (4) | `PHOTO_TYPES` is never read: journal photos are checked against `PHOTO_EXTENSIONS` in `routers/journal.py`. Photo upload tests exercise real behaviour but cannot kill these mutants (§4.7) |
| 19, 27 | Allowed control characters in text (tab, line feed, form feed, carriage return) changed; `== 127` changed | Untested boundary | No test uploads a text file containing form feed (12) or the DEL character (127) |
| 37 | `len(contents) >= 12` → `> 12`, slice changed | Untested boundary | No test uses a WebP header of exactly 12 bytes |

**Recommended tests:** a text file with a form feed is accepted and one with DEL is refused; a 12-byte WebP header. Removing the unused `PHOTO_TYPES` constant would remove its four mutants.

### 4.3 `http_hardening.py` (Ruhan)

| Line | Mutation | Group | Explanation |
|---|---|---|---|
| 21–22 | `Cross-Origin-Resource-Policy` and `Permissions-Policy` values changed | Missing assertion | The test asserts the values of `X-Content-Type-Options`, `X-Frame-Options` and `Referrer-Policy`, but not these two headers |
| 15, 34 | Logger name and log message changed | Low value | Logging only |
| 28 | The `"http"` argument of `@app.middleware` changed | Equivalent | In the FastAPI version used the decorator installs the same HTTP middleware whatever this value is, so behaviour does not change |

**Recommended test:** assert the exact value of every security header, including `Cross-Origin-Resource-Policy` and `Permissions-Policy`.

### 4.4 `trip_join_rate_limit.py` (Kanika)

| Line | Mutation | Group | Explanation |
|---|---|---|---|
| 21–22 | Default 5 attempts / 60 s changed | Missing assertion | The tests create the limiter with explicit values, so the production defaults are never checked |
| 35–37 | Validation of the constructor arguments | Untested boundary | No test passes `max_attempts=0` or `window_seconds=0` |
| 62–63 | `Retry-After` calculation | Missing assertion | Tests check that 429 is returned, not the number of seconds to wait |

**Recommended tests:** default limiter allows 5 and refuses the 6th; invalid constructor arguments raise `ValueError`; `Retry-After` equals the remaining window.

### 4.5 `ledger.py` (Kavish)

`ledger.py` is the largest module tested (174 mutants). Its survivors fall into these groups:

| Lines | Mutation | Group | Explanation |
|---|---|---|---|
| 128–129 | Sort order of debtors and creditors reversed | Missing assertion | Debt simplification still produces correct totals with a different order, but may produce **more** transfers. No test checks the number of transfers for a group of four or more. |
| 120–124, 137 | `net > 0` → `>= 0`, `net < 0` → `<= 0`, `amount > 0` → `>= 0` | **Equivalent** (3) | A member with a zero balance is added with amount 0, transfers nothing and is skipped, so the result is the same (§4.7) |
| 120–124, 137, 148 | `> 0` → `> 1`, `< 0` → `< 1`, `== 0` → `== 1` | Untested boundary | No test has a balance or transfer below 1 (for example 0.50), or a pending total of exactly 1 |
| 132, 148–149 | Loop condition `and` → `or`, `<` → `<=`; nudge check `or` → `and` | Unbalanced ledger (4) | When debts and credits balance, both lists run out together and the mutants change nothing. They only differ when the ledger does **not** balance, which the tests never create. Investigating this showed that the ledger *can* become unbalanced: see the defect in §4.8 |
| 141–155 | Updates of the remaining amounts and of the list positions | Missing assertion | Tests use two members, where one transfer settles everything; with three or more members these mutants give wrong transfers |
| 56–57 | `if ledger_currency is None` negated; the currency lookup replaced by `None` | **Equivalent** (2) | Every caller already passes the trip's single currency, so this branch never runs and recomputing gives the same value (§4.7) |
| 78, 83 | `+=` changed in paid and share totals | Missing assertion | Covered for one expense per member; not for a member who paid two expenses |
| 172, 319 | `for_update=True` → `False` | Needs PostgreSQL | Row locking only matters on PostgreSQL with concurrent requests; the SQLite tests cannot see it. Not equivalent: it would be killed by a concurrency test on PostgreSQL |
| 178, 193, 227, 237, 330–362 | Error messages, notification texts, nudge response messages | Missing assertion (low value) | Tests check status codes and counts, not the wording |
| 186, 220 | Query filters changed | Missing assertion | Settlement to a member of *another* trip is not tested |
| 320–321 | Host-only and not-ended checks on nudges: message text changed | Low value | The checks themselves are killed; only the message mutants survive |

**Recommended tests:**

1. Four members with uneven balances: assert the exact list of simplified transfers (at most n − 1 transfers).
2. A member who paid two expenses: assert `total_paid`.
3. Settlement to a user who is a member of a different trip is refused.
4. Assert the nudge response message and the notification text.
5. A transfer of 0.50 appears in "who owes whom" and is settled correctly.
6. Nudges are sent when the total pending debt is exactly 1.00.

### 4.6 `rate_limits.py` (Ruhan)

This module has the lowest score. The reason is structural: the shared limiter (`SharedRateLimiter`) only runs on **PostgreSQL**, where counters are kept in the database so that every server instance sees the same count. The normal test suite runs on SQLite, where the module falls back to the in-process limiter, so most of the shared-limiter code is never checked by an assertion.

| Lines | Mutation | Group | Explanation |
|---|---|---|---|
| 47–51 | Limit values (5 per 60 s for join, 20 per 600 s for upload, 30 per 60 s for telemetry and place search, 5 per 600 s for SOS) and messages changed | Missing assertion | No PyTest test sends enough requests to hit each limit. The limits are confirmed only by the black-box tests (ST-13, ST-51) and the load test (NFT-6), which are outside the mutation run. |
| 80–90 | Window start, previous-window weighting and `Retry-After` arithmetic | **Untested logic** | The sliding-window calculation of the PostgreSQL limiter is not unit-tested |
| 101–106 | Choosing the shared limiter only on PostgreSQL; re-creating it when the engine changes | Missing assertion | The database security tests use PostgreSQL but do not check which limiter is active |
| 110–117 | Falling back to the in-process limiter when the database is unavailable; log message | Missing assertion | No test simulates a database failure during counting |
| 124, 136–139 | `Retry-After` header text; clean-up cutoff of old counters | Missing assertion | Tests check the 429 status, not the header value or how many counters are deleted |
| 81, 95, 111 | `now // window` → `now / window`; the type annotation of `_shared`; the initial value of `retry_after` | **Equivalent** (3) | Same result for positive timestamps; annotations are not evaluated; the value is overwritten before use (§4.7) |
| 37, 40 | Logger replaced by `None`; `frozen=True` → `False` | Missing assertion / needs PostgreSQL | The logger is only used in the PostgreSQL fallback; no test checks that `Limit` is immutable |

**Recommended tests:** unit tests for `SharedRateLimiter.consume` with an injected clock on the disposable PostgreSQL database (limit reached, previous-window weighting, `Retry-After` value); one test per scope that the limit+1st request gets 429 with the right `Retry-After`; a fallback test where the counter query raises an error; a clean-up test for `delete_expired_counters`.

### 4.7 Equivalent mutants

Thirteen mutants cannot be killed by any test, because the changed program behaves the same for every input the application can produce. They are left out of the adjusted score.

| Module | Mutation | Why no test can kill it |
|---|---|---|
| `file_types.py` | Change or remove a value of `PHOTO_TYPES` (4 mutants) | The constant is never read anywhere in the application |
| `http_hardening.py` | `@app.middleware("http")` → another string | In the FastAPI version used, the decorator ignores its argument and always installs the same HTTP middleware |
| `ledger.py` | `if ledger_currency is None` → `is not None` | Every caller passes the trip's single currency, so recomputing it returns the same value |
| `ledger.py` | Currency lookup replaced by `None` inside that branch | The branch is unreachable: no caller passes `None` |
| `ledger.py` | `net > 0` → `net >= 0` | A zero balance becomes a creditor of 0, receives nothing and is skipped |
| `ledger.py` | `net < 0` → `net <= 0` | A zero balance becomes a debtor of 0 and adds 0 to the pending total |
| `ledger.py` | `amount > 0` → `amount >= 0` | Every amount in the lists is non-zero and is skipped as soon as it reaches 0, so `amount` is never 0 |
| `rate_limits.py` | `int(now // window)` → `int(now / window)` | For positive timestamps both give the same whole number |
| `rate_limits.py` | Type annotation of `_shared` changed | With `from __future__ import annotations` annotations are never evaluated |
| `rate_limits.py` | Initial `retry_after = None` → `""` | Every path assigns `retry_after` before it is read |

Every other survivor is listed with its class in `testing-artifacts/mutation/classification.md`.

### 4.8 Defect found: removing a member with an open balance

The four "unbalanced ledger" survivors only matter if total debts can differ from total credits. We checked whether that can happen and found that it can, through a real defect:

- The host could remove a member who still had an expense balance. The balance calculation only includes current members, so the removed member's credit or debt disappeared from the ledger.
- Example: C pays 90 split equally between A, B and C, then the host removes C. A and B each still owe 30, "who owes whom" is empty, a settlement to C is refused because C is not a member, the trip can never be marked settled, and payment reminders are still sent.

**Fix:** removing a member is now refused (HTTP 409) while their balance is not zero in any currency; the message shows the open amount and asks the host to settle up first. Four new tests in `test_trip_membership_controls.py` cover it; two of them fail without the fix. The fix is in pull request #96 into `develop`. Pull request #96 blocks the member-removal path that produced the defect. Ledgers affected before the fix can still expose these four mutants, so they stay counted as killable. The scores above were measured on the release code, before the fix.

### 4.9 Changes after the baseline

Two pull requests merged after the measured baseline act on these findings:

- **#96** adds the member-removal guard (§4.8) with four tests.
- **#98** adds exact security-header and error-log assertions, per-scope rate-limit tests, and tests of the shared limiter with a stand-in database engine (window calculation, previous-window weighting, `Retry-After`, limiter selection, database fallback, counter clean-up).

Pull requests #99 and #101 add the remaining quick-win tests: the end-date boundary, join-limit defaults, control characters and the 12-byte WebP header (#99), and exact ledger balances, multi-member transfers, settlement messages and nudges (`test_ledger.py`, #101). The counts in §3 belong to the baseline; §5 reports the run after all of these pull requests.

## 5. Final run on the final `main`

After the baseline, pull requests #96, #98, #99 and #101 added the tests recommended in §4, and #96 also fixed the defect in §4.8. The same six modules were mutated again on the final `main` (commit `59689be`, 3 December 2026) with the same tool, runner and settings. Each module's test list was extended with the new test files: `test_trip_lifecycle.py` (trip lifecycle), `test_ledger.py` and `test_trip_membership_controls.py` (ledger) and `test_rate_limits.py` (rate limits). `ledger.py` and `rate_limits.py` have more mutants than at the baseline because #96 and #98 added code to them. Pull requests #100 and #102 changed only frontend files and demo data, so they do not affect these modules.

| Module | Owner | Mutants | Killed | Timeout | Survived | Equivalent | Raw score | Adjusted score | Adjusted at baseline |
|---|---|---|---|---|---|---|---|---|---|
| `trip_lifecycle.py` | Kanika | 11 | 11 | 0 | 0 | 0 | **100%** | **100%** | 72.7% |
| `file_types.py` | Kavish | 55 | 51 | 0 | 4 | 4 | **92.7%** | **100%** | 92.2% |
| `http_hardening.py` | Ruhan | 31 | 30 | 0 | 1 | 1 | **96.8%** | **100%** | 80.0% |
| `trip_join_rate_limit.py` | Kanika | 31 | 31 | 0 | 0 | 0 | **100%** | **100%** | 67.7% |
| `ledger.py` | Kavish | 197 | 179 | 4 | 14 | 9 | **92.9%** | **97.3%** | 69.8% |
| `rate_limits.py` | Ruhan | 89 | 84 | 0 | 5 | 3 | **94.4%** | **97.7%** | 50.0% |
| **Total** | | **414** | **386** | **4** | **24** | **17** | **94.2%** | **98.2%** | 69.3% |

For `rate_limits.py`, mutmut recorded 82 killed and 7 survived. Re-running the survivors against the whole backend test suite showed that two of them (the Smart Stops limit of 10 requests and its scope name) are killed by `test_smart_stops.py`, which is not in this module's test list; the table counts them as killed. The other survivors of every module also survive the whole suite.

```mermaid
xychart-beta
  title "Adjusted mutation score: baseline and final run (%)"
  x-axis ["trip_lifecycle", "file_types", "http_hardening", "join_rate_limit", "ledger", "rate_limits"]
  y-axis "score %" 0 --> 100
  bar [72.7, 92.2, 80.0, 67.7, 69.8, 50.0]
  bar [100, 100, 100, 100, 97.3, 97.7]
```

The lighter bars are the baseline and the darker bars the final run.

### 5.1 Remaining survivors

Every survivor of the final run was classified by hand. Two classifications differ from the baseline: `net < 0` → `net < 1` (baseline ledger #48, then counted as an untested boundary) and the five mutants of the unreachable nudge reply (baseline #160–#164, then counted as missing assertions) are equivalent. With them, the baseline's adjusted score would have been 70.4% instead of 69.3%; §3 keeps the figures as first published. Their diffs are in `testing-artifacts/mutation/final/survivors.txt`.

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

**Result of the final run:** 390 of 414 mutants detected, raw score **94.2%**, adjusted score **98.2%** without the 17 equivalent mutants (baseline: 66.9% and 69.3%). Four of the six modules reach 100% adjusted. The remaining real gaps are five mutants that two short tests would catch (the Smart Stops window and message, and a trip with three debtors and three creditors), plus two mutants that need tests on PostgreSQL.

## 6. Conclusions

1. **Coverage is not enough.** `trip_lifecycle.py` has 100% line and branch coverage but a surviving boundary mutant, and the same pattern appears in every module.
2. **Mutation analysis found a real defect.** Following up the "unbalanced ledger" survivors showed that removing a member with an open balance broke the trip's ledger (§4.8). It is fixed in pull request #96 with four new tests.
3. **Most remaining gaps are missing assertions on exact values** (header values, default limits, `Retry-After`, multi-member transfers) and **untested boundaries** (end date today, 12-byte WebP, control characters, amounts below 1). Each needs one or two short tests.
4. **Few survivors are truly equivalent.** Only 13 of 128 cannot be killed by any test. The 21 survivors that need PostgreSQL (shared rate limiter, row locking) need tests on the disposable PostgreSQL server, which we have not written.
5. **Result.** At the baseline, 259 of 387 mutants were detected: raw score 66.9%, adjusted score 69.3%. After the follow-up tests (§5), 390 of 414 were detected on the final `main`: raw score 94.2%, adjusted score 98.2%. Five mutants still need two short tests and two need PostgreSQL tests (`13_Unimplemented_Requirements`, PM-3).

## 7. Reproducing

The scripts and results are in the submission package under `testing-artifacts/mutation/` (in the review copy: `4_Test_Artifacts/mutation/`); see its `README.md`. The script needs Bash 4 or later.

```
git clone <repository> convoysync-mutation && cd convoysync-mutation
git checkout 9307164                      # the baseline (§3); 59689be for the final run (§5)
cd backend && pip install -r requirements.txt pytest mutmut==2.5.1 && cd ..
/absolute/path/to/testing-artifacts/mutation/run_mutation.sh                  # all six modules
/absolute/path/to/testing-artifacts/mutation/run_mutation.sh trip_lifecycle   # one module
cd backend && mutmut show <id>            # one mutant as a diff
```

Run it from inside the separate checkout, never in a working copy you are editing: mutmut changes the source files while it runs and restores them at the end. The script uses `pytest_strict.sh` as the test runner (§3.1) and the test files listed in §2, and writes one result database per module into `mutmut-cache/` next to itself. `classification.md` lists every surviving mutant of the baseline with its class. The final run's script (with the new test files added to the module lists), result databases and survivors are in `testing-artifacts/mutation/final/`.
