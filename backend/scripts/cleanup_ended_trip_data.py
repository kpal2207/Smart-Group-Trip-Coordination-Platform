"""Run from backend with: RETENTION_DAYS=30 python -m scripts.cleanup_ended_trip_data --dry-run.

Also removes Supabase Storage objects queued for deletion (deleted trip files)
when TRIP_FILE_STORAGE=supabase. Schedule it daily, e.g. as a Render cron job.
"""

import argparse
import logging
import os


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Remove expired telemetry and closed SOS alerts from explicitly ended trips, "
        "and Storage objects of deleted trip files.",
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

        from app.models.storage_deletion import StorageDeletion
        from app.services.trip_file_storage import get_trip_file_storage, process_storage_deletions
        from sqlalchemy import func, select

        with SessionLocal() as db:
            clean_ended_trip_data(db, retention_days, dry_run=args.dry_run)
        if not args.dry_run:
            from app.services.rate_limits import delete_expired_counters

            with SessionLocal() as db:
                logger.info("Removed %d expired rate-limit counter(s)", delete_expired_counters(db))
        with SessionLocal() as db:
            queued = db.scalar(select(func.count()).select_from(StorageDeletion))
            storage = get_trip_file_storage()
            if args.dry_run or storage is None or not queued:
                logger.info("Storage deletion queue: %d object(s) pending%s", queued,
                            "" if storage else " (Storage not configured)")
            else:
                removed = process_storage_deletions(db, storage, limit=1000)
                logger.info("Storage deletion queue: removed %d of %d object(s)", removed, queued)
    except Exception:
        logger.exception("Ended-trip retention cleanup failed.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
