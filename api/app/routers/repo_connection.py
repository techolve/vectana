"""Shared GitHub / GitLab connections: administrators register the token of a
GitHub owner or a GitLab server once, and project managers link repositories
through it without seeing the token.

Company administrators manage their own company's connections; those shared by
every company belong to group administrators."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlmodel import col, func, or_, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.access import Actor, require_org_admin
from app.core.database import get_session
from app.models.organization import Company
from app.models.project import Project
from app.models.repo import RepoConnection, RepoLink
from app.schemas.repo import RepoConnectionBody, RepoConnectionOut, RepoConnectionUpdate
from app.services.repo import secrets
from app.services.repo.client import RepoError, ServerClient, default_base_url

router = APIRouter(prefix="/api/repo-connections", tags=["repositories"])

Session = Annotated[AsyncSession, Depends(get_session)]
Admin = Annotated[Actor, Depends(require_org_admin)]


def _may_edit(actor: Actor, company_id: UUID | None) -> bool:
    if company_id is None:
        return actor.is_group_admin
    return actor.can_manage_company(company_id)


async def _out(
    rows: list[RepoConnection], actor: Actor, session: AsyncSession
) -> list[RepoConnectionOut]:
    counts = dict(
        (
            await session.exec(
                select(RepoLink.connection_id, func.count())
                .where(col(RepoLink.connection_id).in_([c.id for c in rows]))
                .group_by(col(RepoLink.connection_id))
            )
        ).all()
    )
    names = dict((await session.exec(select(Company.id, Company.name))).all())
    return [
        RepoConnectionOut(
            id=c.id,
            provider=c.provider,
            base_url=c.base_url,
            owner=c.owner,
            company_id=c.company_id,
            company_name=names.get(c.company_id) if c.company_id else None,
            link_count=counts.get(c.id, 0),
            can_edit=_may_edit(actor, c.company_id),
            created_at=c.created_at,
        )
        for c in rows
    ]


async def _check_scope(company_id: UUID | None, actor: Actor, session: AsyncSession) -> None:
    if company_id is None:
        if not actor.is_group_admin:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                "Only group administrators can share a connection with every company",
            )
        return
    if not actor.can_manage_company(company_id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permission")
    if await session.get(Company, company_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Company not found")


async def _check_token(provider: str, base_url: str, owner: str, token: str) -> str:
    client = ServerClient(provider, base_url, owner, token)
    try:
        return await client.check()
    except RepoError as exc:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, f"Cannot connect: {exc}"
        ) from exc
    finally:
        await client.aclose()


async def _editable(connection_id: UUID, actor: Actor, session: AsyncSession) -> RepoConnection:
    row = await session.get(RepoConnection, connection_id)
    # Another company's connection is hidden; a group-wide one is only read-only.
    if row is None or (row.company_id and not actor.can_manage_company(row.company_id)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Connection not found")
    await _check_scope(row.company_id, actor, session)
    return row


async def _save(session: AsyncSession, row: RepoConnection) -> None:
    session.add(row)
    try:
        await session.commit()
    except IntegrityError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, "This connection already exists") from exc


@router.get("", response_model=list[RepoConnectionOut], summary="GitHub / GitLab 接続の一覧")
async def list_connections(actor: Admin, session: Session) -> list[RepoConnectionOut]:
    query = select(RepoConnection).order_by(
        col(RepoConnection.provider), col(RepoConnection.base_url), col(RepoConnection.owner)
    )
    if not actor.is_group_admin:
        query = query.where(
            or_(
                col(RepoConnection.company_id).is_(None),
                col(RepoConnection.company_id) == actor.user.company_id,
            )
        )
    return await _out(list((await session.exec(query)).all()), actor, session)


@router.post(
    "",
    response_model=RepoConnectionOut,
    status_code=status.HTTP_201_CREATED,
    summary="接続を登録",
)
async def create_connection(
    body: RepoConnectionBody, actor: Admin, session: Session
) -> RepoConnectionOut:
    await _check_scope(body.company_id, actor, session)
    base_url = (body.base_url or default_base_url(body.provider)).rstrip("/")
    owner = await _check_token(body.provider, base_url, body.owner or "", body.token)
    row = RepoConnection(
        provider=body.provider,
        base_url=base_url,
        owner=owner,
        company_id=body.company_id,
        token_encrypted=secrets.encrypt(body.token),
        created_by=actor.user.id,
    )
    await _save(session, row)
    return (await _out([row], actor, session))[0]


@router.patch(
    "/{connection_id}", response_model=RepoConnectionOut, summary="接続のトークン・公開範囲を変更"
)
async def update_connection(
    connection_id: UUID, body: RepoConnectionUpdate, actor: Admin, session: Session
) -> RepoConnectionOut:
    """The server and owner stay: a token must never be sent to another server."""
    row = await _editable(connection_id, actor, session)
    if "company_id" in body.model_fields_set and body.company_id != row.company_id:
        await _check_scope(body.company_id, actor, session)
        if body.company_id is not None:
            foreign = await session.exec(
                select(RepoLink.id)
                .join(Project, col(Project.id) == col(RepoLink.project_id))
                .where(RepoLink.connection_id == row.id, Project.company_id != body.company_id)
            )
            if foreign.first() is not None:
                raise HTTPException(
                    status.HTTP_409_CONFLICT, "Projects of other companies use this connection"
                )
        row.company_id = body.company_id
    if body.token is not None:
        await _check_token(row.provider, row.base_url, row.owner, body.token)
        row.token_encrypted = secrets.encrypt(body.token)
    await _save(session, row)
    return (await _out([row], actor, session))[0]


@router.delete("/{connection_id}", status_code=status.HTTP_204_NO_CONTENT, summary="接続を削除")
async def delete_connection(connection_id: UUID, actor: Admin, session: Session) -> None:
    row = await _editable(connection_id, actor, session)
    used = await session.exec(select(RepoLink.id).where(RepoLink.connection_id == row.id))
    if used.first() is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This connection is used by linked repositories"
        )
    await session.delete(row)
    await session.commit()
