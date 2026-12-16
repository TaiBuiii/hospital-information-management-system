"""Hosted deployment: uploads can be stored in the database, and every table has row-level security.

Row-level security without any policy blocks every role except the table owner. The application connects as
the owner; Supabase's public API roles (anon, authenticated) therefore cannot read a single row.
A new table needs the same ALTER TABLE in its own migration (tests/test_hosting.py checks).

Revision ID: c3d4e5f6a7b8
Revises: b1a2c3d4e5f6
"""

import sqlalchemy as sa

from alembic import op

revision = "c3d4e5f6a7b8"
down_revision = "b1a2c3d4e5f6"
branch_labels = None
depends_on = None

_EACH_TABLE = """
DO $$ DECLARE name text;
BEGIN
  FOR name IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() LOOP
    EXECUTE format('ALTER TABLE %I {action} ROW LEVEL SECURITY', name);
  END LOOP;
END $$;
"""


def upgrade() -> None:
    op.add_column("imaging_result_image", sa.Column("content", sa.LargeBinary(), nullable=True))
    op.execute(_EACH_TABLE.format(action="ENABLE"))


def downgrade() -> None:
    op.execute(_EACH_TABLE.format(action="DISABLE"))
    op.drop_column("imaging_result_image", "content")
