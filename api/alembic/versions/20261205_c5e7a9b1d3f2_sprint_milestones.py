"""one milestone per linked repository for each sprint

Revision ID: c5e7a9b1d3f2
Revises: b2d4f6a8c013
Create Date: 2026-12-05 05:00:00.000000

"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "c5e7a9b1d3f2"
down_revision: str | None = "b2d4f6a8c013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "sprint_milestones",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("sprint_id", sa.Uuid(), nullable=False),
        sa.Column("repo_link_id", sa.Uuid(), nullable=False),
        sa.Column("milestone_number", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["repo_link_id"], ["repo_links.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["sprint_id"], ["sprints.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("repo_link_id", "milestone_number"),
        sa.UniqueConstraint("sprint_id", "repo_link_id"),
    )
    op.create_index(
        op.f("ix_sprint_milestones_repo_link_id"),
        "sprint_milestones",
        ["repo_link_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_sprint_milestones_sprint_id"), "sprint_milestones", ["sprint_id"], unique=False
    )
    op.execute(
        "INSERT INTO sprint_milestones (id, sprint_id, repo_link_id, milestone_number) "
        "SELECT gen_random_uuid(), id, repo_link_id, milestone_number FROM sprints "
        "WHERE repo_link_id IS NOT NULL AND milestone_number IS NOT NULL"
    )
    op.drop_constraint("sprints_repo_link_id_fkey", "sprints", type_="foreignkey")
    op.drop_index(op.f("ix_sprints_repo_link_id"), table_name="sprints")
    op.drop_column("sprints", "milestone_number")
    op.drop_column("sprints", "repo_link_id")


def downgrade() -> None:
    op.add_column("sprints", sa.Column("repo_link_id", sa.Uuid(), nullable=True))
    op.add_column("sprints", sa.Column("milestone_number", sa.Integer(), nullable=True))
    op.create_index(op.f("ix_sprints_repo_link_id"), "sprints", ["repo_link_id"], unique=False)
    op.create_foreign_key(
        "sprints_repo_link_id_fkey",
        "sprints",
        "repo_links",
        ["repo_link_id"],
        ["id"],
        ondelete="SET NULL",
    )
    # Keep the milestone of the earliest linked repository.
    op.execute(
        "UPDATE sprints SET repo_link_id = m.repo_link_id, milestone_number = m.milestone_number "
        "FROM (SELECT DISTINCT ON (sm.sprint_id) sm.sprint_id, sm.repo_link_id, sm.milestone_number "
        "FROM sprint_milestones sm JOIN repo_links rl ON rl.id = sm.repo_link_id "
        "ORDER BY sm.sprint_id, rl.created_at) AS m WHERE m.sprint_id = sprints.id"
    )
    op.drop_index(op.f("ix_sprint_milestones_sprint_id"), table_name="sprint_milestones")
    op.drop_index(op.f("ix_sprint_milestones_repo_link_id"), table_name="sprint_milestones")
    op.drop_table("sprint_milestones")
