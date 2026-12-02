"""Refuse to continue unless the settings point at the expected DEVELOPMENT project.

Run from backend/ after loading backend/.env.dev into the shell:

    set -a; . ./.env.dev; set +a
    DEV_REF=<dev ref> PROD_REF=<prod ref> DEV_DB_HOST=<exact dev host> \\
        python -m scripts.check_dev_target && alembic upgrade head

It prints only PASS/FAIL lines (never a password, key or connection string),
never opens a database connection, and exits non-zero on any failure.

Checks:
* DEV_REF / PROD_REF look like Supabase project refs and differ; DEV_DB_HOST given.
* Every application setting is set in the shell, so nothing is filled in from
  backend/.env (which may hold production credentials).
* ENVIRONMENT=development, PostgreSQL dialect, exact host, port 5432 (never the
  6543 transaction pooler), database ``postgres``.
* Username matches the development project: ``postgres.<DEV_REF>`` on a Supabase
  session pooler host, or ``postgres`` on ``db.<DEV_REF>.supabase.co``.
* SUPABASE_URL is ``https://<DEV_REF>.supabase.co``; the production ref appears
  nowhere in the connection-related settings.
* PGSSLMODE requires SSL.
* The SQLAlchemy URL that the app and Alembic actually use matches all of the above.
"""

from __future__ import annotations

import os
import re
import sys
from typing import Callable, Mapping

PROJECT_REF = re.compile(r"[a-z0-9]{20}")
POOLER_HOST = re.compile(r"aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com")
SAFE_SSL_MODES = frozenset({"require", "verify-ca", "verify-full"})


def evaluate(environ: Mapping[str, str], cfg, database_url, setting_names) -> list[tuple[bool, str]]:
    """Return (passed, label) for every check. Labels never contain secret values."""
    results: list[tuple[bool, str]] = []

    def check(ok: bool, label: str) -> None:
        results.append((bool(ok), label))

    dev_ref = environ.get("DEV_REF", "").strip()
    prod_ref = environ.get("PROD_REF", "").strip()
    expected_host = environ.get("DEV_DB_HOST", "").strip().lower()

    check(PROJECT_REF.fullmatch(dev_ref), "DEV_REF looks like a Supabase project ref")
    check(PROJECT_REF.fullmatch(prod_ref), "PROD_REF looks like a Supabase project ref")
    check(dev_ref and prod_ref and dev_ref != prod_ref, "development and production refs differ")
    check(expected_host, "DEV_DB_HOST supplied")
    if not all(ok for ok, _ in results):
        return results

    missing = [name for name in setting_names if name not in environ]
    check(not missing, "every setting comes from the shell, none from backend/.env"
          + (f" (missing: {', '.join(missing)})" if missing else ""))

    host = str(cfg.DATABASE_HOST).strip().lower()
    user = str(cfg.DATABASE_USER).strip()
    pooler = POOLER_HOST.fullmatch(host) is not None
    direct = host == f"db.{dev_ref}.supabase.co"

    check(cfg.ENVIRONMENT == "development", "ENVIRONMENT is development")
    check(str(cfg.DATABASE_DIALECT).startswith("postgresql"), "dialect is PostgreSQL")
    check(host == expected_host, "database host equals DEV_DB_HOST exactly")
    check(pooler or direct, "host is a Supabase session pooler or this project's direct host")
    check((pooler and user == f"postgres.{dev_ref}") or (direct and user == "postgres"),
          "username matches the development project")
    check(cfg.DATABASE_PORT == 5432, "port is 5432 (not the 6543 transaction pooler)")
    check(cfg.DATABASE_NAME == "postgres", "database name is postgres")
    check(str(cfg.SUPABASE_URL).rstrip("/") == f"https://{dev_ref}.supabase.co",
          "SUPABASE_URL is the development project")
    related = " ".join([host, user, str(cfg.SUPABASE_URL), str(cfg.FRONTEND_URL), str(cfg.CORS_ORIGINS)]).lower()
    check(prod_ref.lower() not in related, "production ref appears nowhere in the connection settings")
    check(environ.get("PGSSLMODE", "").strip() in SAFE_SSL_MODES, "PGSSLMODE requires SSL")

    url_matches = (
        str(database_url.drivername).startswith("postgresql")
        and (database_url.host or "").lower() == host
        and database_url.port == 5432
        and database_url.database == "postgres"
        and database_url.username == user
        and database_url.password == cfg.DATABASE_PASSWORD
    )
    check(url_matches, "the database URL used by the app and Alembic matches the checked values")
    return results


def report(results: list[tuple[bool, str]], write: Callable[[str], None] = print) -> bool:
    for ok, label in results:
        write(("PASS  " if ok else "FAIL  ") + label)
    passed = bool(results) and all(ok for ok, _ in results)
    write("RESULT: " + ("SAFE TO CONTINUE" if passed else "STOP - do not run migrations"))
    return passed


def main(environ: Mapping[str, str] | None = None) -> int:
    environ = os.environ if environ is None else environ
    try:
        # Importing app.config validates the settings; a validation error's
        # message contains the rejected values, so only its type is reported.
        from app.config import Settings, settings
        # The URL Alembic uses (alembic/env.py imports this). Building the
        # engine object does not connect to the database.
        from app.database import SQL_DATABASE_URL
    except Exception as exc:  # noqa: BLE001 - never echo the exception text
        print(f"FAIL  settings could not be loaded ({type(exc).__name__}); check .env.dev")
        print("RESULT: STOP - do not run migrations")
        return 1
    setting_names = list(Settings.model_fields)
    passed = report(evaluate(environ, settings, SQL_DATABASE_URL, setting_names))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
