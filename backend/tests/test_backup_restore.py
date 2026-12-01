"""Tests for automated PostgreSQL backup & restore verification script."""

from types import SimpleNamespace

import pytest

from scripts import verify_backup_restore as vbr


class _FakeCursor:
    def __init__(self, responses):
        self._responses = responses
        self._current = None

    def execute(self, query, params=None):
        if self._responses:
            self._current = self._responses.pop(0)
        else:
            self._current = (0,)

    def fetchone(self):
        return self._current

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


class _FakeConnection:
    def __init__(self, responses):
        self._responses = list(responses)
        self.autocommit = False
        self.closed = False

    def cursor(self):
        return _FakeCursor(self._responses)

    def close(self):
        self.closed = True


def _sample_config() -> vbr.PgConfig:
    return vbr.PgConfig(
        host="localhost",
        port=5432,
        user="postgres",
        password="secret",
        database="tripdb",
        admin_database="postgres",
    )


def test_make_disposable_db_name_is_unique_and_non_colliding():
    name1 = vbr.make_disposable_db_name("tripdb")
    name2 = vbr.make_disposable_db_name("tripdb")
    assert name1 != "tripdb"
    assert name1 != name2
    assert name1.startswith("tripmanager_restore_verify_")


def test_fails_explicitly_when_pg_tools_missing(monkeypatch):
    monkeypatch.setattr(vbr.shutil, "which", lambda name: None)
    with pytest.raises(RuntimeError, match="pg_dump"):
        vbr.verify_backup_and_restore(_sample_config())


def test_verify_backup_restore_success_and_cleanup(monkeypatch):
    cfg = _sample_config()
    monkeypatch.setattr(vbr.shutil, "which", lambda name: f"/usr/bin/{name}")

    table_count_rows = [(3,), (2,), (5,), (1,), (4,), (8,), (2,)]
    trip_snapshot_rows = [(1, "ABC12345", "Alpine Trip"), (3,), (1,), (2,)]
    full_db_responses = table_count_rows + trip_snapshot_rows

    connect_calls: list[str] = []
    dropped_called = {"value": False}

    def fake_connect(c, dbname, autocommit=False):
        connect_calls.append(dbname)
        if dbname == cfg.database:
            return _FakeConnection(full_db_responses)
        if dbname.startswith("tripmanager_restore_verify_"):
            return _FakeConnection(full_db_responses)
        return _FakeConnection([])

    def fake_create_db(c, db_name):
        assert db_name != cfg.database

    def fake_drop_db(c, db_name):
        assert db_name != cfg.database
        dropped_called["value"] = True

    commands_run: list[list[str]] = []

    def fake_subprocess_run(cmd, env=None, capture_output=True, text=True, check=False):
        commands_run.append(cmd)
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(vbr, "_connect", fake_connect)
    monkeypatch.setattr(vbr, "create_disposable_db", fake_create_db)
    monkeypatch.setattr(vbr, "drop_disposable_db", fake_drop_db)
    monkeypatch.setattr(vbr.subprocess, "run", fake_subprocess_run)

    summary = vbr.verify_backup_and_restore(cfg, trip_id=1)

    assert summary["source_database"] == "tripdb"
    assert summary["disposable_database"].startswith("tripmanager_restore_verify_")
    assert summary["verified_trip"]["trip_code"] == "ABC12345"
    assert summary["table_counts"]["trips"] == 2
    assert dropped_called["value"] is True
    assert commands_run[0][0] == "pg_dump"
    assert commands_run[1][0] == "pg_restore"
    assert cfg.database in connect_calls


def test_verify_backup_restore_cleans_up_on_row_mismatch(monkeypatch):
    cfg = _sample_config()
    monkeypatch.setattr(vbr.shutil, "which", lambda name: f"/usr/bin/{name}")

    src_responses = [(3,), (2,), (5,), (1,), (4,), (8,), (2,), (1, "ABC12345", "Alpine Trip"), (3,), (1,), (2,)]
    # Restored DB has 0 trips instead of 2
    dst_responses = [(3,), (0,), (5,), (1,), (4,), (8,), (2,), (1, "ABC12345", "Alpine Trip"), (3,), (1,), (2,)]

    dropped_called = {"value": False}

    def fake_connect(c, dbname, autocommit=False):
        if dbname == cfg.database:
            return _FakeConnection(src_responses)
        return _FakeConnection(dst_responses)

    monkeypatch.setattr(vbr, "_connect", fake_connect)
    monkeypatch.setattr(vbr, "create_disposable_db", lambda c, d: None)
    monkeypatch.setattr(vbr, "drop_disposable_db", lambda c, d: dropped_called.__setitem__("value", True))
    monkeypatch.setattr(
        vbr.subprocess,
        "run",
        lambda *a, **kw: SimpleNamespace(returncode=0, stdout="", stderr=""),
    )

    with pytest.raises(RuntimeError, match="Row count verification failed"):
        vbr.verify_backup_and_restore(cfg, trip_id=1)

    assert dropped_called["value"] is True
