"""Run backup/restore verification against an isolated, temporary PostgreSQL 17 target."""

from __future__ import annotations

import argparse
from pathlib import Path
import subprocess
import sys

BACKEND_DIR = Path(__file__).resolve().parent.parent
COMPOSE_FILE = BACKEND_DIR / "docker-compose.backup-restore.yml"
VERIFY_SCRIPT = BACKEND_DIR / "scripts" / "verify_backup_restore.py"
TARGET_ENV_FILE = BACKEND_DIR / ".env.backup-restore"
COMPOSE_PROJECT = "tripmanager-backup-restore"

if __package__:
    from .verify_backup_restore import load_target_config
else:
    from verify_backup_restore import load_target_config


def _run_checked(command: list[str]) -> str:
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or f"exit code {result.returncode}").strip()
        raise RuntimeError(f"Command failed ({command[0]}): {detail}")
    if result.stdout:
        print(result.stdout, end="")
    if result.stderr:
        print(result.stderr, end="", file=sys.stderr)
    return result.stdout


def _validate_local_target(target_env_file: Path) -> None:
    config = load_target_config(target_env_file)
    expected = ("127.0.0.1", 5433, "postgres", "postgres", "postgres")
    actual = (
        config.host,
        config.port,
        config.user,
        config.password,
        config.admin_database,
    )
    if actual != expected:
        raise RuntimeError(
            "The Docker runner requires BACKUP_TARGET_HOST=127.0.0.1, "
            "BACKUP_TARGET_PORT=5433, BACKUP_TARGET_USER=postgres, "
            "BACKUP_TARGET_PASSWORD=postgres, and BACKUP_TARGET_ADMIN_DB=postgres."
        )


def run_disposable_target(
    trip_id: int | None = None,
    target_env_file: Path = TARGET_ENV_FILE,
) -> None:
    """Start the isolated target, run verification, and remove its container and volume."""
    _validate_local_target(target_env_file)
    compose = [
        "docker",
        "compose",
        "--project-name",
        COMPOSE_PROJECT,
        "--file",
        str(COMPOSE_FILE),
    ]

    resource_checks = (
        compose + ["ps", "--all", "--quiet"],
        [
            "docker",
            "volume",
            "ls",
            "--quiet",
            "--filter",
            f"label=com.docker.compose.project={COMPOSE_PROJECT}",
        ],
        [
            "docker",
            "network",
            "ls",
            "--quiet",
            "--filter",
            f"label=com.docker.compose.project={COMPOSE_PROJECT}",
        ],
    )
    for check_command in resource_checks:
        if _run_checked(check_command).strip():
            raise RuntimeError(
                f"Refusing to reuse or remove existing Docker resources for project {COMPOSE_PROJECT!r}."
            )

    primary_error: BaseException | None = None
    setup_attempted = False
    try:
        setup_attempted = True
        _run_checked(compose + ["up", "--detach", "--wait"])
        verify_command = [
            sys.executable,
            str(VERIFY_SCRIPT),
            "--target-env",
            str(target_env_file),
        ]
        if trip_id is not None:
            verify_command.extend(["--trip-id", str(trip_id)])
        _run_checked(verify_command)
    except BaseException as exc:
        primary_error = exc
    finally:
        if setup_attempted:
            try:
                _run_checked(compose + ["down", "--volumes", "--remove-orphans"])
            except Exception as cleanup_error:
                if primary_error is None:
                    raise RuntimeError(
                        f"Failed to clean up disposable Docker target: {cleanup_error}"
                    ) from cleanup_error
                print(
                    f"WARNING: Disposable Docker target cleanup failed: {cleanup_error}",
                    file=sys.stderr,
                )

    if primary_error is not None:
        raise primary_error


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Run backup/restore verification with a temporary local PostgreSQL 17 target."
    )
    parser.add_argument("--trip-id", type=int, default=None)
    parser.add_argument(
        "--target-env",
        type=Path,
        default=TARGET_ENV_FILE,
        help="Target config file (must point to this runner's local Docker target).",
    )
    args = parser.parse_args(argv)

    try:
        run_disposable_target(trip_id=args.trip_id, target_env_file=args.target_env)
    except Exception as exc:
        print(f"DISPOSABLE BACKUP/RESTORE RUN FAILED: {exc}", file=sys.stderr)
        return 1

    print("Disposable PostgreSQL container and volume cleaned up.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
