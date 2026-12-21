"""shared GitHub / GitLab connections

Revision ID: d8f1b3c6e4a5
Revises: c5e7a9b1d3f2
Create Date: 2026-12-20 15:00:00.000000

"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "d8f1b3c6e4a5"
down_revision: str | None = "c5e7a9b1d3f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "repo_connections",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("provider", sa.String(length=10), nullable=False),
        sa.Column("base_url", sa.String(length=300), nullable=False),
        sa.Column("owner", sa.String(length=200), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=True),
        sa.Column("token_encrypted", sa.String(length=2000), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("provider", "base_url", "owner", "company_id"),
    )
    op.create_index(
        op.f("ix_repo_connections_company_id"), "repo_connections", ["company_id"], unique=False
    )
    op.create_index(
        "uq_repo_connections_group_wide",
        "repo_connections",
        ["provider", "base_url", "owner"],
        unique=True,
        postgresql_where=sa.text("company_id IS NULL"),
    )
    # Existing links keep their own token.
    op.add_column("repo_links", sa.Column("connection_id", sa.Uuid(), nullable=True))
    op.create_index(
        op.f("ix_repo_links_connection_id"), "repo_links", ["connection_id"], unique=False
    )
    op.create_foreign_key(
        "repo_links_connection_id_fkey",
        "repo_links",
        "repo_connections",
        ["connection_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.alter_column(
        "repo_links", "token_encrypted", existing_type=sa.String(length=2000), nullable=True
    )


def downgrade() -> None:
    # Links get a copy of their connection's token.
    op.execute(
        "UPDATE repo_links SET token_encrypted = c.token_encrypted "
        "FROM repo_connections c WHERE c.id = repo_links.connection_id"
    )
    op.alter_column(
        "repo_links", "token_encrypted", existing_type=sa.String(length=2000), nullable=False
    )
    op.drop_constraint("repo_links_connection_id_fkey", "repo_links", type_="foreignkey")
    op.drop_index(op.f("ix_repo_links_connection_id"), table_name="repo_links")
    op.drop_column("repo_links", "connection_id")
    op.drop_index("uq_repo_connections_group_wide", table_name="repo_connections")
    op.drop_index(op.f("ix_repo_connections_company_id"), table_name="repo_connections")
    op.drop_table("repo_connections")
