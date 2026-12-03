"""Non-functional test: API response time, throughput, rate limiting and security headers.

Runs against the isolated test backend (backend/scripts/e2e_server.py), which uses a
throwaway SQLite database and accepts only locally signed test tokens. It never touches
Supabase or production.

    cd backend
    python -m scripts.e2e_server --db /tmp/nfr/nfr.db --port 8011 &
    python ../docs/new/testing-artifacts/nfr_load_test.py --api http://127.0.0.1:8011

Writes a JSON report to stdout.
"""
import argparse
import asyncio
import base64
import hashlib
import hmac
import json
import statistics
import time

import httpx

SECRET = b"e2e-only-secret-key-0123456789abcdef-not-for-production"


def b64(data) -> str:
    raw = data if isinstance(data, bytes) else json.dumps(data, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def token(email: str) -> str:
    head = b64({"alg": "HS256", "typ": "JWT"})
    body = b64({"sub": email, "email": email, "exp": int(time.time()) + 3600,
                "user_metadata": {"name": email.split("@")[0].title()}})
    sig = hmac.new(SECRET, f"{head}.{body}".encode(), hashlib.sha256).digest()
    return f"{head}.{body}.{b64(sig)}"


def auth(email: str) -> dict:
    return {"Authorization": f"Bearer {token(email)}"}


def summarize(name: str, durations: list[float], statuses: list[int], wall: float) -> dict:
    ms = sorted(d * 1000 for d in durations)
    pick = lambda q: round(ms[min(len(ms) - 1, int(q * len(ms)))], 1)
    ok = sum(1 for s in statuses if s < 400)
    return {
        "scenario": name, "requests": len(ms), "success_rate_pct": round(100 * ok / len(ms), 1),
        "p50_ms": pick(0.50), "p95_ms": pick(0.95), "p99_ms": pick(0.99),
        "mean_ms": round(statistics.mean(ms), 1), "throughput_rps": round(len(ms) / wall, 1),
    }


async def load(client, name, make_request, total, concurrency):
    durations, statuses, sem = [], [], asyncio.Semaphore(concurrency)

    async def one(i):
        async with sem:
            start = time.perf_counter()
            response = await make_request(i)
            durations.append(time.perf_counter() - start)
            statuses.append(response.status_code)

    wall_start = time.perf_counter()
    await asyncio.gather(*(one(i) for i in range(total)))
    return summarize(name, durations, statuses, time.perf_counter() - wall_start)


async def main(api: str, members: int, concurrency: int) -> dict:
    users = [f"nfr{i}@example.test" for i in range(members)]
    async with httpx.AsyncClient(base_url=api, timeout=30) as c:
        for email in users:
            (await c.get("/auth/me", headers=auth(email))).raise_for_status()
        start, end = time.strftime("%Y-%m-%d"), time.strftime("%Y-%m-%d", time.gmtime(time.time() + 3 * 86400))
        trip = (await c.post("/trips/", headers=auth(users[0]), json={
            "title": "NFR convoy", "destination": "Goa, India", "start_date": start, "end_date": end})).json()
        for email in users[1:]:
            (await c.post("/trips/join", headers=auth(email), json={"trip_code": trip["trip_code"]})).raise_for_status()
        tid = trip["id"]
        me = [(await c.get("/auth/me", headers=auth(e))).json()["id"] for e in users]
        for i in range(40):  # realistic ledger size for the dashboard scenario
            (await c.post(f"/trips/{tid}/expenses", headers=auth(users[i % members]), json={
                "title": f"Expense {i}", "amount": "120.00", "currency": "INR", "category": "Food",
                "payer_id": me[i % members], "split_type": "equal", "member_ids": me})).raise_for_status()

        u = lambda i: auth(users[i % members])
        results = [
            await load(c, "GET /trips/ (my trips)", lambda i: c.get("/trips/", headers=u(i)), 400, concurrency),
            await load(c, "GET /trips/{id} (trip details)", lambda i: c.get(f"/trips/{tid}", headers=u(i)), 400, concurrency),
            await load(c, "POST /trips/{id}/telemetry (GPS ping)", lambda i: c.post(
                f"/trips/{tid}/telemetry", headers=u(i),
                json={"latitude": 15.49 + i * 1e-4, "longitude": 73.82, "speed_kmh": 52}), members * 20, concurrency),
            await load(c, "GET /trips/{id}/convoy/locations", lambda i: c.get(f"/trips/{tid}/convoy/locations", headers=u(i)), 400, concurrency),
            await load(c, "GET /trips/{id}/expenses/dashboard (40 expenses)", lambda i: c.get(f"/trips/{tid}/expenses/dashboard", headers=u(i)), 200, concurrency),
            await load(c, "POST /trips/{id}/collaboration/chat", lambda i: c.post(
                f"/trips/{tid}/collaboration/chat", headers=u(i), json={"body": f"message {i}"}), 200, concurrency),
        ]

        # Rate limiting: one member sends 35 GPS pings in a minute (limit is 30).
        limiter = users[-1]
        codes = [(await c.post(f"/trips/{tid}/telemetry", headers=auth(limiter),
                               json={"latitude": 15.5, "longitude": 73.8, "speed_kmh": 40})).status_code for _ in range(35)]
        # This member already sent 20 pings in the load scenario, so 10 more are allowed.
        rate_limit = {"pings_sent": 35, "accepted": codes.count(201) + codes.count(200), "rejected_429": codes.count(429),
                      "retry_after_header": "retry-after" in {k.lower() for k in (await c.post(
                          f"/trips/{tid}/telemetry", headers=auth(limiter),
                          json={"latitude": 15.5, "longitude": 73.8, "speed_kmh": 40})).headers}}

        # Access control and security headers.
        outsider = "outsider@example.test"
        await c.get("/auth/me", headers=auth(outsider))
        access = {
            "no_token": (await c.get(f"/trips/{tid}")).status_code,
            "tampered_token": (await c.get(f"/trips/{tid}", headers={"Authorization": "Bearer " + token(users[0])[:-4] + "abcd"})).status_code,
            "outsider_trip": (await c.get(f"/trips/{tid}", headers=auth(outsider))).status_code,
            "outsider_locations": (await c.get(f"/trips/{tid}/convoy/locations", headers=auth(outsider))).status_code,
            "outsider_sos": (await c.post(f"/trips/{tid}/sos", headers=auth(outsider), json={"latitude": 1, "longitude": 1})).status_code,
        }
        headers = dict((await c.get("/health")).headers)
        wanted = ["x-content-type-options", "x-frame-options", "referrer-policy", "permissions-policy",
                  "content-security-policy", "cross-origin-opener-policy"]
        security_headers = {h: headers.get(h, "MISSING") for h in wanted}
    return {"members": members, "concurrency": concurrency, "scenarios": results,
            "rate_limit": rate_limit, "access_control": access, "security_headers": security_headers}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--api", default="http://127.0.0.1:8011")
    parser.add_argument("--members", type=int, default=20)
    parser.add_argument("--concurrency", type=int, default=20)
    args = parser.parse_args()
    print(json.dumps(asyncio.run(main(args.api, args.members, args.concurrency)), indent=2))
