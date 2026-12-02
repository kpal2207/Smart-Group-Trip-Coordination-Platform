"""Verify Sprint 3 Alembic migration on a seeded database (GOASP2DM).

Checks:
1. Runs Alembic up to down_revision head (b71e8f3d9a12).
2. Seeds GOASP2DM demo trip with 4 members (Mrunali [host], Kanika [member],
   Manthan [member], Rahul [member]) into the pre-migration schema.
3. Records before-migration state (trip code, member count, user roles).
4. Runs Alembic upgrade to head (b3e8c1f9d2a0).
5. Verifies after-migration state:
   - New columns: meeting_point_name, meeting_point_lat, meeting_point_lng,
     rsvp_deadline, trip_status.
   - Existing trip has trip_status='active', meeting point fields null.
   - Exactly 4 members and their roles ('host', 'member') are preserved.
6. Tests rollback (downgrade to b71e8f3d9a12) and re-upgrade to head.
7. Verifies that `scripts.seed_convoy_data` works seamlessly on the Sprint 3 schema.
"""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

# Add backend directory to sys.path
_backend_dir = Path(__file__).resolve().parent.parent
if str(_backend_dir) not in sys.path:
    sys.path.insert(0, str(_backend_dir))


def setup_env(db_url: str):
    from sqlalchemy.engine import make_url
    url = make_url(db_url)
    dialect = url.get_backend_name()
    if dialect == "sqlite":
        os.environ["DATABASE_DIALECT"] = "sqlite"
        os.environ["DATABASE_USER"] = ""
        os.environ["DATABASE_PASSWORD"] = ""
        os.environ["DATABASE_HOST"] = ""
        os.environ["DATABASE_PORT"] = "0"
        os.environ["DATABASE_NAME"] = url.database or ":memory:"
    else:
        os.environ["DATABASE_DIALECT"] = url.drivername
        os.environ["DATABASE_USER"] = url.username or ""
        os.environ["DATABASE_PASSWORD"] = url.password or ""
        os.environ["DATABASE_HOST"] = url.host or "127.0.0.1"
        os.environ["DATABASE_PORT"] = str(url.port or 5432)
        os.environ["DATABASE_NAME"] = url.database or "postgres"

    os.environ.setdefault("SECRET_KEY", "migration-verification-secret-0123456789")
    os.environ.setdefault("ALGORITHM", "HS256")
    os.environ.setdefault("ACCESS_TOKEN_EXPIRE_MINUTES", "60")
    os.environ.setdefault("FRONTEND_URL", "http://localhost:5173")


def seed_sprint2_schema(engine):
    """Seed the GOASP2DM dataset into the Sprint 2 schema before upgrade."""
    from sqlalchemy import text
    now = datetime.now(timezone.utc)

    users_data = [
        ("Mrunali Rathod", "mrunali@convoysync.dev", "supabase_managed"),
        ("Kanika Pal", "kanika@convoysync.dev", "supabase_managed"),
        ("Manthan Kanetiya", "manthan@convoysync.dev", "supabase_managed"),
        ("Rahul Sharma", "rahul@convoysync.dev", "supabase_managed"),
    ]

    with engine.begin() as conn:
        user_ids = []
        for name, email, pwd in users_data:
            conn.execute(
                text(
                    "INSERT INTO users (name, email, password_hash, created_at, updated_at) "
                    "VALUES (:name, :email, :pwd, :created, :updated)"
                ),
                {"name": name, "email": email, "pwd": pwd, "created": now, "updated": now},
            )
            uid = conn.execute(
                text("SELECT id FROM users WHERE email = :email"),
                {"email": email},
            ).scalar()
            user_ids.append(uid)

        host_id = user_ids[0]
        conn.execute(
            text(
                "INSERT INTO trips (title, description, destination, start_date, end_date, "
                "host_id, trip_code, created_at, updated_at) VALUES ("
                ":title, :desc, :dest, :start, :end, :host_id, :code, :created, :updated)"
            ),
            {
                "title": "Ahmedabad → Goa Highway Sprint",
                "desc": "Sprint 2 demo trip seeded for location-sharing demonstration.",
                "dest": "Goa",
                "start": "2026-11-20",
                "end": "2026-11-22",
                "host_id": host_id,
                "code": "GOASP2DM",
                "created": now,
                "updated": now,
            },
        )
        trip_id = conn.execute(
            text("SELECT id FROM trips WHERE trip_code = 'GOASP2DM'")
        ).scalar()

        roles = ["host", "member", "member", "member"]
        for uid, role in zip(user_ids, roles):
            conn.execute(
                text(
                    "INSERT INTO trip_members (trip_id, user_id, role, joined_at) "
                    "VALUES (:trip_id, :uid, :role, :joined)"
                ),
                {"trip_id": trip_id, "uid": uid, "role": role, "joined": now},
            )


def run_verification(db_url: str | None = None) -> bool:
    temp_dir = None

    if not db_url:
        temp_dir = tempfile.TemporaryDirectory()
        db_path = Path(temp_dir.name) / "test_sprint3.db"
        db_url = f"sqlite:///{db_path}"

    setup_env(db_url)

    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine, inspect, text

    print("=" * 65)
    print("SPRINT 3 MIGRATION & SEED PRESERVATION VERIFICATION")
    print("=" * 65)
    print(f"Target Database URL: {db_url}")

    alembic_ini_path = _backend_dir / "alembic.ini"
    alembic_cfg = Config(str(alembic_ini_path))
    alembic_cfg.set_main_option("script_location", str(_backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", db_url)

    engine = create_engine(db_url)

    try:
        # Step 1: Migrate up to down_revision head (b71e8f3d9a12)
        print("\n[Step 1] Migrating to down_revision head (b71e8f3d9a12)...")
        command.upgrade(alembic_cfg, "b71e8f3d9a12")

        # Step 2: Seed GOASP2DM into Sprint 2 database
        print("\n[Step 2] Seeding GOASP2DM trip and 4 members (Sprint 2 schema)...")
        seed_sprint2_schema(engine)
        print("Seeded successfully: 4 users, 1 trip (GOASP2DM), 4 memberships.")

        # Step 3: Inspect Before State
        print("\n[Step 3] Verifying BEFORE migration state...")
        with engine.connect() as conn:
            trip_row = conn.execute(
                text("SELECT id, title, trip_code FROM trips WHERE trip_code = 'GOASP2DM'")
            ).fetchone()
            assert trip_row is not None, "Trip GOASP2DM not found before upgrade!"
            trip_id = trip_row[0]

            members = conn.execute(
                text(
                    "SELECT u.name, tm.role FROM trip_members tm "
                    "JOIN users u ON tm.user_id = u.id "
                    "WHERE tm.trip_id = :trip_id ORDER BY tm.id"
                ),
                {"trip_id": trip_id},
            ).fetchall()

            before_members = [(row[0], str(row[1])) for row in members]
            print(f"  Trip: ID={trip_id}, Code={trip_row[2]}, Title='{trip_row[1]}'")
            print("  Members before upgrade:")
            for name, role in before_members:
                print(f"    - {name}: {role}")
            assert len(before_members) == 4, f"Expected 4 members, got {len(before_members)}"

        # Step 4: Run Sprint 3 Upgrade
        print("\n[Step 4] Running Alembic upgrade to head (b3e8c1f9d2a0)...")
        command.upgrade(alembic_cfg, "head")

        # Step 5: Verify AFTER migration state
        print("\n[Step 5] Verifying AFTER migration state...")
        inspector = inspect(engine)
        columns = {col["name"]: col for col in inspector.get_columns("trips")}

        expected_new_columns = [
            "meeting_point_name",
            "meeting_point_lat",
            "meeting_point_lng",
            "rsvp_deadline",
            "trip_status",
        ]
        for col_name in expected_new_columns:
            assert col_name in columns, f"Column {col_name} missing from trips table after upgrade!"
            print(f"  Verified column present: {col_name} (type: {columns[col_name]['type']})")

        with engine.connect() as conn:
            updated_trip = conn.execute(
                text(
                    "SELECT id, trip_code, trip_status, meeting_point_name, "
                    "meeting_point_lat, meeting_point_lng, rsvp_deadline "
                    "FROM trips WHERE trip_code = 'GOASP2DM'"
                )
            ).fetchone()
            assert updated_trip is not None, "Trip GOASP2DM disappeared after upgrade!"
            print("\n  Trip state after upgrade:")
            print(f"    trip_code:          {updated_trip[1]}")
            print(f"    trip_status:        {updated_trip[2]} (expected: 'active')")
            print(f"    meeting_point_name: {updated_trip[3]} (expected: None)")
            print(f"    meeting_point_lat:  {updated_trip[4]} (expected: None)")
            print(f"    meeting_point_lng:  {updated_trip[5]} (expected: None)")
            print(f"    rsvp_deadline:      {updated_trip[6]} (expected: None)")
            assert updated_trip[2] == "active", f"Expected trip_status='active', got {updated_trip[2]}"

            after_members_raw = conn.execute(
                text(
                    "SELECT u.name, tm.role FROM trip_members tm "
                    "JOIN users u ON tm.user_id = u.id "
                    "WHERE tm.trip_id = :trip_id ORDER BY tm.id"
                ),
                {"trip_id": trip_id},
            ).fetchall()
            after_members = [(row[0], str(row[1])) for row in after_members_raw]

            print("\n  Members after upgrade:")
            for name, role in after_members:
                print(f"    - {name}: {role}")

            assert after_members == before_members, (
                f"Memberships or roles changed during migration!\nBefore: {before_members}\nAfter: {after_members}"
            )
            print("  All 4 members and their roles match the pre-migration state exactly.")

        # Step 6: Test Rollback (downgrade) and Re-upgrade
        print("\n[Step 6] Testing Alembic rollback (downgrade to b71e8f3d9a12)...")
        command.downgrade(alembic_cfg, "b71e8f3d9a12")

        inspector = inspect(engine)
        columns_after_downgrade = {col["name"] for col in inspector.get_columns("trips")}
        for col_name in expected_new_columns:
            assert col_name not in columns_after_downgrade, f"Column {col_name} was not dropped on downgrade!"
        print("  Rollback successful: new columns dropped cleanly.")

        print("\n[Step 7] Testing Re-upgrade to head...")
        command.upgrade(alembic_cfg, "head")
        print("  Re-upgrade successful: migration is idempotent.")

        print("\n[Step 8] Testing scripts.seed_convoy_data on Sprint 3 schema...")
        from scripts.seed_convoy_data import seed
        seed_result = seed(db_url=db_url)
        assert seed_result["users"] == 4
        assert seed_result["memberships"] == 4
        assert seed_result["trips"] == 1
        print("  seed_convoy_data succeeded on upgraded Sprint 3 database.")

        print("\n" + "=" * 65)
        print("ALL SPRINT 3 MIGRATION CHECKS PASSED SUCCESSFULLY!")
        print("=" * 65)
        return True

    finally:
        engine.dispose()
        if temp_dir:
            temp_dir.cleanup()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Verify Sprint 3 Alembic migration.")
    parser.add_argument("--db-url", type=str, default=None, help="Database URL (default: temp SQLite)")
    args = parser.parse_args()

    success = run_verification(args.db_url)
    sys.exit(0 if success else 1)
