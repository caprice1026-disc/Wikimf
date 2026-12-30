"""One-time, browser-bound OIDC requests. Existing identities are not merged."""
from alembic import op
import sqlalchemy as sa

revision = "0005_oidc_flows"
down_revision = "0004_auth_boundaries"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "oidc_flows",
        sa.Column("state_hash", sa.String(64), primary_key=True),
        sa.Column("nonce", sa.String(64), nullable=False),
        sa.Column("verifier", sa.String(128), nullable=False),
        sa.Column("return_to", sa.String(2000), nullable=False),
        sa.Column("session_hash", sa.String(64)),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_oidc_flows_started_at", "oidc_flows", ["started_at"])


def downgrade():
    op.drop_table("oidc_flows")
