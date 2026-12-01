"""Verify the convoy staging seed script can be safely rerun on local SQLite."""

from scripts.seed_convoy_data import SEED_PINGS, seed


def test_seed_script_is_idempotent_on_local_sqlite(tmp_path):
    database_path = tmp_path / "repeatable-seed.sqlite3"
    database_url = f"sqlite:///{database_path.as_posix()}"

    first_run = seed(db_url=database_url)
    second_run = seed(db_url=database_url)

    for result in (first_run, second_run):
        assert result["users"] == 4
        assert result["trips"] == 1
        assert result["memberships"] == 4
        assert result["demo_telemetry"] == len(SEED_PINGS)
        assert result["ghost_pings"] == 1

    # A normal second run must preserve all seed pings rather than insert
    # duplicates or clear existing rehearsal telemetry.
    assert second_run["inserted_pings"] == 0
    assert second_run["preserved_pings"] == len(SEED_PINGS)
