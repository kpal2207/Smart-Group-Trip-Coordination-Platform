"""Black-box system tests: equivalence classes and boundary values over the HTTP API.

The tests know only the requirements (01_SRS), not the code. They run against the
isolated test backend (backend/scripts/e2e_server.py: throwaway SQLite, locally
signed test tokens), never against Supabase or production.

    cd backend
    python -m scripts.e2e_server --db /tmp/bb/bb.db --port 8012 &
    python ../docs/new/testing-artifacts/blackbox_system_test.py --api http://127.0.0.1:8012

Prints a Markdown table of results and exits non-zero if any case fails.
"""
import argparse
import base64
import hashlib
import hmac
import json
import sys
import time
from datetime import date, timedelta

import httpx

SECRET = b"e2e-only-secret-key-0123456789abcdef-not-for-production"


def token(email: str) -> str:
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d, separators=(",", ":")).encode()).rstrip(b"=").decode()
    head, body = enc({"alg": "HS256", "typ": "JWT"}), enc({"sub": email, "email": email, "exp": int(time.time()) + 3600,
                                                         "user_metadata": {"name": email.split("@")[0].title()}})
    sig = base64.urlsafe_b64encode(hmac.new(SECRET, f"{head}.{body}".encode(), hashlib.sha256).digest()).rstrip(b"=").decode()
    return f"{head}.{body}.{sig}"


H = lambda email: {"Authorization": f"Bearer {token(email)}"}
results = []


def case(cid, req, technique, input_desc, expected, actual_resp):
    actual = actual_resp.status_code
    ok = actual in expected if isinstance(expected, tuple) else actual == expected
    exp = " or ".join(map(str, expected)) if isinstance(expected, tuple) else str(expected)
    results.append((cid, req, technique, input_desc, exp, str(actual), "Pass" if ok else "FAIL"))


def main(api: str) -> int:
    today = date.today()
    d = lambda n: (today + timedelta(days=n)).isoformat()
    host, member, outsider = "bb-host@example.test", "bb-member@example.test", "bb-outsider@example.test"
    with httpx.Client(base_url=api, timeout=30) as c:
        for u in (host, member, outsider):
            c.get("/auth/me", headers=H(u)).raise_for_status()
        trip = lambda **kw: c.post("/trips/", headers=H(host), json={"title": "Goa", "destination": "Goa", "start_date": d(0), "end_date": d(3), **kw})

        # Trips (FR-8)
        case("ST-1", "FR-8", "EP valid", "title 'Goa', end after start", 201, trip())
        case("ST-2", "FR-8", "BVA min-1", "title '' (empty)", 422, trip(title=""))
        case("ST-3", "FR-8", "BVA max", "title 200 characters", 201, trip(title="x" * 200))
        case("ST-4", "FR-8", "BVA max+1", "title 201 characters", 422, trip(title="x" * 201))
        case("ST-5", "FR-8", "BVA", "end date = start date (1-day trip)", 201, trip(end_date=d(0)))
        case("ST-6", "FR-8", "BVA", "end date = start date − 1", 422, trip(end_date=d(-1)))

        t = trip().json(); tid, code = t["id"], t["trip_code"]
        # Joining (FR-10, FR-12)
        case("ST-7", "FR-10", "EP valid", "correct join code", (200, 201), c.post("/trips/join", headers=H(member), json={"trip_code": code}))
        case("ST-8", "FR-10", "EP invalid", "unknown code 'ZZZZZZZZ'", 404, c.post("/trips/join", headers=H(outsider), json={"trip_code": "ZZZZZZZZ"}))
        case("ST-9", "FR-12", "EP invalid", "outsider opens the trip", 404, c.get(f"/trips/{tid}", headers=H(outsider)))
        case("ST-10", "NFR-5", "EP invalid", "no token", 401, c.get(f"/trips/{tid}"))
        case("ST-11", "NFR-5", "EP invalid", "token with altered signature", 401, c.get(f"/trips/{tid}", headers={"Authorization": "Bearer " + token(host)[:-3] + "AAA"}))
        case("ST-12", "BR-3", "EP invalid", "member tries to end the trip", 403, c.post(f"/trips/{tid}/end", headers=H(member)))
        for _ in range(4):
            c.post("/trips/join", headers=H(outsider), json={"trip_code": "YYYYYYYY"})
        case("ST-13", "FR-10", "BVA max+1", "6th join attempt within 60 s", 429, c.post("/trips/join", headers=H(outsider), json={"trip_code": "YYYYYYYY"}))

        me = {u: c.get("/auth/me", headers=H(u)).json()["id"] for u in (host, member)}
        exp = lambda **kw: c.post(f"/trips/{tid}/expenses", headers=H(host), json={
            "title": "Fuel", "amount": "100.00", "currency": "INR", "category": "Transport", "payer_id": me[host],
            "split_type": "equal", "member_ids": [me[host], me[member]], **kw})
        # Expenses (FR-28, FR-29)
        case("ST-14", "FR-28", "BVA min", "amount 0.01", 201, exp(amount="0.01"))
        case("ST-15", "FR-28", "BVA min-1", "amount 0.00", 422, exp(amount="0.00"))
        case("ST-16", "FR-28", "EP invalid", "amount −5", 422, exp(amount="-5"))
        case("ST-17", "FR-28", "EP invalid", "currency 'RS' (2 letters)", 422, exp(currency="RS"))
        case("ST-18", "FR-29", "EP invalid", "currency USD after the ledger is INR", (400, 409, 422), exp(currency="USD"))
        pct = lambda a, b: exp(split_type="percentage", member_ids=[], percentage_splits=[{"user_id": me[host], "percentage": a}, {"user_id": me[member], "percentage": b}])
        case("ST-19", "FR-28", "BVA", "percentages 50 + 50 = 100", 201, pct(50, 50))
        case("ST-20", "FR-28", "BVA max-1", "percentages 50 + 49.99 = 99.99", (400, 422), pct(50, 49.99))
        cust = lambda a, b: exp(split_type="custom", member_ids=[], custom_splits=[{"user_id": me[host], "share_amount": a}, {"user_id": me[member], "share_amount": b}])
        case("ST-21", "FR-28", "EP valid", "custom 60 + 40 = 100", 201, cust("60.00", "40.00"))
        case("ST-22", "FR-28", "BVA", "custom 60 + 40.01 ≠ 100", (400, 422), cust("60.00", "40.01"))

        ping = lambda **kw: c.post(f"/trips/{tid}/telemetry", headers=H(member), json={"latitude": 15.5, "longitude": 73.8, "speed_kmh": 40, **kw})
        # Telemetry (FR-41, DR-1)
        case("ST-23", "DR-1", "BVA max", "latitude 90", 201, ping(latitude=90))
        case("ST-24", "DR-1", "BVA max+", "latitude 90.0001", 422, ping(latitude=90.0001))
        case("ST-25", "DR-1", "BVA min", "longitude −180", 201, ping(longitude=-180))
        case("ST-26", "DR-1", "BVA min−", "longitude −180.1", 422, ping(longitude=-180.1))
        case("ST-27", "DR-1", "BVA min−", "speed −0.1 km/h", 422, ping(speed_kmh=-0.1))
        case("ST-28", "DR-1", "BVA max", "heading 360", 201, ping(heading=360))
        case("ST-29", "DR-1", "BVA max+", "heading 360.5", 422, ping(heading=360.5))
        case("ST-30", "NFR-6", "EP invalid", "outsider reads convoy locations", (403, 404), c.get(f"/trips/{tid}/convoy/locations", headers=H(outsider)))

        chat = lambda body: c.post(f"/trips/{tid}/collaboration/chat", headers=H(member), json={"body": body})
        # Collaboration (FR-35, FR-37)
        case("ST-31", "FR-35", "BVA min", "chat message 1 character", 201, chat("a"))
        case("ST-32", "FR-35", "BVA max", "chat message 1000 characters", 201, chat("a" * 1000))
        case("ST-33", "FR-35", "BVA max+1", "chat message 1001 characters", 422, chat("a" * 1001))
        case("ST-34", "FR-35", "EP invalid", "chat message of spaces only", 422, chat("   "))
        poll = lambda n, who=host: c.post(f"/trips/{tid}/collaboration/polls", headers=H(who), json={"question": "Lunch?", "options": [f"Option {i}" for i in range(n)]})
        case("ST-35", "FR-37", "BVA min-1", "poll with 1 option", 422, poll(1))
        case("ST-36", "FR-37", "BVA min", "poll with 2 options", 201, poll(2))
        case("ST-37", "FR-37", "BVA max", "poll with 8 options", 201, poll(8))
        case("ST-38", "FR-37", "BVA max+1", "poll with 9 options", 422, poll(9))
        case("ST-39", "BR-3", "EP invalid", "member creates a poll", 403, poll(2, member))

        up = lambda name, data: c.post(f"/trips/{tid}/files", params={"filename": name}, headers={**H(member), "Content-Type": "application/octet-stream"}, content=data)
        pdf = b"%PDF-1.7\n"
        # Files (FR-39)
        case("ST-40", "FR-39", "EP valid", "ticket.pdf with PDF content", 201, up("ticket.pdf", pdf + b"x" * 100))
        case("ST-41", "FR-39", "BVA max", "PDF of exactly 5 MiB", 201, up("big.pdf", pdf + b"x" * (5 * 1024 * 1024 - len(pdf))))
        case("ST-42", "FR-39", "BVA max+1", "PDF of 5 MiB + 1 byte", (413,), up("big2.pdf", pdf + b"x" * (5 * 1024 * 1024 - len(pdf) + 1)))
        case("ST-43", "FR-39", "EP invalid", "setup.exe", 422, up("setup.exe", b"MZ\x90\x00"))
        case("ST-44", "FR-39", "EP invalid", "photo.png containing HTML", 422, up("photo.png", b"<html><script>alert(1)</script>"))

        sos = lambda who=member: c.post(f"/trips/{tid}/sos", headers=H(who), json={"latitude": 15.5, "longitude": 73.8, "message": "Flat tyre"})
        # SOS (FR-49, FR-50, FR-52)
        case("ST-45", "FR-49", "EP invalid", "outsider sends SOS", (403, 404), sos(outsider))
        first = sos()
        case("ST-46", "FR-49", "EP valid", "member sends SOS", 201, first)
        sid = first.json()["id"]
        case("ST-47", "FR-50", "EP invalid", "member acknowledges (not host)", 403, c.post(f"/trips/{tid}/sos/{sid}/acknowledge", headers=H(member)))
        case("ST-48", "FR-50", "EP valid", "host resolves", 200, c.post(f"/trips/{tid}/sos/{sid}/resolve", headers=H(host)))
        case("ST-49", "FR-50", "State", "host resolves the same alert again", 409, c.post(f"/trips/{tid}/sos/{sid}/resolve", headers=H(host)))
        for _ in range(3):
            sos()
        case("ST-50", "FR-52", "BVA max", "5th SOS within 10 minutes", 201, sos())
        case("ST-51", "FR-52", "BVA max+1", "6th SOS within 10 minutes", 429, sos())

        # Trip lifecycle (FR-16, BR-4)
        case("ST-52", "FR-16", "EP valid", "host ends the trip", 200, c.post(f"/trips/{tid}/end", headers=H(host)))
        case("ST-53", "BR-4", "State", "expense on ended trip", 409, exp())
        case("ST-54", "FR-46", "State", "GPS ping on ended trip", 409, ping())
        case("ST-55", "BR-4", "State", "settlement on ended trip still allowed", 201, c.post(f"/trips/{tid}/settlements", headers=H(member), json={"payee_id": me[host], "amount": "10.00"}))

    print("| ID | Req. | Technique | Input | Expected | Actual | Result |\n|---|---|---|---|---|---|---|")
    for r in results:
        print("| " + " | ".join(r) + " |")
    failed = [r for r in results if r[-1] != "Pass"]
    print(f"\n{len(results) - len(failed)} of {len(results)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--api", default="http://127.0.0.1:8012")
    sys.exit(main(parser.parse_args().api))
