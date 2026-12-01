"""Automate PostgreSQL backup and restore verification using a disposable database.

Usage:
    python scripts/verify_backup_restore.py [--trip-id 1]

Configuration:
  - Source PostgreSQL settings are read from backend/.env (or DATABASE_* env vars)
    and used strictly read-only to export a consistent snapshot and run pg_dump.
  - Restore-target PostgreSQL settings are read strictly from
    backend/.env.backup-restore (copied from backend/.env.backup-restore.example).
    Target credentials are never defaulted from source credentials.

Safety guarantees:
  - Never modifies or overwrites the source database.
  - Uses pg_export_snapshot() + pg_dump --snapshot so expected row counts and
    the dump reflect the exact same MVCC snapshot.
  - Restores only into a uniquely named disposable database on the separate
    restore-target server, verifies row counts and a restored trip, and always
    drops the disposable database on completion or failure.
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

from dotenv import dotenv_values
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

PROTECTED_DB_NAMES = frozenset({"postgres", "template0", "template1"})

# Explicit, narrow mapping of Supabase-managed extensions (and their dedicated
# schemas) that do not exist on vanilla PostgreSQL targets. Application schemas
# such as `public` are never excluded.
SUPABASE_MANAGED_EXTENSIONS: dict[str, str] = {
    "supabase_vault": "vault",
}


@dataclass(frozen=True)
class SourcePgConfig:
    host: str
    port: int
    user: str
    password: str
    database: str


@dataclass(frozen=True)
class TargetPgConfig:
    host: str
    port: int
    user: str
    password: str
    admin_database: str = "postgres"
    db_prefix: str = "tripmanager_restore_verify"


def _default_backend_dir() -> Path:
    return Path(__file__).resolve().parent.parent


def load_source_config(env_file: Path | None = None) -> SourcePgConfig:
    """Load source PostgreSQL connection settings from backend/.env or environment."""
    target_file = env_file or (_default_backend_dir() / ".env")
    file_values = dotenv_values(target_file) if target_file.is_file() else {}

    def _get(key: str, default: str = "") -> str:
        val = os.getenv(key)
        if val is not None and val != "":
            return val
        file_val = file_values.get(key)
        return file_val if file_val is not None else default

    dialect = _get("DATABASE_DIALECT", "postgresql")
    if not dialect.startswith("postgresql"):
        raise RuntimeError(
            f"Backup/restore verification requires PostgreSQL, got DATABASE_DIALECT={dialect!r}"
        )

    host = _get("DATABASE_HOST").strip()
    user = _get("DATABASE_USER").strip()
    password = _get("DATABASE_PASSWORD")
    database = _get("DATABASE_NAME", "postgres").strip() or "postgres"
    port_raw = _get("DATABASE_PORT", "5432").strip()

    if not host or not user:
        raise RuntimeError(
            "Source DATABASE_HOST and DATABASE_USER must be set in backend/.env or environment."
        )

    try:
        port = int(port_raw)
    except ValueError as exc:
        raise RuntimeError(f"Invalid source DATABASE_PORT: {port_raw!r}") from exc

    return SourcePgConfig(
        host=host,
        port=port,
        user=user,
        password=password,
        database=database,
    )


def load_target_config(target_env_file: Path | None = None) -> TargetPgConfig:
    """Load restore-target PostgreSQL settings strictly from backend/.env.backup-restore."""
    cfg_path = target_env_file or (_default_backend_dir() / ".env.backup-restore")
    if not cfg_path.is_file():
        raise RuntimeError(
            f"Restore-target config file not found: {cfg_path}. "
            "Copy backend/.env.backup-restore.example to backend/.env.backup-restore "
            "and configure a disposable local PostgreSQL target."
        )

    values = dotenv_values(cfg_path)
    host = (values.get("BACKUP_TARGET_HOST") or "").strip()
    user = (values.get("BACKUP_TARGET_USER") or "").strip()
    password = values.get("BACKUP_TARGET_PASSWORD") or ""
    admin_db = (values.get("BACKUP_TARGET_ADMIN_DB") or "postgres").strip() or "postgres"
    db_prefix = (
        values.get("BACKUP_TARGET_DB_PREFIX") or "tripmanager_restore_verify"
    ).strip() or "tripmanager_restore_verify"
    port_raw = (values.get("BACKUP_TARGET_PORT") or "5432").strip()

    if not host or not user:
        raise RuntimeError(
            "BACKUP_TARGET_HOST and BACKUP_TARGET_USER must be set in backend/.env.backup-restore."
        )

    if not db_prefix.replace("_", "").isalnum():
        raise RuntimeError(f"Invalid BACKUP_TARGET_DB_PREFIX: {db_prefix!r}")

    try:
        port = int(port_raw)
    except ValueError as exc:
        raise RuntimeError(f"Invalid BACKUP_TARGET_PORT: {port_raw!r}") from exc

    return TargetPgConfig(
        host=host,
        port=port,
        user=user,
        password=password,
        admin_database=admin_db,
        db_prefix=db_prefix,
    )


def make_disposable_db_name(
    db_prefix: str,
    protected_names: set[str] | frozenset[str] = PROTECTED_DB_NAMES,
) -> str:
    """Generate a unique disposable database name that cannot collide with protected DBs."""
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    suffix = uuid.uuid4().hex[:8]
    candidate = f"{db_prefix}_{stamp}_{suffix}"
    if candidate in protected_names:
        raise RuntimeError("Disposable database name collided with a protected database name.")
    return candidate


def validate_target_safety(
    source_cfg: SourcePgConfig,
    target_cfg: TargetPgConfig,
    disposable_db: str,
) -> None:
    """Ensure destructive target operations cannot target protected or source databases."""
    if disposable_db in PROTECTED_DB_NAMES or disposable_db == target_cfg.admin_database:
        raise RuntimeError(f"Refusing to operate on protected database {disposable_db!r}.")
    if not disposable_db.startswith(f"{target_cfg.db_prefix}_"):
        raise RuntimeError(
            f"Refusing destructive operation on non-disposable database {disposable_db!r}."
        )
    if (
        target_cfg.host == source_cfg.host
        and target_cfg.port == source_cfg.port
        and disposable_db == source_cfg.database
    ):
        raise RuntimeError("Disposable target database must not match the source database.")


def _pg_env(password: str) -> dict[str, str]:
    env = os.environ.copy()
    if password:
        env["PGPASSWORD"] = password
    else:
        env.pop("PGPASSWORD", None)
    return env


def _connect(host: str, port: int, user: str, password: str, dbname: str, autocommit: bool = False):
    conn = psycopg2.connect(
        host=host,
        port=port,
        user=user,
        password=password,
        dbname=dbname,
    )
    conn.autocommit = autocommit
    return conn


def _run_checked(cmd: list[str], env: dict[str, str]) -> str:
    result = subprocess.run(cmd, env=env, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        stderr = (result.stderr or "").strip()
        stdout = (result.stdout or "").strip()
        detail = stderr or stdout or f"exit code {result.returncode}"
        raise RuntimeError(f"Command failed ({cmd[0]}): {detail}")
    return result.stdout


def fetch_available_extensions(conn) -> set[str]:
    """Return the set of extension names available on the target PostgreSQL server."""
    with conn.cursor() as cur:
        cur.execute("SELECT name FROM pg_available_extensions")
        return {str(row[0]) for row in cur.fetchall()}


def _is_excluded_supabase_toc_line(
    line: str,
    excluded_extensions: dict[str, str],
) -> bool:
    """Return True only if a pg_restore --list TOC line belongs to an excluded
    Supabase-managed extension or its dedicated schema."""
    stripped = line.strip()
    if not stripped or stripped.startswith(";") or ";" not in stripped:
        return False

    _, rest = stripped.split(";", 1)
    tokens = rest.strip().split()
    if len(tokens) < 5:
        return False

    # tokens[0] = class_oid, tokens[1] = obj_oid
    obj = tokens[2:]
    ext_names = set(excluded_extensions.keys())
    ext_schemas = {schema for schema in excluded_extensions.values() if schema}

    # EXTENSION - <ext_name>
    if len(obj) >= 3 and obj[0] == "EXTENSION" and obj[1] == "-" and obj[2] in ext_names:
        return True
    # COMMENT - EXTENSION <ext_name>
    if len(obj) >= 4 and obj[0] == "COMMENT" and obj[1] == "-" and obj[2] == "EXTENSION" and obj[3] in ext_names:
        return True
    # SCHEMA - <schema>
    if len(obj) >= 3 and obj[0] == "SCHEMA" and obj[1] == "-" and obj[2] in ext_schemas:
        return True
    # ACL/COMMENT - SCHEMA <schema>
    if len(obj) >= 4 and obj[0] in {"ACL", "COMMENT"} and obj[1] == "-" and obj[2] == "SCHEMA" and obj[3] in ext_schemas:
        return True
    # Two-word object types: TABLE DATA <schema> ..., DEFAULT ACL <schema> ..., etc.
    if (
        len(obj) >= 3
        and obj[0] in {"TABLE", "DEFAULT", "FK", "MATERIALIZED", "FOREIGN", "EVENT", "SECURITY"}
        and obj[2] in ext_schemas
    ):
        return True
    # Single-word object types: <TYPE> <schema> <name> ...
    if len(obj) >= 2 and obj[1] in ext_schemas:
        return True

    return False


def filter_toc_for_target(
    toc_text: str,
    available_extensions: set[str],
) -> tuple[str, list[str]]:
    """Filter out only Supabase-managed extensions (and their dedicated schemas)
    that are unavailable on the restore target. Returns (filtered_toc, excluded_lines)."""
    unavailable_supabase = {
        ext: schema
        for ext, schema in SUPABASE_MANAGED_EXTENSIONS.items()
        if ext not in available_extensions
    }
    if not unavailable_supabase:
        return toc_text, []

    kept_lines: list[str] = []
    excluded_lines: list[str] = []
    for line in toc_text.splitlines():
        if _is_excluded_supabase_toc_line(line, unavailable_supabase):
            excluded_lines.append(line.strip())
            kept_lines.append(f"; EXCLUDED (unavailable Supabase extension): {line}")
        else:
            kept_lines.append(line)

    return "\n".join(kept_lines) + "\n", excluded_lines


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


def export_source_snapshot(conn) -> str:
    """Start a REPEATABLE READ READ ONLY transaction and export its MVCC snapshot ID."""
    with conn.cursor() as cur:
        cur.execute("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        cur.execute("SELECT pg_export_snapshot()")
        row = cur.fetchone()
        if not row or not row[0]:
            raise RuntimeError("Failed to export PostgreSQL snapshot from source database.")
        return str(row[0])


def create_disposable_db(
    source_cfg: SourcePgConfig,
    target_cfg: TargetPgConfig,
    disposable_db: str,
) -> None:
    validate_target_safety(source_cfg, target_cfg, disposable_db)
    conn = _connect(
        target_cfg.host,
        target_cfg.port,
        target_cfg.user,
        target_cfg.password,
        target_cfg.admin_database,
        autocommit=True,
    )
    try:
        with conn.cursor() as cur:
            cur.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(disposable_db)))
    finally:
        conn.close()


def drop_disposable_db(
    source_cfg: SourcePgConfig,
    target_cfg: TargetPgConfig,
    disposable_db: str,
) -> None:
    validate_target_safety(source_cfg, target_cfg, disposable_db)
    conn = _connect(
        target_cfg.host,
        target_cfg.port,
        target_cfg.user,
        target_cfg.password,
        target_cfg.admin_database,
        autocommit=True,
    )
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


def verify_backup_and_restore(
    source_cfg: SourcePgConfig,
    target_cfg: TargetPgConfig,
    trip_id: int | None = None,
) -> dict[str, object]:
    """Dump source DB with an exported snapshot, restore into disposable target DB, and verify."""
    for binary in ("pg_dump", "pg_restore"):
        if shutil.which(binary) is None:
            raise RuntimeError(
                f"Required PostgreSQL client tool '{binary}' was not found on PATH."
            )

    protected = PROTECTED_DB_NAMES | {source_cfg.database, target_cfg.admin_database}
    disposable_db = make_disposable_db_name(target_cfg.db_prefix, protected_names=protected)
    validate_target_safety(source_cfg, target_cfg, disposable_db)

    source_env = _pg_env(source_cfg.password)
    target_env = _pg_env(target_cfg.password)

    created_db = False
    primary_error: Exception | None = None

    try:
        with tempfile.TemporaryDirectory(prefix="tripmanager_backup_") as tmpdir:
            dump_path = Path(tmpdir) / f"{source_cfg.database}.dump"

            # 1. Open read-only REPEATABLE READ transaction, export snapshot, read expected counts,
            #    and keep transaction open until pg_dump completes with --snapshot.
            src_conn = _connect(
                source_cfg.host,
                source_cfg.port,
                source_cfg.user,
                source_cfg.password,
                source_cfg.database,
                autocommit=False,
            )
            try:
                snapshot_id = export_source_snapshot(src_conn)
                source_counts = fetch_table_counts(src_conn)
                source_trip = fetch_trip_snapshot(src_conn, trip_id=trip_id)

                _run_checked(
                    [
                        "pg_dump",
                        "--host", source_cfg.host,
                        "--port", str(source_cfg.port),
                        "--username", source_cfg.user,
                        "--format=custom",
                        "--no-owner",
                        "--no-privileges",
                        "--snapshot", snapshot_id,
                        "--file", str(dump_path),
                        source_cfg.database,
                    ],
                    env=source_env,
                )
            finally:
                try:
                    src_conn.rollback()
                except Exception:
                    pass
                src_conn.close()

            verified_trip_id = int(source_trip["trip_id"])

            # 2. Create disposable database on the separate restore target and inspect available extensions
            create_disposable_db(source_cfg, target_cfg, disposable_db)
            created_db = True

            target_probe_conn = _connect(
                target_cfg.host,
                target_cfg.port,
                target_cfg.user,
                target_cfg.password,
                disposable_db,
                autocommit=True,
            )
            try:
                available_extensions = fetch_available_extensions(target_probe_conn)
            finally:
                target_probe_conn.close()

            toc_output = _run_checked(["pg_restore", "--list", str(dump_path)], env=target_env)
            filtered_toc, excluded_items = filter_toc_for_target(toc_output, available_extensions)
            restore_cmd = [
                "pg_restore",
                "--host", target_cfg.host,
                "--port", str(target_cfg.port),
                "--username", target_cfg.user,
                "--dbname", disposable_db,
                "--exit-on-error",
                "--no-owner",
                "--no-privileges",
            ]
            if excluded_items:
                toc_list_path = Path(tmpdir) / "restore.toc"
                toc_list_path.write_text(filtered_toc, encoding="utf-8")
                restore_cmd.extend(["--use-list", str(toc_list_path)])
            restore_cmd.append(str(dump_path))

            _run_checked(restore_cmd, env=target_env)

            # 3. Verify row counts and restored trip in disposable target database
            dst_conn = _connect(
                target_cfg.host,
                target_cfg.port,
                target_cfg.user,
                target_cfg.password,
                disposable_db,
                autocommit=False,
            )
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
                "source_database": source_cfg.database,
                "source_host": source_cfg.host,
                "target_host": target_cfg.host,
                "disposable_database": disposable_db,
                "snapshot_id": snapshot_id,
                "excluded_supabase_items": excluded_items,
                "table_counts": restored_counts,
                "verified_trip": restored_trip,
            }
    except Exception as exc:
        primary_error = exc
        raise
    finally:
        if created_db:
            try:
                drop_disposable_db(source_cfg, target_cfg, disposable_db)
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
        description="Verify PostgreSQL backup & restore using a consistent snapshot and separate disposable target."
    )
    parser.add_argument(
        "--trip-id",
        type=int,
        default=None,
        help="Specific trip ID to verify after restore (defaults to first trip).",
    )
    parser.add_argument(
        "--target-env",
        type=Path,
        default=None,
        help="Optional path to restore-target env file (defaults to backend/.env.backup-restore).",
    )
    args = parser.parse_args(argv)

    try:
        source_cfg = load_source_config()
        target_cfg = load_target_config(args.target_env)
        summary = verify_backup_and_restore(source_cfg, target_cfg, trip_id=args.trip_id)
    except Exception as exc:
        print(f"BACKUP/RESTORE VERIFICATION FAILED: {exc}", file=sys.stderr)
        return 1

    print("BACKUP/RESTORE VERIFICATION PASSED")
    print(f"Source database: {summary['source_database']} ({summary['source_host']})")
    print(f"Target host: {summary['target_host']}")
    print(f"Disposable database (cleaned up): {summary['disposable_database']}")
    print(f"Snapshot ID: {summary['snapshot_id']}")
    excluded = summary.get("excluded_supabase_items") or []
    if excluded:
        print(
            "NOTE: Excluded unavailable Supabase-managed items from vanilla PostgreSQL restore "
            "(this is an application schema/data verification, not a full Supabase-environment restore):"
        )
        for item in excluded:
            print(f"  - {item}")
    print(f"Verified trip: {summary['verified_trip']}")
    print(f"Verified table row counts: {summary['table_counts']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
