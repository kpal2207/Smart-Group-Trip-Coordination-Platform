"""Tests for scripts/check_dev_target.py, the gate run before migrating a development database.

All values here are fake. Nothing connects to a database: the end-to-end tests
run the real entry point in a subprocess with sockets and psycopg2.connect
replaced by functions that crash if called.
"""

import os
import subprocess
import sys
from pathlib import Path

import pytest

from app.config import Settings
from app.database import build_database_url
from scripts.check_dev_target import evaluate, report

BACKEND_DIR = Path(__file__).resolve().parent.parent
DEV_REF = "abcdefghijklmnopqrst"
PROD_REF = "zyxwvutsrqponmlkjihg"
POOLER_HOST = "aws-1-ap-south-1.pooler.supabase.com"
PASSWORD = "dev-db-password-Sx9!q"
SECRET_KEY = "dev-secret-key-0123456789abcdef0123456789"
SERVICE_KEY = "sb_secret_dev_service_key_value"

SETTING_NAMES = list(Settings.model_fields)


def dev_settings(**overrides) -> dict:
    values = {
        "ENVIRONMENT": "development",
        "DATABASE_DIALECT": "postgresql",
        "DATABASE_USER": f"postgres.{DEV_REF}",
        "DATABASE_PASSWORD": PASSWORD,
        "DATABASE_HOST": POOLER_HOST,
        "DATABASE_PORT": "5432",
        "DATABASE_NAME": "postgres",
        "SUPABASE_URL": f"https://{DEV_REF}.supabase.co",
        "SECRET_KEY": SECRET_KEY,
        "ALGORITHM": "HS256",
        "ACCESS_TOKEN_EXPIRE_MINUTES": "60",
        "FRONTEND_URL": "http://localhost:5173",
        "CORS_ORIGINS": "",
        "SERVE_STATIC_FRONTEND": "false",
        "FRONTEND_DIST_DIR": "",
        "OVERPASS_API_URL": "https://overpass-api.de/api/interpreter",
        "GEOCODER_BASE_URL": "https://nominatim.openstreetmap.org",
        "OSRM_BASE_URL": "https://router.project-osrm.org",
        "TRIP_FILE_STORAGE": "database",
        "SUPABASE_SERVICE_ROLE_KEY": SERVICE_KEY,
        "SUPABASE_STORAGE_BUCKET": "trip-files",
    }
    values.update(overrides)
    return values


def gate_environ(settings_values: dict, **overrides) -> dict:
    environ = {**settings_values, "PGSSLMODE": "require", "DEV_REF": DEV_REF, "PROD_REF": PROD_REF,
               "DEV_DB_HOST": POOLER_HOST}
    environ.update(overrides)
    return {key: value for key, value in environ.items() if value is not None}


def run_gate(settings_overrides=None, environ_overrides=None, database_url=None):
    values = dev_settings(**(settings_overrides or {}))
    cfg = Settings(_env_file=None, **values)
    environ = gate_environ(values, **(environ_overrides or {}))
    url = database_url if database_url is not None else build_database_url(cfg)
    return dict((label, ok) for ok, label in evaluate(environ, cfg, url, SETTING_NAMES))


def failed(results: dict) -> list[str]:
    return [label for label, ok in results.items() if not ok]


# --- Correct configuration ------------------------------------------------------------

def test_correct_session_pooler_configuration_passes():
    results = run_gate()
    assert failed(results) == []
    assert len(results) == 16


def test_direct_connection_form_also_passes():
    results = run_gate(
        {"DATABASE_USER": "postgres", "DATABASE_HOST": f"db.{DEV_REF}.supabase.co"},
        {"DEV_DB_HOST": f"db.{DEV_REF}.supabase.co"},
    )
    assert failed(results) == []


# --- Production project rejected ---------------------------------------------------------

@pytest.mark.parametrize("settings_overrides, environ_overrides, expected", [
    ({"DATABASE_USER": f"postgres.{PROD_REF}"}, {}, "username matches the development project"),
    ({"SUPABASE_URL": f"https://{PROD_REF}.supabase.co"}, {}, "SUPABASE_URL is the development project"),
    ({"DATABASE_USER": "postgres", "DATABASE_HOST": f"db.{PROD_REF}.supabase.co"},
     {"DEV_DB_HOST": f"db.{PROD_REF}.supabase.co"}, "host is a Supabase session pooler or this project's direct host"),
    ({"CORS_ORIGINS": f"https://{PROD_REF}.supabase.co"}, {}, "production ref appears nowhere in the connection settings"),
    ({"ENVIRONMENT": "production"}, {}, "ENVIRONMENT is development"),
])
def test_production_project_is_rejected(settings_overrides, environ_overrides, expected):
    results = run_gate(settings_overrides, environ_overrides)
    assert expected in failed(results)


def test_identical_dev_and_prod_refs_stop_the_gate_immediately():
    results = run_gate(environ_overrides={"PROD_REF": DEV_REF})
    assert failed(results) == ["development and production refs differ"]
    assert "ENVIRONMENT is development" not in results  # nothing else is evaluated


@pytest.mark.parametrize("name, value", [
    ("DEV_REF", None), ("DEV_REF", "not-a-ref"), ("PROD_REF", None), ("PROD_REF", "PRODREFUPPERCASE1234"), ("DEV_DB_HOST", None),
])
def test_gate_inputs_must_be_supplied_and_well_formed(name, value):
    results = run_gate(environ_overrides={name: value})
    assert failed(results)
    assert "ENVIRONMENT is development" not in results


# --- Missing environment variables -----------------------------------------------------------

@pytest.mark.parametrize("missing", ["DATABASE_PASSWORD", "FRONTEND_URL", "SUPABASE_SERVICE_ROLE_KEY", "OSRM_BASE_URL"])
def test_settings_missing_from_the_shell_are_rejected(missing):
    """A missing key would be filled from backend/.env, which may hold production values."""
    results = run_gate(environ_overrides={missing: None})
    bad = failed(results)
    assert len(bad) == 1 and bad[0].startswith("every setting comes from the shell")
    assert missing in bad[0]


# --- Wrong connection details -----------------------------------------------------------------

@pytest.mark.parametrize("settings_overrides, environ_overrides, expected", [
    ({"DATABASE_HOST": "aws-0-us-east-1.pooler.supabase.com"}, {}, "database host equals DEV_DB_HOST exactly"),
    ({"DATABASE_HOST": "db.example.com"}, {"DEV_DB_HOST": "db.example.com"},
     "host is a Supabase session pooler or this project's direct host"),
    ({"DATABASE_USER": "postgres"}, {}, "username matches the development project"),
    ({"DATABASE_USER": f"postgres.{DEV_REF}x"}, {}, "username matches the development project"),
    ({"DATABASE_PORT": "6543"}, {}, "port is 5432 (not the 6543 transaction pooler)"),
    ({"DATABASE_NAME": "template1"}, {}, "database name is postgres"),
    ({"DATABASE_DIALECT": "sqlite"}, {}, "dialect is PostgreSQL"),
])
def test_wrong_host_username_port_database_or_dialect_are_rejected(settings_overrides, environ_overrides, expected):
    results = run_gate(settings_overrides, environ_overrides)
    assert expected in failed(results)


@pytest.mark.parametrize("supabase_url", [
    "", f"http://{DEV_REF}.supabase.co", f"https://{DEV_REF}.supabase.co.evil.example", "https://other12345678901234.supabase.co",
])
def test_incorrect_supabase_url_is_rejected(supabase_url):
    results = run_gate({"SUPABASE_URL": supabase_url})
    assert "SUPABASE_URL is the development project" in failed(results)


# --- SSL ------------------------------------------------------------------------------------------

@pytest.mark.parametrize("mode", [None, "", "disable", "allow", "prefer"])
def test_ssl_is_required(mode):
    results = run_gate(environ_overrides={"PGSSLMODE": mode})
    assert failed(results) == ["PGSSLMODE requires SSL"]


@pytest.mark.parametrize("mode", ["require", "verify-ca", "verify-full"])
def test_ssl_modes_that_encrypt_are_accepted(mode):
    assert failed(run_gate(environ_overrides={"PGSSLMODE": mode})) == []


# --- The URL the app and Alembic use --------------------------------------------------------------

def _url(**changes):
    return build_database_url(Settings(_env_file=None, **dev_settings())).set(**changes)


@pytest.mark.parametrize("url_changes", [
    {"host": "aws-0-eu-west-1.pooler.supabase.com"},
    {"port": 6543},
    {"database": "other"},
    {"username": f"postgres.{PROD_REF}"},
    {"password": "a-different-password"},
    {"drivername": "sqlite"},
])
def test_database_url_must_match_the_checked_settings(url_changes):
    results = run_gate(database_url=_url(**url_changes))
    assert failed(results) == ["the database URL used by the app and Alembic matches the checked values"]


def test_database_url_built_from_settings_matches():
    cfg = Settings(_env_file=None, **dev_settings())
    url = build_database_url(cfg)
    assert (url.host, url.port, url.database, url.username) == (POOLER_HOST, 5432, "postgres", f"postgres.{DEV_REF}")
    assert url.password == PASSWORD  # passed raw; never percent-encoded by hand


# --- Output never contains secrets -----------------------------------------------------------------

def test_report_prints_only_labels_never_values():
    lines = []
    results = evaluate(gate_environ(dev_settings(DATABASE_PORT="6543")), Settings(_env_file=None, **dev_settings(DATABASE_PORT="6543")),
                       build_database_url(Settings(_env_file=None, **dev_settings())), SETTING_NAMES)
    assert report(results, write=lines.append) is False
    output = "\n".join(lines)
    for secret in (PASSWORD, SECRET_KEY, SERVICE_KEY):
        assert secret not in output
    assert lines[-1] == "RESULT: STOP - do not run migrations"


# --- End to end: real entry point, connections blocked ------------------------------------------------

GUARD = """
import socket
def refuse(*args, **kwargs):
    raise RuntimeError("database or network connection attempted")
socket.socket.connect = refuse
socket.socket.connect_ex = refuse
socket.create_connection = refuse
import psycopg2
psycopg2.connect = refuse
from scripts.check_dev_target import main
raise SystemExit(main())
"""


def _run_main(environ: dict) -> subprocess.CompletedProcess:
    env = {"PATH": os.environ.get("PATH", ""), "PYTHONDONTWRITEBYTECODE": "1", **environ}
    return subprocess.run([sys.executable, "-c", GUARD], cwd=BACKEND_DIR, env=env,
                          capture_output=True, text=True, timeout=60)


def test_entry_point_passes_for_development_without_connecting():
    result = _run_main(gate_environ(dev_settings()))
    assert result.returncode == 0, result.stdout + result.stderr
    assert "RESULT: SAFE TO CONTINUE" in result.stdout
    assert "connection attempted" not in result.stderr
    for secret in (PASSWORD, SECRET_KEY, SERVICE_KEY):
        assert secret not in result.stdout + result.stderr


def test_entry_point_stops_for_production_without_connecting():
    result = _run_main(gate_environ(dev_settings(DATABASE_USER=f"postgres.{PROD_REF}")))
    assert result.returncode == 1
    assert "FAIL  username matches the development project" in result.stdout
    assert "RESULT: STOP - do not run migrations" in result.stdout
    assert "connection attempted" not in result.stderr
    assert PASSWORD not in result.stdout + result.stderr


def test_entry_point_reports_invalid_settings_without_echoing_them():
    """Regression: pydantic's validation message includes rejected values (e.g. a short SECRET_KEY)."""
    result = _run_main(gate_environ(dev_settings(SECRET_KEY="too-short")))
    assert result.returncode == 1
    assert "settings could not be loaded (ValidationError)" in result.stdout
    assert "too-short" not in result.stdout + result.stderr
    assert PASSWORD not in result.stdout + result.stderr
