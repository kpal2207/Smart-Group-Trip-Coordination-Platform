"""Tests for automated PostgreSQL backup & restore verification script."""

from types import SimpleNamespace

import pytest

from scripts import verify_backup_restore as vbr


SAMPLE_TOC_WITH_VAULT = """\
;
; Archive created at 2026-12-01 22:00:00 UTC
;
12; 2615 16399 SCHEMA - vault postgres
4; 3079 16400 EXTENSION - supabase_vault
4123; 0 0 COMMENT - EXTENSION supabase_vault
5; 3079 16401 EXTENSION - pgcrypto
215; 1259 16410 TABLE vault secrets postgres
216; 1259 16410 TABLE DATA vault secrets postgres
3501; 0 0 ACL - SCHEMA vault postgres
300; 1259 16500 TABLE public trips postgres
301; 1259 16500 TABLE DATA public trips postgres
"""


class _FakeCursor:
    def __init__(self, responses):
        self._responses = responses
        self._current = None

    def execute(self, query, params=None):
        q = str(query)
        if q.startswith("BEGIN TRANSACTION"):
            self._current = None
            return
        if "pg_available_extensions" in q:
            self._current = self._responses.pop(0) if self._responses else []
            return
        if self._responses:
            self._current = self._responses.pop(0)
        else:
            self._current = (0,)

    def fetchone(self):
        return self._current

    def fetchall(self):
        return self._current if isinstance(self._current, list) else []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


class _FakeConnection:
    def __init__(self, responses):
        self._responses = list(responses)
        self.autocommit = False
        self.closed = False
        self.rolled_back = False

    def cursor(self):
        return _FakeCursor(self._responses)

    def rollback(self):
        self.rolled_back = True

    def close(self):
        self.closed = True


def _sample_source_config() -> vbr.SourcePgConfig:
    return vbr.SourcePgConfig(
        host="supabase-source.example.com",
        port=5432,
        user="postgres.proj",
        password="source-secret-password",
        database="postgres",
    )


def _sample_target_config() -> vbr.TargetPgConfig:
    return vbr.TargetPgConfig(
        host="127.0.0.1",
        port=5433,
        user="postgres",
        password="target-local-password",
        admin_database="postgres",
        db_prefix="tripmanager_restore_verify",
    )


def test_make_disposable_db_name_is_unique_and_non_colliding():
    name1 = vbr.make_disposable_db_name("tripmanager_restore_verify", protected_names={"postgres"})
    name2 = vbr.make_disposable_db_name("tripmanager_restore_verify", protected_names={"postgres"})
    assert name1 != "postgres"
    assert name1 != name2
    assert name1.startswith("tripmanager_restore_verify_")


def test_load_target_config_fails_clearly_when_missing(tmp_path):
    missing_file = tmp_path / ".env.backup-restore"
    with pytest.raises(RuntimeError, match="Restore-target config file not found"):
        vbr.load_target_config(missing_file)


def test_load_target_config_reads_separate_file_without_source_fallback(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_HOST", "source-host.example.com")
    monkeypatch.setenv("DATABASE_USER", "source-user")

    target_file = tmp_path / ".env.backup-restore"
    target_file.write_text(
        "BACKUP_TARGET_HOST=127.0.0.1\n"
        "BACKUP_TARGET_PORT=5433\n"
        "BACKUP_TARGET_USER=local_pg\n"
        "BACKUP_TARGET_PASSWORD=local_pw\n"
        "BACKUP_TARGET_ADMIN_DB=postgres\n"
        "BACKUP_TARGET_DB_PREFIX=tripmanager_restore_verify\n",
        encoding="utf-8",
    )

    cfg = vbr.load_target_config(target_file)
    assert cfg.host == "127.0.0.1"
    assert cfg.port == 5433
    assert cfg.user == "local_pg"
    assert cfg.password == "local_pw"


def test_validate_target_safety_blocks_protected_and_source_dbs():
    src = _sample_source_config()
    tgt = _sample_target_config()

    for bad_name in ("postgres", "template0", "template1", "other_app_db"):
        with pytest.raises(RuntimeError):
            vbr.validate_target_safety(src, tgt, bad_name)

    same_host_tgt = vbr.TargetPgConfig(
        host=src.host,
        port=src.port,
        user=src.user,
        password=src.password,
        admin_database="postgres",
        db_prefix="tripmanager_restore_verify",
    )
    with pytest.raises(RuntimeError):
        vbr.validate_target_safety(src, same_host_tgt, src.database)


def test_filter_toc_excludes_unavailable_supabase_vault_and_vault_schema_only():
    filtered, excluded = vbr.filter_toc_for_target(
        SAMPLE_TOC_WITH_VAULT,
        available_extensions={"pgcrypto", "plpgsql"},
    )

    assert len(excluded) == 6
    assert any("EXTENSION - supabase_vault" in item for item in excluded)
    assert any("SCHEMA - vault" in item for item in excluded)
    assert any("TABLE DATA vault secrets" in item for item in excluded)

    # Application objects and standard extensions remain active in TOC
    active_lines = [line for line in filtered.splitlines() if line.strip() and not line.startswith(";")]
    assert any("EXTENSION - pgcrypto" in line for line in active_lines)
    assert any("TABLE public trips" in line for line in active_lines)
    assert any("TABLE DATA public trips" in line for line in active_lines)
    assert not any("supabase_vault" in line for line in active_lines)
    assert not any(" vault " in line for line in active_lines)


def test_filter_toc_keeps_supabase_vault_when_target_supports_it():
    filtered, excluded = vbr.filter_toc_for_target(
        SAMPLE_TOC_WITH_VAULT,
        available_extensions={"supabase_vault", "pgcrypto"},
    )
    assert excluded == []
    assert filtered == SAMPLE_TOC_WITH_VAULT


def test_fails_explicitly_when_pg_tools_missing(monkeypatch):
    monkeypatch.setattr(vbr.shutil, "which", lambda name: None)
    with pytest.raises(RuntimeError, match="pg_dump"):
        vbr.verify_backup_and_restore(_sample_source_config(), _sample_target_config())


def test_verify_backup_restore_uses_consistent_snapshot_filters_vault_and_cleans_up(monkeypatch):
    src_cfg = _sample_source_config()
    tgt_cfg = _sample_target_config()
    monkeypatch.setattr(vbr.shutil, "which", lambda name: f"/usr/bin/{name}")

    snapshot_row = [("00000003-0000001A-1",)]
    table_count_rows = [(3,), (2,), (5,), (1,), (4,), (8,), (2,)]
    trip_snapshot_rows = [(1, "ABC12345", "Alpine Trip"), (3,), (1,), (2,)]

    src_conn_holder = {}
    dst_probe_extensions = [[("pgcrypto",), ("plpgsql",)]]
    dst_verify_responses = table_count_rows + trip_snapshot_rows
    dst_connect_index = {"count": 0}
    dropped_called = {"value": False}

    def fake_connect(host, port, user, password, dbname, autocommit=False):
        if host == src_cfg.host:
            conn = _FakeConnection(snapshot_row + table_count_rows + trip_snapshot_rows)
            src_conn_holder["conn"] = conn
            return conn
        dst_connect_index["count"] += 1
        if dst_connect_index["count"] == 1:
            return _FakeConnection(dst_probe_extensions)
        return _FakeConnection(dst_verify_responses)

    commands_run: list[tuple[list[str], dict[str, str]]] = []

    def fake_subprocess_run(cmd, env=None, capture_output=True, text=True, check=False):
        commands_run.append((cmd, env or {}))
        if cmd[0] == "pg_dump":
            assert src_conn_holder["conn"].closed is False
            assert "--snapshot" in cmd
            assert "00000003-0000001A-1" in cmd
            return SimpleNamespace(returncode=0, stdout="", stderr="")
        if cmd[:2] == ["pg_restore", "--list"]:
            return SimpleNamespace(returncode=0, stdout=SAMPLE_TOC_WITH_VAULT, stderr="")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(vbr, "_connect", fake_connect)
    monkeypatch.setattr(vbr, "create_disposable_db", lambda s, t, d: None)
    monkeypatch.setattr(vbr, "drop_disposable_db", lambda s, t, d: dropped_called.__setitem__("value", True))
    monkeypatch.setattr(vbr.subprocess, "run", fake_subprocess_run)

    summary = vbr.verify_backup_and_restore(src_cfg, tgt_cfg, trip_id=1)

    assert src_conn_holder["conn"].closed is True
    assert src_conn_holder["conn"].rolled_back is True
    assert summary["snapshot_id"] == "00000003-0000001A-1"
    assert len(summary["excluded_supabase_items"]) == 6
    assert summary["verified_trip"]["trip_code"] == "ABC12345"
    assert dropped_called["value"] is True

    dump_cmd, dump_env = commands_run[0]
    list_cmd, _ = commands_run[1]
    restore_cmd, restore_env = commands_run[2]
    assert dump_cmd[0] == "pg_dump"
    assert dump_env.get("PGPASSWORD") == src_cfg.password
    assert list_cmd[:2] == ["pg_restore", "--list"]
    assert restore_cmd[0] == "pg_restore"
    assert "--exit-on-error" in restore_cmd
    assert "--use-list" in restore_cmd
    assert restore_env.get("PGPASSWORD") == tgt_cfg.password


def test_unrelated_restore_failure_still_fails_and_cleans_up(monkeypatch):
    src_cfg = _sample_source_config()
    tgt_cfg = _sample_target_config()
    monkeypatch.setattr(vbr.shutil, "which", lambda name: f"/usr/bin/{name}")

    src_responses = [("snap-1",), (3,), (2,), (5,), (1,), (4,), (8,), (2,), (1, "ABC12345", "Alpine Trip"), (3,), (1,), (2,)]
    dropped_called = {"value": False}

    def fake_connect(host, port, user, password, dbname, autocommit=False):
        if host == src_cfg.host:
            return _FakeConnection(src_responses)
        return _FakeConnection([[("pgcrypto",)]])

    def fake_subprocess_run(cmd, env=None, capture_output=True, text=True, check=False):
        if cmd[:2] == ["pg_restore", "--list"]:
            return SimpleNamespace(returncode=0, stdout=SAMPLE_TOC_WITH_VAULT, stderr="")
        if cmd[0] == "pg_restore":
            return SimpleNamespace(
                returncode=1,
                stdout="",
                stderr='pg_restore: error: could not execute query: ERROR: relation "public.trips" does not exist',
            )
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(vbr, "_connect", fake_connect)
    monkeypatch.setattr(vbr, "create_disposable_db", lambda s, t, d: None)
    monkeypatch.setattr(vbr, "drop_disposable_db", lambda s, t, d: dropped_called.__setitem__("value", True))
    monkeypatch.setattr(vbr.subprocess, "run", fake_subprocess_run)

    with pytest.raises(RuntimeError, match="Command failed \\(pg_restore\\)"):
        vbr.verify_backup_and_restore(src_cfg, tgt_cfg, trip_id=1)

    assert dropped_called["value"] is True


def test_verify_backup_restore_cleans_up_on_row_mismatch(monkeypatch):
    src_cfg = _sample_source_config()
    tgt_cfg = _sample_target_config()
    monkeypatch.setattr(vbr.shutil, "which", lambda name: f"/usr/bin/{name}")

    src_responses = [("snap-1",), (3,), (2,), (5,), (1,), (4,), (8,), (2,), (1, "ABC12345", "Alpine Trip"), (3,), (1,), (2,)]
    dst_verify = [(3,), (0,), (5,), (1,), (4,), (8,), (2,), (1, "ABC12345", "Alpine Trip"), (3,), (1,), (2,)]
    dst_connect_index = {"count": 0}
    dropped_called = {"value": False}

    def fake_connect(host, port, user, password, dbname, autocommit=False):
        if host == src_cfg.host:
            return _FakeConnection(src_responses)
        dst_connect_index["count"] += 1
        if dst_connect_index["count"] == 1:
            return _FakeConnection([[("pgcrypto",)]])
        return _FakeConnection(dst_verify)

    def fake_subprocess_run(cmd, env=None, capture_output=True, text=True, check=False):
        if cmd[:2] == ["pg_restore", "--list"]:
            return SimpleNamespace(returncode=0, stdout=SAMPLE_TOC_WITH_VAULT, stderr="")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(vbr, "_connect", fake_connect)
    monkeypatch.setattr(vbr, "create_disposable_db", lambda s, t, d: None)
    monkeypatch.setattr(vbr, "drop_disposable_db", lambda s, t, d: dropped_called.__setitem__("value", True))
    monkeypatch.setattr(vbr.subprocess, "run", fake_subprocess_run)

    with pytest.raises(RuntimeError, match="Row count verification failed"):
        vbr.verify_backup_and_restore(src_cfg, tgt_cfg, trip_id=1)

    assert dropped_called["value"] is True
