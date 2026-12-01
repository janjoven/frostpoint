"""Selected admin pages for staff members."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0008"
down_revision = "0007"


def upgrade():
    if "page_access" not in {column["name"] for column in sa.inspect(op.get_bind()).get_columns("accounts")}:
        op.add_column("accounts", sa.Column("page_access", JSONB, nullable=True))


def downgrade():
    op.drop_column("accounts", "page_access")
