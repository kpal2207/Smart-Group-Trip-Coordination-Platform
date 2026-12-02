"""Remove expired telemetry and closed SOS alerts from explicitly ended trips."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import logging
from time import perf_counter

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models.convoy_telemetry import ConvoyTelemetry
from app.models.sos import SOSAlert, SOSStatus
from app.models.trip import Trip, TripStatus


logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class RetentionResult:
    cutoff: datetime
    telemetry_count: int
    sos_count: int
    dry_run: bool


def clean_ended_trip_data(
    db: Session,
    retention_days: int,
    *,
    dry_run: bool = False,
    now: datetime | None = None,
) -> RetentionResult:
    """Count or delete eligible rows in a transaction this function owns.

    Pass a session with no active transaction. Even a prior SELECT can start
    a transaction through SQLAlchemy autobegin. This function commits on
    success and rolls back both operations on failure, including for dry runs.

    A trip must be explicitly marked ended. For SOS, the age is measured
    from resolved_at, which the resolve and cancel endpoints both set.
    Alerts without a known closure timestamp are retained.
    """
    if type(retention_days) is not int or retention_days < 1:
        raise ValueError("RETENTION_DAYS must be a positive integer.")

    clock = datetime.now(timezone.utc) if now is None else now
    if clock.utcoffset() is None:
        raise ValueError("The retention clock must be timezone-aware.")
    try:
        cutoff = clock.astimezone(timezone.utc) - timedelta(days=retention_days)
    except OverflowError as error:
        raise ValueError("RETENTION_DAYS is too large to calculate a cutoff.") from error

    if db.in_transaction():
        raise RuntimeError("Retention cleanup requires a session with no active transaction.")

    ended_trip_ids = select(Trip.id).where(Trip.trip_status == TripStatus.ended.value)
    targets = (
        (ConvoyTelemetry, (
            ConvoyTelemetry.trip_id.in_(ended_trip_ids),
            ConvoyTelemetry.recorded_at < cutoff,
        )),
        (SOSAlert, (
            SOSAlert.trip_id.in_(ended_trip_ids),
            SOSAlert.status.in_((SOSStatus.resolved, SOSStatus.cancelled)),
            SOSAlert.resolved_at < cutoff,
        )),
    )
    operation = "count" if dry_run else "delete"
    started = perf_counter()
    counts = []
    with db.begin():
        for model, criteria in targets:
            query_started = perf_counter()
            if dry_run:
                count = db.scalar(select(func.count()).select_from(model).where(*criteria))
            else:
                statement = delete(model).where(*criteria).execution_options(synchronize_session=False)
                count = db.execute(statement).rowcount
            counts.append(count)
            logger.info(
                "Retention %s query table=%s rows=%d elapsed_ms=%.2f",
                operation, model.__tablename__, count, (perf_counter() - query_started) * 1000,
            )

    telemetry_count, sos_count = counts
    logger.info(
        "Retention completed dry_run=%s cutoff=%s telemetry=%d sos=%d elapsed_ms=%.2f",
        dry_run, cutoff.isoformat(), telemetry_count, sos_count, (perf_counter() - started) * 1000,
    )
    return RetentionResult(cutoff, telemetry_count, sos_count, dry_run)
