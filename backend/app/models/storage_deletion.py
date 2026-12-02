"""Durable queue of Supabase Storage objects whose database rows are gone.

A database trigger adds an entry whenever a Storage-backed ``trip_files`` row
is deleted, including deletions cascaded from a trip or done by hand in the
dashboard, so no object can silently become an orphan. The backend removes
queued objects right after a file is deleted and the cleanup script retries
anything left over.
"""

from sqlalchemy import DDL, Column, DateTime, Integer, String, UniqueConstraint, event, func, inspect

from app.database import Base


class StorageDeletion(Base):
    __tablename__ = "storage_deletion_queue"

    id = Column(Integer, primary_key=True)
    object_path = Column(String(300), nullable=False)
    enqueued_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    attempts = Column(Integer, nullable=False, server_default="0")
    last_error = Column(String(200))

    __table_args__ = (UniqueConstraint("object_path", name="uq_storage_deletion_queue_object_path"),)


TRIGGER_NAME = "trg_trip_files_enqueue_storage_delete"

SQLITE_TRIGGER = DDL(f"""
CREATE TRIGGER IF NOT EXISTS {TRIGGER_NAME}
AFTER DELETE ON trip_files
FOR EACH ROW WHEN OLD.storage_path IS NOT NULL
BEGIN
    INSERT OR IGNORE INTO storage_deletion_queue (object_path, enqueued_at, attempts)
    VALUES (OLD.storage_path, CURRENT_TIMESTAMP, 0);
END
""")

POSTGRES_TRIGGER_FUNCTION = """
CREATE OR REPLACE FUNCTION public.enqueue_trip_file_storage_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $f$
BEGIN
    IF OLD.storage_path IS NOT NULL THEN
        INSERT INTO public.storage_deletion_queue (object_path)
        VALUES (OLD.storage_path)
        ON CONFLICT (object_path) DO NOTHING;
    END IF;
    RETURN OLD;
END
$f$
"""
POSTGRES_TRIGGER = f"""
CREATE TRIGGER {TRIGGER_NAME}
AFTER DELETE ON public.trip_files
FOR EACH ROW EXECUTE FUNCTION public.enqueue_trip_file_storage_delete()
"""

def _creating_trip_files(ddl, target, bind, **kw) -> bool:
    checker = inspect(bind)
    return checker.has_table("trip_files") and checker.has_table("storage_deletion_queue")


# Tables created with metadata.create_all (tests) get the same trigger the
# migration installs. Partial creates (db_bootstrap's users table) skip it.
event.listen(Base.metadata, "after_create",
             SQLITE_TRIGGER.execute_if(dialect="sqlite", callable_=_creating_trip_files))
event.listen(Base.metadata, "after_create",
             DDL(POSTGRES_TRIGGER_FUNCTION).execute_if(dialect="postgresql", callable_=_creating_trip_files))
event.listen(Base.metadata, "after_create", DDL(
    f"DROP TRIGGER IF EXISTS {TRIGGER_NAME} ON public.trip_files; {POSTGRES_TRIGGER}"
).execute_if(dialect="postgresql", callable_=_creating_trip_files))
