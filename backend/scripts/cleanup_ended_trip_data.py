"""Run from backend with: RETENTION_DAYS=30 python -m scripts.cleanup_ended_trip_data --dry-run."""

import argparse
import logging
import os


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Remove expired telemetry and closed SOS alerts from explicitly ended trips.",
        epilog="Set RETENTION_DAYS in the environment (default: 30). "
        "Without --dry-run, matching rows are permanently deleted from the configured database.",
    )
    parser.add_argument("--dry-run", action="store_true", help="Show eligible row counts without deleting.")
    args = parser.parse_args(argv)

    try:
        retention_days = int(os.environ.get("RETENTION_DAYS", "30"))
        if retention_days < 1:
            raise ValueError
    except ValueError:
        parser.error("RETENTION_DAYS must be a positive integer.")

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    logger = logging.getLogger(__name__)
    try:
        from app.database import SessionLocal
        from app.services.retention import clean_ended_trip_data

        with SessionLocal() as db:
            clean_ended_trip_data(db, retention_days, dry_run=args.dry_run)
    except Exception:
        logger.exception("Ended-trip retention cleanup failed.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
