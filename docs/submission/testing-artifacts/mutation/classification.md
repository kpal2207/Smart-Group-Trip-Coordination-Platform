# Mutation testing: classification of surviving mutants

Measured on the release code: `develop` at 9307164 (pull request #91).

Generated from the mutmut 2.5.1 runs in `11_Mutation_Testing`. Every surviving mutant was re-run with `pytest_strict.sh` (any non-zero pytest exit counts as killed). Classes: **K** Killed (mis-recorded); **E** Equivalent; **A** Missing assertion; **B** Untested boundary; **U** Unbalanced ledger; **P** Needs PostgreSQL; **L** Message or log wording.

## Summary

| Module | Mutants | Killed | Timeout | Survived | Equivalent | Raw score | Adjusted score |
|---|---|---|---|---|---|---|---|
| `trip_lifecycle` | 11 | 8 | 0 | 3 | 0 | 72.7% | 72.7% |
| `file_types` | 55 | 47 | 0 | 8 | 4 | 85.5% | 92.2% |
| `http_hardening` | 31 | 24 | 0 | 7 | 1 | 77.4% | 80.0% |
| `trip_join_rate_limit` | 31 | 21 | 0 | 10 | 0 | 67.7% | 67.7% |
| `ledger` | 174 | 116 | 2 | 56 | 5 | 67.8% | 69.8% |
| `rate_limits` | 85 | 41 | 0 | 44 | 3 | 48.2% | 50.0% |
| **Total** | **387** | **257** | **2** | **128** | **13** | **66.9%** | **69.3%** |

Raw score = (killed + timeout) / mutants. Adjusted score = (killed + timeout) / (mutants − equivalent).

## Survivors by class

| Class | Count |
|---|---|
| Killed (mis-recorded) | 2 |
| Equivalent | 13 |
| Missing assertion | 57 |
| Untested boundary | 12 |
| Unbalanced ledger | 4 |
| Needs PostgreSQL | 21 |
| Message or log wording | 21 |

## Equivalent mutants

| Module | Mutant | Why no test can kill it |
|---|---|---|
| `ledger` | #4 | Every caller passes the trip's single currency, so recomputing it returns the same value. |
| `ledger` | #5 | Unreachable: every caller passes a currency, so this branch never runs. |
| `ledger` | #45 | A member with a zero balance becomes a creditor of 0; the loop transfers nothing and skips them. |
| `ledger` | #47 | A member with a zero balance becomes a debtor of 0; adds nothing and is skipped. |
| `ledger` | #71 | Every entry in the lists is non-zero and is skipped once it reaches 0, so the amount is never 0. |
| `file_types` | #14 | PHOTO_TYPES is never read: journal photos are checked against PHOTO_EXTENSIONS in routers/journal.py. |
| `file_types` | #15 | Same constant, never read. |
| `file_types` | #16 | Same constant, never read. |
| `file_types` | #17 | Same constant replaced by None; never read. |
| `http_hardening` | #16 | FastAPI's @app.middleware ignores its argument and always adds the same HTTP middleware. |
| `rate_limits` | #33 | For positive timestamps int(now / window) equals int(now // window). |
| `rate_limits` | #58 | A type annotation; with 'from __future__ import annotations' it is never evaluated. |
| `rate_limits` | #67 | The initial value is overwritten on every path before it is read. |

## Every surviving mutant

### `trip_lifecycle`

**#5** · Untested boundary

```diff
-    if end_date is not None and end_date < today:
+    if end_date is not None and end_date <= today:
```

**#7** · Missing assertion

```diff
-        return "scheduled"
+        return "XXscheduledXX"
```

**#11** · Message or log wording

```diff
-def require_trip_not_ended(trip, *, detail: str = "This trip has ended and is read-only.") -> None:
+def require_trip_not_ended(trip, *, detail: str = "XXThis trip has ended and is read-only.XX") -> None:
```

### `file_types`

**#14** · Equivalent

```diff
-PHOTO_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
+PHOTO_TYPES = frozenset({"XXimage/jpegXX", "image/png", "image/webp"})
```

**#15** · Equivalent

```diff
-PHOTO_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
+PHOTO_TYPES = frozenset({"image/jpeg", "XXimage/pngXX", "image/webp"})
```

**#16** · Equivalent

```diff
-PHOTO_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
+PHOTO_TYPES = frozenset({"image/jpeg", "image/png", "XXimage/webpXX"})
```

**#17** · Equivalent

```diff
-PHOTO_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
+PHOTO_TYPES = None
```

**#20** · Untested boundary

```diff
-_TEXT_CONTROL_ALLOWED = {9, 10, 12, 13}
+_TEXT_CONTROL_ALLOWED = {9, 10, 13, 13}
```

**#32** · Untested boundary

```diff
-    return not any(ord(char) < 32 and ord(char) not in _TEXT_CONTROL_ALLOWED or ord(char) == 127 for char in text)
+    return not any(ord(char) < 32 and ord(char) not in _TEXT_CONTROL_ALLOWED or ord(char) == 128 for char in text)
```

**#40** · Untested boundary

```diff
-    if len(contents) >= 12 and contents[:4] == b"RIFF" and contents[8:12] == b"WEBP":
+    if len(contents) > 12 and contents[:4] == b"RIFF" and contents[8:12] == b"WEBP":
```

**#41** · Untested boundary

```diff
-    if len(contents) >= 12 and contents[:4] == b"RIFF" and contents[8:12] == b"WEBP":
+    if len(contents) >= 13 and contents[:4] == b"RIFF" and contents[8:12] == b"WEBP":
```

### `http_hardening`

**#1** · Message or log wording

```diff
-logger = logging.getLogger("app.errors")
+logger = logging.getLogger("XXapp.errorsXX")
```

**#9** · Missing assertion

```diff
-    "Cross-Origin-Resource-Policy": "same-site",
+    "XXCross-Origin-Resource-PolicyXX": "same-site",
```

**#10** · Missing assertion

```diff
-    "Cross-Origin-Resource-Policy": "same-site",
+    "Cross-Origin-Resource-Policy": "XXsame-siteXX",
```

**#11** · Missing assertion

```diff
-    "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
+    "XXPermissions-PolicyXX": "geolocation=(), camera=(), microphone=()",
```

**#12** · Missing assertion

```diff
-    "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
+    "Permissions-Policy": "XXgeolocation=(), camera=(), microphone=()XX",
```

**#16** · Equivalent

```diff
-    @app.middleware("http")
+    @app.middleware("XXhttpXX")
```

**#21** · Message or log wording

```diff
-            logger.exception("Unhandled error %s on %s %s", reference, request.method, request.url.path)
+            logger.exception("XXUnhandled error %s on %s %sXX", reference, request.method, request.url.path)
```

### `trip_join_rate_limit`

**#1** · Missing assertion

```diff
-DEFAULT_MAX_ATTEMPTS = 5
+DEFAULT_MAX_ATTEMPTS = 6
```

**#2** · Missing assertion

```diff
-DEFAULT_MAX_ATTEMPTS = 5
+DEFAULT_MAX_ATTEMPTS = None
```

**#3** · Missing assertion

```diff
-DEFAULT_WINDOW_SECONDS = 60
+DEFAULT_WINDOW_SECONDS = 61
```

**#4** · Missing assertion

```diff
-DEFAULT_WINDOW_SECONDS = 60
+DEFAULT_WINDOW_SECONDS = None
```

**#7** · Message or log wording

```diff
-            raise ValueError("max_attempts must be at least 1")
+            raise ValueError("XXmax_attempts must be at least 1XX")
```

**#8** · Untested boundary

```diff
-        if window_seconds < 1:
+        if window_seconds <= 1:
```

**#9** · Untested boundary

```diff
-        if window_seconds < 1:
+        if window_seconds < 2:
```

**#10** · Message or log wording

```diff
-            raise ValueError("window_seconds must be at least 1")
+            raise ValueError("XXwindow_seconds must be at least 1XX")
```

**#25** · Missing assertion

```diff
-                remaining = self.window_seconds - (now - timestamps[0])
+                remaining = self.window_seconds + (now - timestamps[0])
```

**#29** · Untested boundary

```diff
-                return max(1, ceil(remaining))
+                return max(2, ceil(remaining))
```

### `ledger`

**#1** · Missing assertion

```diff
-        .join(User, TripMember.user_id == User.id)
+        .join(User, TripMember.user_id != User.id)
```

**#4** · Equivalent

```diff
-    if ledger_currency is None:
+    if ledger_currency is not None:
```

**#5** · Equivalent

```diff
-        ledger_currency = require_single_ledger_currency(db, trip_id)
+        ledger_currency = None
```

**#16** · Missing assertion

```diff
-            user_totals[exp.payer_id]["total_paid"] += exp.amount
+            user_totals[exp.payer_id]["total_paid"] = exp.amount
```

**#20** · Missing assertion

```diff
-                user_totals[s.user_id]["total_share"] += s.share_amount
+                user_totals[s.user_id]["total_share"] = s.share_amount
```

**#45** · Equivalent

```diff
-        if net > 0:
+        if net >= 0:
```

**#46** · Untested boundary

```diff
-        if net > 0:
+        if net > 1:
```

**#47** · Equivalent

```diff
-        elif net < 0:
+        elif net <= 0:
```

**#48** · Untested boundary

```diff
-        elif net < 0:
+        elif net < 1:
```

**#50** · Missing assertion

```diff
-            total_pending_debt += -net
+            total_pending_debt = -net
```

**#56** · Missing assertion

```diff
-    debtors.sort(key=lambda x: x[2], reverse=True)
+    debtors.sort(key=lambda x: x[2], reverse=False)
```

**#58** · Missing assertion

```diff
-    creditors.sort(key=lambda x: x[2], reverse=True)
+    creditors.sort(key=lambda x: None, reverse=True)
```

**#59** · Missing assertion

```diff
-    creditors.sort(key=lambda x: x[2], reverse=True)
+    creditors.sort(key=lambda x: x[2], reverse=False)
```

**#63** · Unbalanced ledger

```diff
-    while d_idx < len(debtors) and c_idx < len(creditors):
+    while d_idx <= len(debtors) and c_idx < len(creditors):
```

**#64** · Unbalanced ledger

```diff
-    while d_idx < len(debtors) and c_idx < len(creditors):
+    while d_idx < len(debtors) and c_idx <= len(creditors):
```

**#65** · Unbalanced ledger

```diff
-    while d_idx < len(debtors) and c_idx < len(creditors):
+    while d_idx < len(debtors) or c_idx < len(creditors):
```

**#71** · Equivalent

```diff
-        if amount > 0:
+        if amount >= 0:
```

**#72** · Untested boundary

```diff
-        if amount > 0:
+        if amount > 1:
```

**#78** · Missing assertion

```diff
-        debtor[2] -= amount
+        debtor[2] = amount
```

**#79** · Missing assertion

```diff
-        debtor[2] -= amount
+        debtor[2] += amount
```

**#81** · Missing assertion

```diff
-        creditor[2] -= amount
+        creditor[2] = amount
```

**#82** · Missing assertion

```diff
-        creditor[2] -= amount
+        creditor[2] += amount
```

**#86** · Missing assertion

```diff
-            d_idx += 1
+            d_idx = 1
```

**#87** · Missing assertion

```diff
-            d_idx += 1
+            d_idx -= 1
```

**#88** · Missing assertion

```diff
-            d_idx += 1
+            d_idx += 2
```

**#90** · Missing assertion

```diff
-        if creditor[2] == 0:
+        if creditor[2] != 0:
```

**#91** · Missing assertion

```diff
-        if creditor[2] == 0:
+        if creditor[2] == 1:
```

**#92** · Missing assertion

```diff
-            c_idx += 1
+            c_idx = 1
```

**#93** · Missing assertion

```diff
-            c_idx += 1
+            c_idx -= 1
```

**#94** · Missing assertion

```diff
-            c_idx += 1
+            c_idx += 2
```

**#98** · Needs PostgreSQL

```diff
-    trip, _ = get_trip_and_verify_membership(db, trip_id, current_user, for_update=True)
+    trip, _ = get_trip_and_verify_membership(db, trip_id, current_user, for_update=False)
```

**#102** · Message or log wording

```diff
-            detail="You cannot record a settlement payment to yourself.",
+            detail="XXYou cannot record a settlement payment to yourself.XX",
```

**#104** · Missing assertion

```diff
-            TripMember.user_id == settlement_data.payee_id,
+            TripMember.user_id != settlement_data.payee_id,
```

**#107** · Message or log wording

```diff
-            detail="The payee is not a member of this trip.",
+            detail="XXThe payee is not a member of this trip.XX",
```

**#112** · Missing assertion

```diff
-        trip_state.settled_at = datetime.now(timezone.utc)
+        trip_state.settled_at = None
```

**#113** · Missing assertion

```diff
-        all_members = db.query(TripMember).filter(TripMember.trip_id == trip_id).all()
+        all_members = db.query(TripMember).filter(TripMember.trip_id != trip_id).all()
```

**#115** · Missing assertion

```diff
-                    notification_type="trip_settled",
+                    notification_type="XXtrip_settledXX",
```

**#116** · Message or log wording

```diff
-                    message=f"All balances cleared for trip '{trip.title}'! Settlement is complete and trip is marked finished.",
+                    message=f"XXAll balances cleared for trip '{trip.title}'! Settlement is complete and trip is marked finished.XX",
```

**#117** · Missing assertion

```diff
-                notification_type="settlement_made",
+                notification_type="XXsettlement_madeXX",
```

**#118** · Message or log wording

```diff
-                message=f"{current_user.name} paid you {settlement.currency} {settlement.amount:.2f}. Pending trip balance remaining: {settlement.currency} {pending_balance:.2f}.",
+                message=f"XX{current_user.name} paid you {settlement.currency} {settlement.amount:.2f}. Pending trip balance remaining: {settlement.currency} {pending_balance:.2f}.XX",
```

**#141** · Missing assertion

```diff
-        is_host=(trip.host_id == current_user.id),
+        is_host=(trip.host_id != current_user.id),
```

**#142** · Needs PostgreSQL

```diff
-    trip, _ = get_trip_and_verify_membership(db, trip_id, current_user, for_update=True)
+    trip, _ = get_trip_and_verify_membership(db, trip_id, current_user, for_update=False)
```

**#144** · Message or log wording

```diff
-    require_trip_host(trip, current_user.id, detail="Only the trip host can send payment nudges to members.")
+    require_trip_host(trip, current_user.id, detail="XXOnly the trip host can send payment nudges to members.XX")
```

**#145** · Message or log wording

```diff
-    require_trip_not_ended(trip, detail="This trip has ended. Payment reminders are closed.")
+    require_trip_not_ended(trip, detail="XXThis trip has ended. Payment reminders are closed.XX")
```

**#149** · Untested boundary

```diff
-    if all_cleared or total_pending_debt == 0:
+    if all_cleared or total_pending_debt == 1:
```

**#150** · Unbalanced ledger

```diff
-    if all_cleared or total_pending_debt == 0:
+    if all_cleared and total_pending_debt == 0:
```

**#152** · Message or log wording

```diff
-            "message": "All balances are settled. No members have pending payments to nudge.",
+            "message": "XXAll balances are settled. No members have pending payments to nudge.XX",
```

**#155** · Missing assertion

```diff
-            "nudged_users": [],
+            "XXnudged_usersXX": [],
```

**#160** · Missing assertion

```diff
-            "message": "No members currently owe money. No nudges sent.",
+            "XXmessageXX": "No members currently owe money. No nudges sent.",
```

**#161** · Message or log wording

```diff
-            "message": "No members currently owe money. No nudges sent.",
+            "message": "XXNo members currently owe money. No nudges sent.XX",
```

**#162** · Missing assertion

```diff
-            "nudged_count": 0,
+            "XXnudged_countXX": 0,
```

**#163** · Missing assertion

```diff
-            "nudged_count": 0,
+            "nudged_count": 1,
```

**#164** · Missing assertion

```diff
-            "nudged_users": [],
+            "XXnudged_usersXX": [],
```

**#168** · Message or log wording

```diff
-                f"Reminder from trip host {current_user.name}: You have an outstanding balance "
+                f"XXReminder from trip host {current_user.name}: You have an outstanding balance XX"
```

**#169** · Message or log wording

```diff
-                f"of {ledger_currency} {debt_amount:.2f} for trip '{trip.title}'. Please settle your pending balance."
+                f"XXof {ledger_currency} {debt_amount:.2f} for trip '{trip.title}'. Please settle your pending balance.XX"
```

**#172** · Message or log wording

```diff
-        "message": f"Successfully sent payment nudges to {len(nudged_users)} member(s).",
+        "message": f"XXSuccessfully sent payment nudges to {len(nudged_users)} member(s).XX",
```

### `rate_limits`

**#1** · Needs PostgreSQL

```diff
-logger = logging.getLogger(__name__)
+logger = None
```

**#2** · Missing assertion

```diff
-@dataclass(frozen=True)
+@dataclass(frozen=False)
```

**#3** · Killed (mis-recorded)

```diff
-@dataclass(frozen=True)
```

**#5** · Missing assertion

```diff
-    "join": Limit(5, 60, "Too many trip join attempts. Please try again in {seconds} seconds."),
+    "join": Limit(6, 60, "Too many trip join attempts. Please try again in {seconds} seconds."),
```

**#6** · Missing assertion

```diff
-    "join": Limit(5, 60, "Too many trip join attempts. Please try again in {seconds} seconds."),
+    "join": Limit(5, 61, "Too many trip join attempts. Please try again in {seconds} seconds."),
```

**#7** · Message or log wording

```diff
-    "join": Limit(5, 60, "Too many trip join attempts. Please try again in {seconds} seconds."),
+    "join": Limit(5, 60, "XXToo many trip join attempts. Please try again in {seconds} seconds.XX"),
```

**#9** · Missing assertion

```diff
-    "upload": Limit(20, 600, "Too many file uploads. Please try again in {seconds} seconds."),
+    "upload": Limit(21, 600, "Too many file uploads. Please try again in {seconds} seconds."),
```

**#10** · Missing assertion

```diff
-    "upload": Limit(20, 600, "Too many file uploads. Please try again in {seconds} seconds."),
+    "upload": Limit(20, 601, "Too many file uploads. Please try again in {seconds} seconds."),
```

**#11** · Message or log wording

```diff
-    "upload": Limit(20, 600, "Too many file uploads. Please try again in {seconds} seconds."),
+    "upload": Limit(20, 600, "XXToo many file uploads. Please try again in {seconds} seconds.XX"),
```

**#13** · Missing assertion

```diff
-    "telemetry": Limit(30, 60, "Too many location updates. Please try again in {seconds} seconds."),
+    "telemetry": Limit(31, 60, "Too many location updates. Please try again in {seconds} seconds."),
```

**#14** · Missing assertion

```diff
-    "telemetry": Limit(30, 60, "Too many location updates. Please try again in {seconds} seconds."),
+    "telemetry": Limit(30, 61, "Too many location updates. Please try again in {seconds} seconds."),
```

**#15** · Message or log wording

```diff
-    "telemetry": Limit(30, 60, "Too many location updates. Please try again in {seconds} seconds."),
+    "telemetry": Limit(30, 60, "XXToo many location updates. Please try again in {seconds} seconds.XX"),
```

**#18** · Missing assertion

```diff
-    "geocode": Limit(30, 60, "Too many place searches. Please try again in {seconds} seconds."),
+    "geocode": Limit(30, 61, "Too many place searches. Please try again in {seconds} seconds."),
```

**#19** · Message or log wording

```diff
-    "geocode": Limit(30, 60, "Too many place searches. Please try again in {seconds} seconds."),
+    "geocode": Limit(30, 60, "XXToo many place searches. Please try again in {seconds} seconds.XX"),
```

**#21** · Missing assertion

```diff
-    "sos": Limit(5, 600, "Too many SOS alerts in a short time. Please call local emergency services if you need help."),
+    "sos": Limit(6, 600, "Too many SOS alerts in a short time. Please call local emergency services if you need help."),
```

**#22** · Missing assertion

```diff
-    "sos": Limit(5, 600, "Too many SOS alerts in a short time. Please call local emergency services if you need help."),
+    "sos": Limit(5, 601, "Too many SOS alerts in a short time. Please call local emergency services if you need help."),
```

**#23** · Message or log wording

```diff
-    "sos": Limit(5, 600, "Too many SOS alerts in a short time. Please call local emergency services if you need help."),
+    "sos": Limit(5, 600, "XXToo many SOS alerts in a short time. Please call local emergency services if you need help.XX"),
```

**#24** · Killed (mis-recorded)

```diff
-LIMITS = {
-    "join": Limit(5, 60, "Too many trip join attempts. Please try again in {seconds} seconds."),
-    "upload": Limit(20, 600, "Too many file uploads. Please try again in {seconds} seconds."),
-    "telemetry": Limit(30, 60, "Too many location updates. Please try again in {seconds} seconds."),
-    "geocode": Limit(30, 60, "Too many place searches. Please try again in {seconds} seconds."),
-    "sos": Limit(5, 600, "Too many SOS alerts in a short time. Please call local emergency services if you need help."),
-}
+LIMITS = None
```

**#33** · Equivalent

```diff
-        window_start = int(now // window) * window
+        window_start = int(now / window) * window
```

**#43** · Needs PostgreSQL

```diff
-                "scope": scope, "subject": subject, "window_start": window_start - window,
+                "scope": scope, "subject": subject, "window_start": window_start + window,
```

**#47** · Needs PostgreSQL

```diff
-        overlap = 1 - (now - window_start) / window
+        overlap = 2 - (now - window_start) / window
```

**#48** · Needs PostgreSQL

```diff
-        overlap = 1 - (now - window_start) / window
+        overlap = 1 + (now - window_start) / window
```

**#49** · Needs PostgreSQL

```diff
-        overlap = 1 - (now - window_start) / window
+        overlap = 1 - (now + window_start) / window
```

**#50** · Needs PostgreSQL

```diff
-        overlap = 1 - (now - window_start) / window
+        overlap = 1 - (now - window_start) * window
```

**#52** · Needs PostgreSQL

```diff
-        if previous * overlap + current > limit.max_hits:
+        if previous / overlap + current > limit.max_hits:
```

**#55** · Needs PostgreSQL

```diff
-            return max(1, ceil(window_start + window - now))
+            return max(2, ceil(window_start + window - now))
```

**#56** · Needs PostgreSQL

```diff
-            return max(1, ceil(window_start + window - now))
+            return max(1, ceil(window_start - window - now))
```

**#57** · Needs PostgreSQL

```diff
-            return max(1, ceil(window_start + window - now))
+            return max(1, ceil(window_start + window + now))
```

**#58** · Equivalent

```diff
-_shared: SharedRateLimiter | None = None
+_shared: SharedRateLimiter & None = None
```

**#59** · Needs PostgreSQL

```diff
-_shared: SharedRateLimiter | None = None
+_shared: SharedRateLimiter | None = ""
```

**#60** · Missing assertion

```diff
-    if engine.dialect.name != "postgresql":
+    if engine.dialect.name == "postgresql":
```

**#61** · Missing assertion

```diff
-    if engine.dialect.name != "postgresql":
+    if engine.dialect.name != "XXpostgresqlXX":
```

**#62** · Needs PostgreSQL

```diff
-    if _shared is None or _shared.engine is not engine:
+    if _shared is not None or _shared.engine is not engine:
```

**#63** · Needs PostgreSQL

```diff
-    if _shared is None or _shared.engine is not engine:
+    if _shared is None or _shared.engine is  engine:
```

**#64** · Needs PostgreSQL

```diff
-    if _shared is None or _shared.engine is not engine:
+    if _shared is None and _shared.engine is not engine:
```

**#65** · Needs PostgreSQL

```diff
-        _shared = SharedRateLimiter(engine)
+        _shared = None
```

**#67** · Equivalent

```diff
-    retry_after = None
+    retry_after = ""
```

**#68** · Needs PostgreSQL

```diff
-    shared = _shared_limiter()
+    shared = None
```

**#69** · Missing assertion

```diff
-    if shared is not None:
+    if shared is  None:
```

**#70** · Needs PostgreSQL

```diff
-            retry_after = shared.consume(scope, str(user_id))
+            retry_after = None
```

**#71** · Needs PostgreSQL

```diff
-            logger.error("Shared rate limiter unavailable (%s); using in-process limits.", type(exc).__name__)
+            logger.error("XXShared rate limiter unavailable (%s); using in-process limits.XX", type(exc).__name__)
```

**#72** · Needs PostgreSQL

```diff
-            retry_after = _local[scope].consume(str(user_id))
+            retry_after = None
```

**#75** · Missing assertion

```diff
-            headers={"Retry-After": str(retry_after)},
+            headers={"XXRetry-AfterXX": str(retry_after)},
```

**#78** · Missing assertion

```diff
-    cutoff = int((now or time()) - 2 * max(limit.window_seconds for limit in LIMITS.values()))
+    cutoff = int((now or time()) - 3 * max(limit.window_seconds for limit in LIMITS.values()))
```

**#79** · Missing assertion

```diff
-    cutoff = int((now or time()) - 2 * max(limit.window_seconds for limit in LIMITS.values()))
+    cutoff = int((now or time()) - 2 / max(limit.window_seconds for limit in LIMITS.values()))
```

**#84** · Missing assertion

```diff
-    return result.rowcount or 0
+    return result.rowcount or 1
```
