"""Queue Storage objects for deletion whenever their trip file row is deleted.

Revision ID: b8c9d0e1f2a3
Revises: a7b8c9d0e1f2

A trigger on ``trip_files`` records the object path of every deleted
Storage-backed row, including rows removed by ``ON DELETE CASCADE`` from a
deleted trip, so the backend can reliably remove the object afterwards.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa



revision: str = "b8c9d0e1f2a3"
down_revision: Union[str, None] = "a7b8c9d0e1f2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Copied from app/models/storage_deletion.py at the time of this revision.
TRIGGER_NAME = "trg_trip_files_enqueue_storage_delete"

SQLITE_TRIGGER = f"""
CREATE TRIGGER IF NOT EXISTS {TRIGGER_NAME}
AFTER DELETE ON trip_files
FOR EACH ROW WHEN OLD.storage_path IS NOT NULL
BEGIN
    INSERT OR IGNORE INTO storage_deletion_queue (object_path, enqueued_at, attempts)
    VALUES (OLD.storage_path, CURRENT_TIMESTAMP, 0);
END
"""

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


def upgrade() -> None:
    op.create_table(
        "storage_deletion_queue",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("object_path", sa.String(300), nullable=False),
        sa.Column("enqueued_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.String(200)),
        sa.UniqueConstraint("object_path", name="uq_storage_deletion_queue_object_path"),
    )
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute(POSTGRES_TRIGGER_FUNCTION)
        op.execute(POSTGRES_TRIGGER)
        # Same access strategy as every other application table (e5f6a7b8c9d0):
        # RLS on, no Data API privileges. Only the backend touches the queue.
        op.execute("ALTER TABLE public.storage_deletion_queue ENABLE ROW LEVEL SECURITY")
        op.execute("""
            DO $$
            BEGIN
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
                   AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                    REVOKE ALL ON TABLE public.storage_deletion_queue FROM anon, authenticated;
                    REVOKE ALL ON SEQUENCE public.storage_deletion_queue_id_seq FROM anon, authenticated;
                    REVOKE ALL ON FUNCTION public.enqueue_trip_file_storage_delete() FROM PUBLIC, anon, authenticated;
                END IF;
            END $$;
        """)
    elif bind.dialect.name == "sqlite":
        op.execute(SQLITE_TRIGGER)


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute(f"DROP TRIGGER IF EXISTS {TRIGGER_NAME} ON public.trip_files")
        op.execute("DROP FUNCTION IF EXISTS public.enqueue_trip_file_storage_delete()")
    elif bind.dialect.name == "sqlite":
        op.execute(f"DROP TRIGGER IF EXISTS {TRIGGER_NAME}")
    op.drop_table("storage_deletion_queue")
