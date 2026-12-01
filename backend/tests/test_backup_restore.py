"""Tests for automated PostgreSQL backup & restore verification script."""

from pathlib import Path
from types import SimpleNamespace

import pytest

from scripts import run_backup_restore_docker as docker_runner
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

SAMPLE_TOC_WITH_SUPABASE_RLS = """\
20; 2615 20000 SCHEMA - auth postgres
21; 1255 20001 FUNCTION auth jwt() postgres
22; 2615 20002 SCHEMA - realtime postgres
23; 1259 20003 TABLE realtime messages postgres
24; 0 0 POLICY realtime messages sos_members_select_private_channel postgres
25; 0 0 POLICY public sos_alerts sos_alerts_members_select postgres
26; 0 0 ROW SECURITY public sos_alerts postgres
27; 0 0 PUBLICATION - supabase_realtime postgres
28; 0 0 POLICY public trips application_policy postgres
30; 1259 20004 TABLE public trips postgres
31; 1259 20004 TABLE DATA public trips postgres
"""

SAMPLE_TOC_WITH_SCHEMA_DEPENDENCIES = """\
40; 2615 20010 SCHEMA - realtime postgres
41; 1259 20011 TABLE realtime messages postgres
42; 2606 20012 CHECK CONSTRAINT realtime messages_payload_exclusive postgres
43; 1259 20013 INDEX realtime messages_payload_idx postgres
44; 2620 20014 TRIGGER realtime messages messages_payload_trigger postgres
45; 0 0 SEQUENCE OWNED BY auth refresh_tokens postgres
46; 0 0 SEQUENCE SET auth refresh_tokens_id_seq postgres
47; 0 0 ACL - TABLE auth refresh_tokens postgres
48; 0 0 COMMENT - TABLE realtime messages postgres
49; 0 0 ACL - SCHEMA auth postgres
50; 0 0 COMMENT - SCHEMA realtime postgres
51; 2606 20015 CHECK CONSTRAINT public trips trip_cost_positive postgres
52; 1259 20016 INDEX public trips_trip_code_idx postgres
53; 2620 20017 TRIGGER public trips trip_update_trigger postgres
54; 0 0 SEQUENCE OWNED BY public trips postgres
55; 0 0 SEQUENCE SET public trips_id_seq postgres
56; 0 0 ACL - TABLE public trips postgres
57; 0 0 COMMENT - TABLE public trips postgres
58; 0 0 ACL - SCHEMA public postgres
59; 0 0 COMMENT - SCHEMA public postgres
"""


class _FakeCursor:
    def __init__(self, responses, server_version="17.12"):
        self._responses = responses
        self._current = None
        self._server_version = server_version

    def execute(self, query, params=None):
        q = str(query)
        if q == "SHOW server_version":
            self._current = (self._server_version,)
            return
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
    def __init__(self, responses, server_version="17.12"):
        self._responses = list(responses)
        self.server_version = server_version
        self.autocommit = False
        self.closed = False
        self.rolled_back = False

    def cursor(self):
        return _FakeCursor(self._responses, self.server_version)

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


def test_filter_toc_excludes_only_supabase_schema_and_known_sos_rls_dependencies():
    filtered, excluded = vbr.filter_toc_for_target(
        SAMPLE_TOC_WITH_SUPABASE_RLS,
        available_extensions={"pgcrypto", "plpgsql"},
    )

    active_lines = [line for line in filtered.splitlines() if line.strip() and not line.startswith(";")]
    assert len(excluded) == 8
    assert any("FUNCTION auth jwt()" in item for item in excluded)
    assert any("TABLE realtime messages" in item for item in excluded)
    assert any("POLICY public sos_alerts sos_alerts_members_select" in item for item in excluded)
    assert any("ROW SECURITY public sos_alerts" in item for item in excluded)
    assert any("PUBLICATION - supabase_realtime" in item for item in excluded)
    assert any("POLICY public trips application_policy" in item for item in active_lines)
    assert any("TABLE public trips" in item for item in active_lines)
    assert any("TABLE DATA public trips" in item for item in active_lines)


def test_filter_toc_excludes_sequence_entries_only_for_excluded_schema():
    auth_owned_by = "; 0 0 SEQUENCE OWNED BY auth refresh_tokens postgres"
    auth_sequence_set = "; 0 0 SEQUENCE SET auth refresh_tokens_id_seq postgres"
    public_owned_by = "31; 0 0 SEQUENCE OWNED BY public trips postgres"
    public_sequence_set = "32; 0 0 SEQUENCE SET public trips_id_seq postgres"
    actual_format_auth_sequence_set = "33; 0 0 SEQUENCE SET auth refresh_tokens_id_seq postgres"
    toc = "\n".join(
        (
            auth_owned_by,
            auth_sequence_set,
            public_owned_by,
            public_sequence_set,
            actual_format_auth_sequence_set,
        )
    )

    filtered, excluded = vbr.filter_toc_for_target(
        f"{toc}\n",
        available_extensions={"pgcrypto", "plpgsql", "supabase_vault"},
    )

    assert excluded == [auth_owned_by, auth_sequence_set, actual_format_auth_sequence_set]
    filtered_lines = filtered.splitlines()
    assert public_owned_by in filtered_lines
    assert public_sequence_set in filtered_lines
    assert not any(
        entry in filtered_lines
        for entry in (auth_owned_by, auth_sequence_set, actual_format_auth_sequence_set)
    )


def test_filter_toc_excludes_realtime_index_attach_partition_entry():
    # pg_restore emits INDEX ATTACH for partitioned indexes. Filter it with
    # the managed realtime schema so it cannot reference an omitted schema.
    toc = """\\
40; 2615 20010 SCHEMA - realtime postgres
41; 1259 20011 TABLE realtime messages postgres
42; 0 0 INDEX ATTACH realtime messages messages_pkey messages_2026_11_28_pkey postgres
43; 1259 20012 TABLE public trips postgres
"""
    filtered, excluded = vbr.filter_toc_for_target(
        toc, available_extensions={"pgcrypto", "plpgsql", "supabase_vault"}
    )
    assert len(excluded) == 3
    assert any("INDEX ATTACH realtime messages" in item for item in excluded)
    active = [line for line in filtered.splitlines() if line.strip() and not line.startswith(";")]
    assert any("TABLE public trips" in line for line in active)
    assert not any("INDEX ATTACH realtime" in line for line in active)


def test_filter_toc_excludes_schema_dependencies_but_keeps_public_entries():
    filtered, excluded = vbr.filter_toc_for_target(
        SAMPLE_TOC_WITH_SCHEMA_DEPENDENCIES,
        available_extensions={"pgcrypto", "plpgsql", "supabase_vault"},
    )
    filtered_lines = set(filtered.splitlines())

    assert len(excluded) == 11
    for descriptor in (
        "SCHEMA - realtime",
        "TABLE realtime messages",
        "CHECK CONSTRAINT realtime messages_payload_exclusive",
        "INDEX realtime messages_payload_idx",
        "TRIGGER realtime messages",
        "SEQUENCE OWNED BY auth refresh_tokens",
        "SEQUENCE SET auth refresh_tokens_id_seq",
        "ACL - TABLE auth refresh_tokens",
        "COMMENT - TABLE realtime messages",
        "ACL - SCHEMA auth",
        "COMMENT - SCHEMA realtime",
    ):
        assert any(descriptor in line for line in excluded)

    for line in SAMPLE_TOC_WITH_SCHEMA_DEPENDENCIES.splitlines():
        if " public " in line:
            assert line in filtered_lines


def test_fails_explicitly_when_pg_tools_missing(monkeypatch):
    monkeypatch.setattr(vbr.shutil, "which", lambda name: None)
    with pytest.raises(RuntimeError, match="pg_dump"):
        vbr.verify_backup_and_restore(_sample_source_config(), _sample_target_config())


def test_postgres17_client_requirement_rejects_other_major(monkeypatch):
    monkeypatch.setattr(vbr.shutil, "which", lambda name: f"C:\\PostgreSQL\\{name}.exe")
    commands_run = []

    def fake_subprocess_run(cmd, capture_output=True, text=True, check=False):
        commands_run.append(cmd)
        return SimpleNamespace(
            returncode=0,
            stdout="pg_dump (PostgreSQL) 19.0\n",
            stderr="",
        )

    monkeypatch.setattr(vbr.subprocess, "run", fake_subprocess_run)

    with pytest.raises(RuntimeError, match="pg_dump must be PostgreSQL 17"):
        vbr.validate_postgres17_client_tools()

    assert len(commands_run) == 1


def test_postgres17_server_requirement_rejects_other_major():
    with pytest.raises(RuntimeError, match="Source PostgreSQL server must be major version 17"):
        vbr.require_postgres17_server(
            _FakeConnection([], server_version="16.12"),
            "source",
        )


def test_verify_backup_restore_uses_consistent_snapshot_filters_vault_and_cleans_up(
    monkeypatch, capsys
):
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
    supabase_membership = (
        "310; 6106 21030 PUBLICATION TABLE public supabase_realtime notifications postgres"
    )
    app_membership = (
        "311; 6106 21031 PUBLICATION TABLE public app_publication notifications postgres"
    )
    toc_with_publications = "\n".join(
        (SAMPLE_TOC_WITH_VAULT, supabase_membership, app_membership)
    )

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
        if cmd[-1] == "--version":
            binary = cmd[0].rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
            return SimpleNamespace(returncode=0, stdout=f"{binary} (PostgreSQL) 17.12\n", stderr="")
        if Path(cmd[0]).name == "pg_dump":
            assert src_conn_holder["conn"].closed is False
            assert "--snapshot" in cmd
            assert "00000003-0000001A-1" in cmd
            return SimpleNamespace(returncode=0, stdout="", stderr="")
        if Path(cmd[0]).name == "pg_restore" and "--list" in cmd:
            return SimpleNamespace(returncode=0, stdout=toc_with_publications, stderr="")
        if Path(cmd[0]).name == "pg_restore" and "--dbname" in cmd:
            assert "--exit-on-error" in cmd
            toc_list_path = Path(cmd[cmd.index("--use-list") + 1])
            filtered_toc = toc_list_path.read_text(encoding="utf-8")
            assert (
                f"; EXCLUDED (Supabase-managed, outside verification scope): "
                f"{supabase_membership}"
            ) in filtered_toc
            assert app_membership in filtered_toc
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(vbr, "_connect", fake_connect)
    monkeypatch.setattr(vbr, "create_disposable_db", lambda s, t, d: None)
    monkeypatch.setattr(vbr, "drop_disposable_db", lambda s, t, d: dropped_called.__setitem__("value", True))
    monkeypatch.setattr(vbr.subprocess, "run", fake_subprocess_run)

    summary = vbr.verify_backup_and_restore(src_cfg, tgt_cfg, trip_id=1)

    assert src_conn_holder["conn"].closed is True
    assert src_conn_holder["conn"].rolled_back is True
    assert summary["snapshot_id"] == "00000003-0000001A-1"
    assert len(summary["excluded_supabase_items"]) == 7
    assert summary["source_server_version"] == "17.12"
    assert summary["target_server_version"] == "17.12"
    assert all("17.12" in version for version in summary["client_versions"].values())
    assert summary["verified_trip"]["trip_code"] == "ABC12345"
    assert dropped_called["value"] is True
    publication_diagnostics = capsys.readouterr().out
    assert f"Publication TOC EXCLUDED: {supabase_membership}" in publication_diagnostics
    assert f"Publication TOC RETAINED: {app_membership}" in publication_diagnostics

    dump_cmd, dump_env = next(
        item for item in commands_run
        if Path(item[0][0]).name == "pg_dump" and "--snapshot" in item[0]
    )
    list_cmd, _ = next(
        item for item in commands_run
        if Path(item[0][0]).name == "pg_restore" and "--list" in item[0]
    )
    restore_cmd, restore_env = next(
        item for item in commands_run
        if Path(item[0][0]).name == "pg_restore" and "--dbname" in item[0]
    )
    assert Path(dump_cmd[0]).name == "pg_dump"
    assert dump_env.get("PGPASSWORD") == src_cfg.password
    assert Path(list_cmd[0]).name == "pg_restore"
    assert "--list" in list_cmd
    assert Path(restore_cmd[0]).name == "pg_restore"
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
        if cmd[-1] == "--version":
            binary = cmd[0].rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
            return SimpleNamespace(returncode=0, stdout=f"{binary} (PostgreSQL) 17.12\n", stderr="")
        if Path(cmd[0]).name == "pg_restore" and "--list" in cmd:
            return SimpleNamespace(returncode=0, stdout=SAMPLE_TOC_WITH_VAULT, stderr="")
        if Path(cmd[0]).name == "pg_restore":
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
        if cmd[-1] == "--version":
            binary = cmd[0].rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
            return SimpleNamespace(returncode=0, stdout=f"{binary} (PostgreSQL) 17.12\n", stderr="")
        if Path(cmd[0]).name == "pg_restore" and "--list" in cmd:
            return SimpleNamespace(returncode=0, stdout=SAMPLE_TOC_WITH_VAULT, stderr="")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(vbr, "_connect", fake_connect)
    monkeypatch.setattr(vbr, "create_disposable_db", lambda s, t, d: None)
    monkeypatch.setattr(vbr, "drop_disposable_db", lambda s, t, d: dropped_called.__setitem__("value", True))
    monkeypatch.setattr(vbr.subprocess, "run", fake_subprocess_run)

    with pytest.raises(RuntimeError, match="Row count verification failed"):
        vbr.verify_backup_and_restore(src_cfg, tgt_cfg, trip_id=1)

    assert dropped_called["value"] is True


def _write_docker_target_config(path):
    path.write_text(
        "BACKUP_TARGET_HOST=127.0.0.1\n"
        "BACKUP_TARGET_PORT=5433\n"
        "BACKUP_TARGET_USER=postgres\n"
        "BACKUP_TARGET_PASSWORD=postgres\n"
        "BACKUP_TARGET_ADMIN_DB=postgres\n"
        "BACKUP_TARGET_DB_PREFIX=tripmanager_restore_verify\n",
        encoding="utf-8",
    )
    return path


@pytest.mark.parametrize("verifier_returncode", [0, 1])
def test_docker_runner_cleans_container_and_volume_after_verifier_exit(
    monkeypatch, tmp_path, verifier_returncode
):
    target_env_file = _write_docker_target_config(tmp_path / ".env.backup-restore")
    commands_run = []

    def fake_subprocess_run(command, capture_output=True, text=True, check=False):
        commands_run.append(command)
        if command[0] == "docker" and "ps" in command:
            return SimpleNamespace(returncode=0, stdout="", stderr="")
        if command[0] == "docker":
            return SimpleNamespace(returncode=0, stdout="", stderr="")
        return SimpleNamespace(returncode=verifier_returncode, stdout="", stderr="restore failed")

    monkeypatch.setattr(docker_runner.subprocess, "run", fake_subprocess_run)

    if verifier_returncode:
        with pytest.raises(RuntimeError, match="Command failed"):
            docker_runner.run_disposable_target(trip_id=17, target_env_file=target_env_file)
    else:
        docker_runner.run_disposable_target(trip_id=17, target_env_file=target_env_file)

    assert [command[command.index("compose") + 1] for command in commands_run[:1]] == [
        "--project-name",
    ]
    assert commands_run[3][-3:] == ["up", "--detach", "--wait"]
    assert "--trip-id" in commands_run[4]
    assert commands_run[-1][-3:] == ["down", "--volumes", "--remove-orphans"]


def test_docker_runner_refuses_existing_project_without_removing_it(monkeypatch, tmp_path):
    target_env_file = _write_docker_target_config(tmp_path / ".env.backup-restore")
    commands_run = []

    def fake_subprocess_run(command, capture_output=True, text=True, check=False):
        commands_run.append(command)
        return SimpleNamespace(returncode=0, stdout="existing-container\n", stderr="")

    monkeypatch.setattr(docker_runner.subprocess, "run", fake_subprocess_run)

    with pytest.raises(RuntimeError, match="Refusing to reuse or remove existing Docker resources"):
        docker_runner.run_disposable_target(target_env_file=target_env_file)

    assert len(commands_run) == 1


def test_filter_toc_excludes_pg17_supabase_publication_entries_only():
    supabase_publication = "1; 6106 21001 PUBLICATION - supabase_realtime postgres"
    supabase_comment = "2; 6106 21001 COMMENT - PUBLICATION supabase_realtime postgres"
    supabase_acl = "3; 0 0 ACL - PUBLICATION supabase_realtime postgres"
    supabase_table = "4; 6106 21002 PUBLICATION TABLE public supabase_realtime notifications postgres"
    app_publication_table = "5; 6106 21003 PUBLICATION TABLE public app_publication notifications postgres"
    realtime_table_member = "6; 6106 21004 PUBLICATION TABLE realtime app_publication messages postgres"
    supabase_schema_member = "7; 6106 21005 PUBLICATION TABLES IN SCHEMA realtime supabase_realtime realtime postgres"
    app_schema_member = "8; 6106 21006 PUBLICATION TABLES IN SCHEMA public app_publication public postgres"
    app_acl = "9; 0 0 ACL - PUBLICATION app_publication postgres"
    app_table = "10; 1259 21007 TABLE public notifications postgres"
    toc = "\n".join(
        (
            supabase_publication,
            supabase_comment,
            supabase_acl,
            supabase_table,
            app_publication_table,
            realtime_table_member,
            supabase_schema_member,
            app_schema_member,
            app_acl,
            app_table,
        )
    )

    filtered, excluded = vbr.filter_toc_for_target(toc, available_extensions={"pgcrypto", "plpgsql"})
    active = [line for line in filtered.splitlines() if line and not line.startswith(";")]

    assert excluded == [
        supabase_publication,
        supabase_comment,
        supabase_acl,
        supabase_table,
        realtime_table_member,
        supabase_schema_member,
    ]
    assert app_publication_table in active
    assert app_schema_member in active
    assert app_acl in active
    assert app_table in active
