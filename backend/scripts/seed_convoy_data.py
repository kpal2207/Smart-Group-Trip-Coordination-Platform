"""Seed a Goa road-trip demo for ConvoySync.

Run from the backend directory:
    python -m scripts.seed_convoy_data
    python -m scripts.seed_convoy_data --db-url sqlite:///./dev.db
    python -m scripts.seed_convoy_data --allow-remote
    python -m scripts.seed_convoy_data --reset --allow-remote --confirm-trip-code GOASP2DM

The script creates/updates four application users, one demo trip, their four
memberships, bookings, transport, checklists, collaboration, and demo GPS pings.
It does NOT create Supabase Auth
identities. Users are application records associated by email when an
authenticated Supabase user reaches the backend.

Normal reruns replace the original Sprint 2 seed pings and preserve other GPS history.
Demo bookings, checklist items, and collaboration records are added once.
Use --reset to clear ALL telemetry for the demo trip, including manual GPS pings.

Safety: SQLite is allowed locally. Remote PostgreSQL requires --allow-remote
and must identify the designated Supabase project. Reset additionally requires
--confirm-trip-code GOASP2DM.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from datetime import datetime, time as local_time, timedelta, timezone
from pathlib import Path

# Make `app` importable when invoked as `python -m scripts.seed_convoy_data`
_backend_dir = Path(__file__).resolve().parent.parent
if str(_backend_dir) not in sys.path:
    sys.path.insert(0, str(_backend_dir))

from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

# App database/models are loaded lazily so an explicit SQLite URL can be
# applied to the environment before app.database initializes project settings.


TRIP_CODE = "GOASP2DM"

SEED_USERS = [
    {
        "name": "Mrunali Rathod",
        "email": "mrunali@convoysync.dev",
        "password_hash": "supabase_managed",
    },
    {
        "name": "Kanika Pal",
        "email": "kanika@convoysync.dev",
        "password_hash": "supabase_managed",
    },
    {
        "name": "Manthan Kanetiya",
        "email": "manthan@convoysync.dev",
        "password_hash": "supabase_managed",
    },
    {
        "name": "Rahul Sharma",
        "email": "rahul@convoysync.dev",
        "password_hash": "supabase_managed",
    },
]

SEED_TRIP = {
    "title": "Goa Coastal Weekend",
    "description": (
        "A three-day convoy trip based in Panjim, with a Fontainhas walk, "
        "a Divar Island ferry outing, and a beach morning before the return drive."
    ),
    "destination": "Panjim, Goa",
    "trip_code": TRIP_CODE,
}

# (user_index, latitude, longitude, speed_kmh, heading, ghost_mode, minutes_ago)
SEED_PINGS = [
    (0, 15.5142, 73.8396, 38.0, 205.0, False, 0),
    (0, 15.5233, 73.8427, 44.0, 198.0, False, 3),
    (1, 15.5224, 73.8441, 41.0, 207.0, False, 0),
    (2, 15.5351, 73.8467, 37.0, 201.0, True, 0),
    (3, 15.5519, 73.8571, 0.0, None, False, 360),
]

LEGACY_PINGS = [
    (0, 21.1702, 72.8311, 85.0, 210.5, False),
    (0, 21.1690, 72.8295, 82.0, 210.0, False),
    (1, 21.1550, 72.8200, 90.0, 212.0, False),
    (2, 21.1400, 72.8100, 70.0, 215.0, True),
    (3, 21.0900, 72.7800, 0.0, None, False),
]

MEMBER_ROLE_NAMES = ["host", "member", "member", "member"]


def _get_or_create_user(db, user_data: dict):
    """Find the application user by email, or create its local DB record.

    Existing password hashes are deliberately preserved. New rows use the
    marker already used by the backend for Supabase-managed authentication.
    """
    user = db.query(User).filter(User.email == user_data["email"]).first()

    if user is None:
        user = User(**user_data)
        db.add(user)
        db.flush()
    else:
        user.name = user_data["name"]

    return user


def _get_or_create_trip(db, trip_data: dict, host_id: int, today):
    """Find the demo trip by its stable trip code, or create it."""
    trip = db.query(Trip).filter(Trip.trip_code == TRIP_CODE).first()

    if trip is None:
        trip = Trip(host_id=host_id, **trip_data, start_date=today, end_date=today + timedelta(days=2))
        db.add(trip)
        db.flush()
    else:
        # Keep the dedicated demo trip aligned with this script's seed data.
        if trip.title == "Ahmedabad → Goa Highway Sprint" or trip.end_date < today:
            trip.start_date = today
            trip.end_date = today + timedelta(days=2)
            trip.trip_status = "active"
        trip.host_id = host_id
        for field, value in trip_data.items():
            setattr(trip, field, value)

    if trip.meeting_point_lat is None and trip.meeting_point_lng is None:
        trip.meeting_point_name = "Panjim waterfront"
        trip.meeting_point_lat = 15.5018
        trip.meeting_point_lng = 73.8280

    return trip


def _ensure_membership(db, trip_id: int, user_id: int, role):
    """Ensure exactly one membership for this trip/user pair."""
    membership = (
        db.query(TripMember)
        .filter(
            TripMember.trip_id == trip_id,
            TripMember.user_id == user_id,
        )
        .first()
    )

    if membership is None:
        membership = TripMember(
            trip_id=trip_id,
            user_id=user_id,
            role=role,
        )
        db.add(membership)
        db.flush()
    else:
        membership.role = role

    return membership


def _ensure_demo_row(db, model, identity, **fields):
    row = db.query(model).filter_by(**identity).first()
    if row is None:
        row = model(**identity, **fields)
        db.add(row)
    return row


def _seed_trip_content(db, trip, users, now):
    from app.models import TripBooking, TripChecklistItem, TripPoll, TripPollVote, TripPost, TripTransport

    first = trip.start_date
    second = first + timedelta(days=1)
    trip_key = {"trip_id": trip.id}
    bookings = [
        ("Panjim heritage guesthouse", "lodging", "confirmed", first, trip.end_date, local_time(14), "DEMO-GOA-STAY"),
        ("Fontainhas guided walk", "activity", "confirmed", first, None, local_time(16), "DEMO-GOA-WALK"),
        ("Old Goa ferry-side parking", "parking", "planned", second, None, local_time(9), None),
        ("Miramar beach breakfast", "activity", "planned", trip.end_date, None, local_time(9, 30), None),
    ]
    for title, category, status, start, end, at, confirmation in bookings:
        row = _ensure_demo_row(db, TripBooking, {**trip_key, "title": title},
                               category=category, status=status, start_date=start,
                               end_date=end, local_time=at, confirmation=confirmation)
        row.start_date, row.end_date = start, end

    zone = "Asia/Kolkata"
    ferry = _ensure_demo_row(db, TripTransport, {**trip_key, "title": "Old Goa to Divar ferry"},
                            category="ferry", departure=datetime.combine(second, local_time(10)),
                            arrival=datetime.combine(second, local_time(10, 15)),
                            departure_zone=zone, arrival_zone=zone,
                            departure_place="Old Goa ferry ramp", arrival_place="Divar Island ferry ramp")
    ferry.departure = datetime.combine(second, local_time(10))
    ferry.arrival = datetime.combine(second, local_time(10, 15))

    checklist = [
        ("packing", "Refillable water bottles", 0, 4, True),
        ("packing", "Power banks and charging cables", 1, 2, False),
        ("packing", "First-aid kit", 2, 1, True),
        ("packing", "Rain jackets", 3, 4, False),
        ("task", "Share the pickup order with both cars", 0, None, True),
        ("task", "Check the Divar ferry schedule", 1, None, False),
        ("task", "Download the offline maps", 2, None, True),
        ("task", "Check beach parking before departure", 3, None, False),
    ]
    for kind, title, owner, quantity, completed in checklist:
        due = second if kind == "task" else None
        row = _ensure_demo_row(db, TripChecklistItem, {**trip_key, "kind": kind, "title": title},
                               assignee_id=users[owner].id, quantity=quantity, due_date=due, completed=completed)
        row.due_date = due

    posts = [
        ("note", 0, "Arrival and check-in", "Meet on the Panjim waterfront, then check in before the Fontainhas walk.", None),
        ("note", 1, "Divar day plan", "Park near the ferry, share the crossing time in chat, and bring water.", None),
        ("note", 2, "Goa Tourism guide", None, "https://goatourism.gov.in/"),
        ("note", 3, "Panjim on OpenStreetMap", None, "https://www.openstreetmap.org/#map=14/15.492/73.818"),
        ("chat", 0, None, "Car 1 will meet everyone at the Panjim waterfront.", None),
        ("chat", 1, None, "Power banks are packed. I’ll check the ferry schedule before we leave.", None),
        ("chat", 2, None, "Offline maps are downloaded on both phones.", None),
        ("chat", 3, None, "I added Miramar breakfast to the poll. Vote before tonight!", None),
    ]
    for index, (kind, owner, title, body, url) in enumerate(posts):
        identity = {**trip_key, "kind": kind, "author_id": users[owner].id}
        if title:
            identity["title"] = title
        else:
            identity["body"] = body
        payload = {"url": url, "created_at": now - timedelta(minutes=len(posts) - index)}
        if title:
            payload["body"] = body
        _ensure_demo_row(db, TripPost, identity, **payload)

    polls = [
        ("Where should we stop for the last morning?", ["Miramar breakfast", "Dona Paula viewpoint", "Panjim market"],
         False, [0, 0, 1, 2]),
        ("Where should the cars meet in Panjim?", ["Waterfront", "Guesthouse"],
         True, [0, 0, 0, 1]),
    ]
    for question, options, closed, votes in polls:
        poll = _ensure_demo_row(db, TripPoll, {**trip_key, "question": question}, options=options, closed=closed)
        db.flush()
        for user, option in zip(users, votes):
            if option < len(poll.options):
                _ensure_demo_row(db, TripPollVote, {"poll_id": poll.id, "user_id": user.id}, option_index=option)

    return {"bookings": len(bookings), "transports": 1, "checklist_items": len(checklist),
            "collaboration_posts": len(posts), "polls": len(polls)}


def _safe_database_label(target_url) -> str:
    """Render a database URL without exposing its password."""
    try:
        return make_url(str(target_url)).render_as_string(hide_password=True)
    except Exception:
        return "<configured database>"



# Project reference supplied for the designated Supabase database.
SUPABASE_PROJECT_REF = "tdkvmhnqfeyewbwuwdvg"


def _validate_seed_target(target_url: str, allow_remote: bool = False) -> None:
    """Allow local SQLite by default; gate remote writes to the designated project."""
    parsed = make_url(str(target_url))
    driver = parsed.drivername.lower()

    if driver.startswith("sqlite"):
        return

    if not (driver.startswith("postgresql") or driver.startswith("postgres")):
        raise RuntimeError("Seeding blocked: only SQLite and the designated Supabase PostgreSQL target are supported.")

    if not allow_remote:
        raise RuntimeError(
            "Remote database writes are disabled by default. "
            "Pass --allow-remote to authorize the designated Supabase project."
        )

    host = (parsed.host or "").lower().rstrip(".")
    username = parsed.username or ""

    # Supabase direct connections encode the project in the hostname.
    direct_project_match = (
        host == f"db.{SUPABASE_PROJECT_REF}.supabase.co"
        and username == "postgres"
    )
    # Supabase pooler hosts are shared; the project is encoded in the username.
    pooler_project_match = (
        host == "aws-1-ap-southeast-1.pooler.supabase.com"
        and username == f"postgres.{SUPABASE_PROJECT_REF}"
    )

    if not (direct_project_match or pooler_project_match):
        raise RuntimeError(
            "Remote database target rejected: it does not match the designated "
            "Supabase project. Verify the project reference and connection username."
        )


def _validate_reset_confirmation(reset: bool, confirm_trip_code: str | None) -> None:
    """Require an exact trip-code confirmation before any reset work."""
    if reset and confirm_trip_code != TRIP_CODE:
        raise RuntimeError(
            f"Reset blocked: pass --confirm-trip-code {TRIP_CODE} to confirm."
        )


def _load_app_components(db_url: str | None):
    """Load app models, preparing settings first for explicit SQLite use."""
    if db_url:
        parsed_url = make_url(db_url)
        if parsed_url.drivername.startswith("sqlite"):
            # app.database creates its configured engine during import. Set
            # SQLite settings first so PostgreSQL credentials are not required.
            os.environ["DATABASE_DIALECT"] = parsed_url.drivername
            os.environ["DATABASE_NAME"] = parsed_url.database or ":memory:"
            # Some project Settings classes validate all DB fields eagerly,
            # even though app.database does not use these for SQLite.
            os.environ.setdefault("DATABASE_USER", "sqlite_unused")
            os.environ.setdefault("DATABASE_PASSWORD", "sqlite_unused")
            os.environ.setdefault("DATABASE_HOST", "localhost")
            os.environ.setdefault("DATABASE_PORT", "5432")

    from app.database import Base, SQL_DATABASE_URL
    from app.models import User, Trip, TripMember, MemberRole, ConvoyTelemetry

    # Helper functions below resolve these model classes at module scope.
    globals().update({
        "User": User,
        "Trip": Trip,
        "TripMember": TripMember,
    })
    return Base, SQL_DATABASE_URL, User, Trip, TripMember, MemberRole, ConvoyTelemetry


def _seed_ping_query(db, telemetry_model, trip_id, user_id,
                     lat, lon, speed, heading, ghost):
    """Find a demo ping by its stable payload signature.

    The current telemetry schema has no seed/source marker column, so the
    demo ping's user and distinctive payload identify it across reruns.
    """
    query = db.query(telemetry_model).filter(
        telemetry_model.trip_id == trip_id,
        telemetry_model.user_id == user_id,
        telemetry_model.latitude == lat,
        telemetry_model.longitude == lon,
        telemetry_model.speed_kmh == speed,
        telemetry_model.is_ghost_mode.is_(ghost),
    )
    if heading is None:
        query = query.filter(telemetry_model.heading.is_(None))
    else:
        query = query.filter(telemetry_model.heading == heading)
    return query


def seed(
    db_url: str | None = None,
    reset: bool = False,
    allow_remote: bool = False,
    confirm_trip_code: str | None = None,
) -> dict:
    """Seed the four demo users and GOASP2DM trip with guarded remote access."""
    started_at = time.perf_counter()

    # Validate explicit arguments/targets before importing app components or creating an engine.
    _validate_reset_confirmation(reset, confirm_trip_code)
    if db_url is not None:
        _validate_seed_target(db_url, allow_remote=allow_remote)

    Base, SQL_DATABASE_URL, User, Trip, TripMember, MemberRole, ConvoyTelemetry = (
        _load_app_components(db_url)
    )
    target_url = db_url if db_url else SQL_DATABASE_URL
    # Also validate the application's configured URL before creating a
    # connection, running SQLite bootstrap, or performing any database writes.
    _validate_seed_target(str(target_url), allow_remote=allow_remote)
    is_sqlite = make_url(str(target_url)).drivername.startswith("sqlite")
    connect_args = {"check_same_thread": False} if is_sqlite else {}
    engine = create_engine(target_url, connect_args=connect_args)

    try:
        if is_sqlite:
            from app.db_bootstrap import bootstrap_users
            bootstrap_users(engine)
            Base.metadata.create_all(bind=engine)

        Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
        db = Session()
        try:
            print("👤 Seeding application users...")
            users = [_get_or_create_user(db, user_data) for user_data in SEED_USERS]
            db.flush()
            for user in users:
                print(f" {user.name} ({user.email}, id={user.id})")

            print("\n Seeding demo trip...")
            now = datetime.now(timezone.utc)
            trip = _get_or_create_trip(db, SEED_TRIP, host_id=users[0].id, today=now.date())
            db.flush()
            print(f"{trip.title} (code={trip.trip_code})")

            print("\nEnsuring demo memberships...")
            for user, role_name in zip(users, MEMBER_ROLE_NAMES):
                role = getattr(MemberRole, role_name)
                membership = _ensure_membership(db, trip.id, user.id, role)
                print(f" {user.name} → {role.value} (membership id={membership.id})")

            demo_content = _seed_trip_content(db, trip, users, now)

            if reset:
                print("\nReset requested: clearing ALL telemetry for GOASP2DM, including manually recorded GPS pings, then recreating the five demo seed pings...")
            else:
                print("\nReplacing legacy demo pings and preserving other GPS history...")

            if reset:
                # Explicit reset replaces telemetry for this dedicated demo trip.
                # Normal runs never delete existing telemetry.
                db.query(ConvoyTelemetry).filter(
                    ConvoyTelemetry.trip_id == trip.id
                ).delete(synchronize_session=False)

            else:
                for user_index, lat, lon, speed, heading, ghost in LEGACY_PINGS:
                    _seed_ping_query(db, ConvoyTelemetry, trip.id, users[user_index].id,
                                     lat, lon, speed, heading, ghost).delete(synchronize_session=False)

            inserted_pings = 0
            preserved_pings = 0

            for user_index, lat, lon, speed, heading, ghost, minutes_ago in SEED_PINGS:
                signature_query = _seed_ping_query(
                    db, ConvoyTelemetry, trip.id, users[user_index].id,
                    lat, lon, speed, heading, ghost,
                )

                if reset:
                    # The trip's telemetry was explicitly cleared above.
                    existing_ping = None
                else:
                    existing_ping = signature_query.first()

                if existing_ping is None:
                    db.add(ConvoyTelemetry(
                        trip_id=trip.id,
                        user_id=users[user_index].id,
                        latitude=lat,
                        longitude=lon,
                        speed_kmh=speed,
                        heading=heading,
                        is_ghost_mode=ghost,
                        recorded_at=now - timedelta(minutes=minutes_ago),
                    ))
                    inserted_pings += 1
                    action = "added"
                else:
                    preserved_pings += 1
                    action = "preserved"

                status = "GHOST" if ghost else (
                    "fresh" if minutes_ago <= 1 else f"{minutes_ago}m ago"
                )
                print(f"   {users[user_index].name}: {lat}, {lon} — {status} ({action})")

            db.flush()

            user_count = (
                db.query(User)
                .filter(User.email.in_([u["email"] for u in SEED_USERS]))
                .count()
            )
            trip_count = db.query(Trip).filter(Trip.trip_code == TRIP_CODE).count()
            total_member_count = (
                db.query(TripMember).filter(TripMember.trip_id == trip.id).count()
            )

            missing_demo_members = []
            for user in users:
                exists = (
                    db.query(TripMember)
                    .filter(
                        TripMember.trip_id == trip.id,
                        TripMember.user_id == user.id,
                    )
                    .first()
                )
                if exists is None:
                    missing_demo_members.append(user.email)

            seeded_ping_counts = []
            for user_index, lat, lon, speed, heading, ghost, _minutes_ago in SEED_PINGS:
                count = _seed_ping_query(
                    db, ConvoyTelemetry, trip.id, users[user_index].id,
                    lat, lon, speed, heading, ghost,
                ).count()
                seeded_ping_counts.append(count)

            seeded_ping_count = sum(count >= 1 for count in seeded_ping_counts)
            total_ping_count = (
                db.query(ConvoyTelemetry)
                .filter(ConvoyTelemetry.trip_id == trip.id)
                .count()
            )
            seeded_ghost_count = sum(
                1 for spec, count in zip(SEED_PINGS, seeded_ping_counts)
                if spec[5] and count >= 1
            )

            assert user_count == 4, f"Expected 4 seeded users, got {user_count}"
            assert trip_count == 1, f"Expected 1 trip with code {TRIP_CODE}, got {trip_count}"
            assert not missing_demo_members, (
                "Missing demo memberships: " + ", ".join(missing_demo_members)
            )
            assert seeded_ping_count == len(SEED_PINGS), (
                f"Expected {len(SEED_PINGS)} identifiable demo pings, "
                f"found {seeded_ping_count}"
            )
            assert seeded_ghost_count == 1, (
                f"Expected 1 demo Ghost Mode ping, got {seeded_ghost_count}"
            )

            db.commit()
            elapsed = time.perf_counter() - started_at

            print("\n" + "=" * 58)
            print("SEED VERIFICATION SUMMARY")
            print("=" * 58)
            print(f"  Database:          {_safe_database_label(target_url)}")
            print(f"  Application users: {user_count} (expected: 4)")
            print(f"  Demo trips:        {trip_count} (expected: 1)")
            print(f"  Trip code:         {trip.trip_code}")
            print(f"  Total members:     {total_member_count} (includes extra testers)")
            print(f"  Demo seed pings:   {seeded_ping_count} (expected: {len(SEED_PINGS)})")
            print(f"  Total trip pings:  {total_ping_count} (includes rehearsal history)")
            print(f"  Demo Ghost pings:  {seeded_ghost_count} (expected: 1 — Manthan)")
            for name, count in demo_content.items():
                print(f"  {name.replace('_', ' ').capitalize()}: {count}")
            print(f"  Added this run:    {inserted_pings}")
            print(f"  Preserved:         {preserved_pings}")
            print(f"  Runtime:           {elapsed:.2f}s (target: under 5s)")
            print("=" * 58)
            print("All database assertions passed.")
            print("Runtime is under 5 seconds." if elapsed < 5
                  else "Runtime exceeded 5 seconds.")

            return {
                "users": user_count,
                "trips": trip_count,
                "memberships": total_member_count,
                "demo_telemetry": seeded_ping_count,
                "telemetry": total_ping_count,
                "ghost_pings": seeded_ghost_count,
                "inserted_pings": inserted_pings,
                "preserved_pings": preserved_pings,
                "runtime_seconds": elapsed,
                **demo_content,
            }
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()
    finally:
        engine.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Seed and verify the four-member Goa road-trip demo."
    )
    parser.add_argument(
        "--db-url",
        type=str,
        default=None,
        help=(
            "Optional SQLAlchemy database URL override. Without it, the application's configured database is used."
        ),
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help=(
            "DANGEROUS: clear ALL telemetry for GOASP2DM, including manual GPS pings. "
            "Requires --confirm-trip-code GOASP2DM. Users, trip, and memberships are preserved."
        ),
    )
    parser.add_argument(
        "--allow-remote",
        action="store_true",
        help="Explicitly authorize writes to the designated Supabase project.",
    )
    parser.add_argument(
        "--confirm-trip-code",
        type=str,
        default=None,
        help=f"Required with --reset; must exactly match {TRIP_CODE}.",
    )
    args = parser.parse_args()

    try:
        seed(
            db_url=args.db_url,
            reset=args.reset,
            allow_remote=args.allow_remote,
            confirm_trip_code=args.confirm_trip_code,
        )
        return 0
    except Exception as exc:
        print(f"\nSeed failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
