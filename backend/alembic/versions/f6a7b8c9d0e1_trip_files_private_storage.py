"""Allow trip files to live in a private Supabase Storage bucket.

Revision ID: f6a7b8c9d0e1
Revises: e5f6a7b8c9d0

* `trip_files` keeps metadata and ownership. Bytes are stored either in the
  original `contents` column or in Storage at `storage_path` (exactly one).
* `content_type` records the server-verified MIME type.
* On Supabase, creates the private `trip-files` bucket with a 5 MiB limit and
  the allowed MIME types. No Storage policies are added: browsers never access
  the bucket directly; the backend uses the service-role key and issues
  short-lived signed URLs only after its own membership checks.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f6a7b8c9d0e1"
down_revision: Union[str, None] = "e5f6a7b8c9d0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

BUCKET = "trip-files"
MAX_FILE_BYTES = 5 * 1024 * 1024
ALLOWED_MIME_TYPES = ("application/pdf", "text/plain", "image/jpeg", "image/png", "image/webp")


def upgrade() -> None:
    with op.batch_alter_table("trip_files") as batch:
        batch.add_column(sa.Column("content_type", sa.String(100), nullable=True))
        batch.add_column(sa.Column("storage_path", sa.String(300), nullable=True))
        batch.alter_column("contents", existing_type=sa.LargeBinary(), nullable=True)
        batch.create_unique_constraint("uq_trip_files_storage_path", ["storage_path"])
        batch.create_check_constraint(
            "ck_trip_files_single_location", "(contents IS NULL) <> (storage_path IS NULL)",
        )

    if op.get_bind().dialect.name != "postgresql":
        return
    mime_types = ", ".join(f"'{mime}'" for mime in ALLOWED_MIME_TYPES)
    op.execute(
        f"""
        DO $$
        BEGIN
            IF to_regclass('storage.buckets') IS NOT NULL THEN
                INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
                VALUES ('{BUCKET}', '{BUCKET}', false, {MAX_FILE_BYTES}, ARRAY[{mime_types}])
                ON CONFLICT (id) DO UPDATE
                    SET public = false,
                        file_size_limit = EXCLUDED.file_size_limit,
                        allowed_mime_types = EXCLUDED.allowed_mime_types;
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    # Refuse rather than lose data: Storage-backed rows have no bytes to restore.
    stored = op.get_bind().execute(sa.text("SELECT count(*) FROM trip_files WHERE storage_path IS NOT NULL")).scalar()
    if stored:
        raise RuntimeError(
            f"{stored} trip file(s) live in Supabase Storage; move them back before downgrading."
        )
    with op.batch_alter_table("trip_files") as batch:
        batch.drop_constraint("ck_trip_files_single_location", type_="check")
        batch.drop_constraint("uq_trip_files_storage_path", type_="unique")
        batch.alter_column("contents", existing_type=sa.LargeBinary(), nullable=False)
        batch.drop_column("storage_path")
        batch.drop_column("content_type")
    # The private bucket is left in place: deleting it would destroy objects.
