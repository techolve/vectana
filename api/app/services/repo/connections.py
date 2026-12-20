"""Which shared connections a project may use, and which repositories a
connection covers."""

from sqlmodel import col, or_, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.access import Actor
from app.models.project import Project
from app.models.repo import RepoConnection


def usable(connection: RepoConnection, project: Project, actor: Actor) -> bool:
    """Partner (BP) users never get at the company's tokens, even as project
    managers: a connection reaches more repositories than their project's."""
    return not actor.is_partner and connection.company_id in (None, project.company_id)


async def for_project(
    session: AsyncSession, project: Project, actor: Actor
) -> list[RepoConnection]:
    if actor.is_partner:
        return []
    rows = await session.exec(
        select(RepoConnection)
        .where(
            or_(
                col(RepoConnection.company_id).is_(None),
                col(RepoConnection.company_id) == project.company_id,
            )
        )
        .order_by(
            col(RepoConnection.provider), col(RepoConnection.base_url), col(RepoConnection.owner)
        )
    )
    return list(rows.all())


def covers(connection: RepoConnection, repo: str) -> bool:
    """Owner and group names are case-insensitive on both providers."""
    if {".", ".."} & set(repo.split("/")):
        return False  # "owner/../other/repo" would leave the owner
    owner = connection.owner.lower()
    return not owner or repo.lower().startswith(f"{owner}/")


def covering(
    connections: list[RepoConnection], provider: str, base_url: str | None, repo: str
) -> list[RepoConnection]:
    """Connections that cover the repository, best first: the narrowest owner,
    then the company's own before a group-wide one."""
    found = [
        c
        for c in connections
        if c.provider == provider
        and (base_url is None or c.base_url == base_url.rstrip("/"))
        and covers(c, repo)
    ]
    return sorted(found, key=lambda c: (-len(c.owner), c.company_id is None))
