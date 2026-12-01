"""Automate PostgreSQL backup and restore verification using a disposable database.

Usage:
    python scripts/verify_backup_restore.py [--trip-id 1] [--admin-db postgres]

Reads source connection settings from environment variables (or backend/.env):
    DATABASE_USER, DATABASE_PASSWORD, DATABASE_HOST, DATABASE_PORT, DATABASE_NAME

Safety guarantees:
  - Never modifies or overwrites the source database.
  - Restores into a uniquely named disposable PostgreSQL database.
  - Verifies overall table row counts and a specific trip's restored rows.
  - Always drops the disposable database and removes temporary dump files.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import uuid

from dotenv import load_dotenv
import psycopg2
from psycopg2 import sql


RELEVANT_TABLES = (
    "users",
    "trips",
    "trip_members",
    "sos_alerts",
    "expenses",
    "expense_splits",
    "settlements",
)


@dataclass(frozen=True)
class PgConfig:
    host: str
    port: int
    user: str
    password: str
    database: str
    admin_database: str = "postgres"


def load_pg_config(admin_db: str = "postgres") -> PgConfig:
    """Load PostgreSQL connection configuration from environment / backend/.env."""
    backend_env = Path(__file__).resolve().parent.parent / ".env"
    if backend_env.is_file():
        load_dotenv(backend_env, override=False)

    dialect = os.getenv("DATABASE_DIALECT", "postgresql")
    if not dialect.startswith("postgresql"):
        raise RuntimeError(
            f"Backup/restore verification requires PostgreSQL, got DATABASE_DIALECT={dialect!r}"
        )

    host = os.getenv("DATABASE_HOST", "").strip()
    user = os.getenv("DATABASE_USER", "").strip()
    password = os.getenv("DATABASE_PASSWORD", "")
    database = os.getenv("DATABASE_NAME", "postgres").strip() or "postgres"
    port_raw = os.getenv("DATABASE_PORT", "5432").strip()

    if not host or not user:
        raise RuntimeError(
            "DATABASE_HOST and DATABASE_USER must be set for PostgreSQL backup verification."
        )

    try:
        port = int(port_raw)
    except ValueError as exc:
        raise RuntimeError(f"Invalid DATABASE_PORT: {port_raw!r}") from exc

    return PgConfig(
        host=host,
        port=port,
        user=user,
        password=password,
        database=database,
        admin_database=admin_db,
    )


def make_disposable_db_name(source_db: str) -> str:
    """Generate a unique disposable database name that cannot collide with source_db."""
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    suffix = uuid.uuid4().hex[:8]
    candidate = f"tripmanager_restore_verify_{stamp}_{suffix}"
    if candidate == source_db:
        raise RuntimeError("Disposable database name must differ from source database.")
    return candidate


def _pg_env(password: str) -> dict[str, str]:
    env = os.environ.copy()
    if password:
        env["PGPASSWORD"] = password
    return env


def _connect(cfg: PgConfig, dbname: str, autocommit: bool = False):
    conn = psycopg2.connect(
        host=cfg.host,
        port=cfg.port,
        user=cfg.user,
        password=cfg.password,
        dbname=dbname,
    )
    conn.autocommit = autocommit
    return conn


def _run_checked(cmd: list[str], env: dict[str, str]) -> None:
    result = subprocess.run(cmd, env=env, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        stderr = (result.stderr or "").strip()
        stdout = (result.stdout or "").strip()
        detail = stderr or stdout or f"exit code {result.returncode}"
        raise RuntimeError(f"Command failed ({' '.join(cmd)}): {detail}")


def fetch_table_counts(conn) -> dict[str, int]:
    """Return row counts for all relevant tables."""
    counts: dict[str, int] = {}
    with conn.cursor() as cur:
        for table in RELEVANT_TABLES:
            cur.execute(sql.SQL("SELECT COUNT(*) FROM {}").format(sql.Identifier(table)))
            counts[table] = int(cur.fetchone()[0])
    return counts


def fetch_trip_snapshot(conn, trip_id: int | None = None) -> dict[str, object]:
    """Fetch a trip and its related row counts for verification."""
    with conn.cursor() as cur:
        if trip_id is None:
            cur.execute("SELECT id, trip_code, title FROM trips ORDER BY id ASC LIMIT 1")
        else:
            cur.execute("SELECT id, trip_code, title FROM trips WHERE id = %s", (trip_id,))
        row = cur.fetchone()
        if row is None:
            target = f"id={trip_id}" if trip_id is not None else "any trip"
            raise RuntimeError(f"No trip found in database for {target}; cannot verify trip restore.")

        resolved_id, trip_code, title = int(row[0]), str(row[1]), str(row[2])

        cur.execute("SELECT COUNT(*) FROM trip_members WHERE trip_id = %s", (resolved_id,))
        member_count = int(cur.fetchone()[0])

        cur.execute("SELECT COUNT(*) FROM sos_alerts WHERE trip_id = %s", (resolved_id,))
        sos_count = int(cur.fetchone()[0])

        cur.execute("SELECT COUNT(*) FROM expenses WHERE trip_id = %s", (resolved_id,))
        expense_count = int(cur.fetchone()[0])

    return {
        "trip_id": resolved_id,
        "trip_code": trip_code,
        "title": title,
        "trip_members": member_count,
        "sos_alerts": sos_count,
        "expenses": expense_count,
    }


def create_disposable_db(cfg: PgConfig, disposable_db: str) -> None:
    if disposable_db == cfg.database:
        raise RuntimeError("Refusing to create disposable DB with same name as source DB.")
    conn = _connect(cfg, cfg.admin_database, autocommit=True)
    try:
        with conn.cursor() as cur:
            cur.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(disposable_db)))
    finally:
        conn.close()


def drop_disposable_db(cfg: PgConfig, disposable_db: str) -> None:
    if disposable_db == cfg.database:
        raise RuntimeError("Refusing to drop source database.")
    conn = _connect(cfg, cfg.admin_database, autocommit=True)
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT pg_terminate_backend(pid)
                FROM pg_stat_activity
                WHERE datname = %s AND pid <> pg_backend_pid()
                """,
                (disposable_db,),
            )
            cur.execute(
                sql.SQL("DROP DATABASE IF EXISTS {}").format(sql.Identifier(disposable_db))
            )
    finally:
        conn.close()


def verify_backup_and_restore(cfg: PgConfig, trip_id: int | None = None) -> dict[str, object]:
    """Run pg_dump on source DB, restore into a disposable DB, verify counts, and clean up."""
    for binary in ("pg_dump", "pg_restore"):
        if shutil.which(binary) is None:
            raise RuntimeError(
                f"Required PostgreSQL client tool '{binary}' was not found on PATH."
            )

    disposable_db = make_disposable_db_name(cfg.database)
    env = _pg_env(cfg.password)

    # 1. Inspect source database (read-only)
    src_conn = _connect(cfg, cfg.database)
    try:
        source_counts = fetch_table_counts(src_conn)
        source_trip = fetch_trip_snapshot(src_conn, trip_id=trip_id)
    finally:
        src_conn.close()

    verified_trip_id = int(source_trip["trip_id"])
    created_db = False
    primary_error: Exception | None = None

    try:
        with tempfile.TemporaryDirectory(prefix="tripmanager_backup_") as tmpdir:
            dump_path = Path(tmpdir) / f"{cfg.database}.dump"

            # 2. Dump source database
            _run_checked(
                [
                    "pg_dump",
                    "--host", cfg.host,
                    "--port", str(cfg.port),
                    "--username", cfg.user,
                    "--format=custom",
                    "--no-owner",
                    "--no-privileges",
                    "--file", str(dump_path),
                    cfg.database,
                ],
                env=env,
            )

            # 3. Create disposable target database and restore
            create_disposable_db(cfg, disposable_db)
            created_db = True

            _run_checked(
                [
                    "pg_restore",
                    "--host", cfg.host,
                    "--port", str(cfg.port),
                    "--username", cfg.user,
                    "--dbname", disposable_db,
                    "--exit-on-error",
                    "--no-owner",
                    "--no-privileges",
                    str(dump_path),
                ],
                env=env,
            )

            # 4. Verify row counts and restored trip in disposable database
            dst_conn = _connect(cfg, disposable_db)
            try:
                restored_counts = fetch_table_counts(dst_conn)
                restored_trip = fetch_trip_snapshot(dst_conn, trip_id=verified_trip_id)
            finally:
                dst_conn.close()

            mismatches = [
                f"{tbl}: expected {source_counts[tbl]}, got {restored_counts[tbl]}"
                for tbl in RELEVANT_TABLES
                if source_counts[tbl] != restored_counts[tbl]
            ]
            if mismatches:
                raise RuntimeError(
                    "Row count verification failed after restore: " + "; ".join(mismatches)
                )

            if restored_trip != source_trip:
                raise RuntimeError(
                    f"Restored trip mismatch: expected {source_trip}, got {restored_trip}"
                )

            return {
                "source_database": cfg.database,
                "disposable_database": disposable_db,
                "table_counts": restored_counts,
                "verified_trip": restored_trip,
            }
    except Exception as exc:
        primary_error = exc
        raise
    finally:
        if created_db:
            try:
                drop_disposable_db(cfg, disposable_db)
            except Exception as cleanup_exc:
                if primary_error is None:
                    raise RuntimeError(
                        f"Failed to clean up disposable database '{disposable_db}': {cleanup_exc}"
                    ) from cleanup_exc
                print(
                    f"WARNING: Cleanup of disposable database '{disposable_db}' failed: {cleanup_exc}",
                    file=sys.stderr,
                )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify PostgreSQL backup & restore using a disposable database."
    )
    parser.add_argument(
        "--trip-id",
        type=int,
        default=None,
        help="Specific trip ID to verify after restore (defaults to first trip).",
    )
    parser.add_argument(
        "--admin-db",
        default="postgres",
        help="Maintenance database used to create/drop the disposable DB (default: postgres).",
    )
    args = parser.parse_args(argv)

    try:
        cfg = load_pg_config(admin_db=args.admin_db)
        summary = verify_backup_and_restore(cfg, trip_id=args.trip_id)
    except Exception as exc:
        print(f"BACKUP/RESTORE VERIFICATION FAILED: {exc}", file=sys.stderr)
        return 1

    print("BACKUP/RESTORE VERIFICATION PASSED")
    print(f"Source database: {summary['source_database']}")
    print(f"Disposable database (cleaned up): {summary['disposable_database']}")
    print(f"Verified trip: {summary['verified_trip']}")
    print(f"Verified table row counts: {summary['table_counts']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
