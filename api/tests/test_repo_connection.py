"""Shared connections: who may register them, which repositories and projects
they cover, and links that use their token."""

from collections.abc import Iterator
from typing import Any
from uuid import UUID

import httpx
import pytest
from httpx import AsyncClient
from sqlmodel.ext.asyncio.session import AsyncSession

from app.models.repo import RepoConnection, RepoLink
from app.models.user import User
from app.services.repo import client as repo_client
from app.services.repo import secrets
from tests.conftest import Org, auth, make_project
from tests.test_repo import FakeGitHub, gh, project  # noqa: F401


class Server:
    """The owner-level calls, in front of the per-repository fake."""

    def __init__(self, fake: FakeGitHub) -> None:
        self.fake = fake
        self.tokens: list[str] = []  # in the order they were used
        self.good = {"tok1", "tok2"}

    def route(self, request: httpx.Request) -> httpx.Response:
        token = request.headers["authorization"].removeprefix("Bearer ")
        self.tokens.append(token)
        if token not in self.good:
            return httpx.Response(401, json={"message": "Bad credentials"})
        if request.url.path.lower() == "/users/o":
            return httpx.Response(200, json={"login": "o"})
        if request.url.path == "/user/repos":
            names = ["o/r", "o/old", "other/x", "o/api"]
            return httpx.Response(
                200, json=[{"full_name": n, "archived": n == "o/old"} for n in names]
            )
        return self.fake.route(request)


@pytest.fixture
def server(gh: FakeGitHub) -> Iterator[Server]:  # noqa: F811
    s = Server(gh)
    repo_client.transport = httpx.MockTransport(s.route)
    yield s


async def connect(client: AsyncClient, user: User, **extra: Any) -> httpx.Response:
    return await client.post(
        "/api/repo-connections",
        json={"provider": "github", "owner": "O", "token": "tok1", **extra},
        headers={**auth(user), "Accept-Language": "en"},
    )


async def test_register_and_link_without_a_token(
    client: AsyncClient,
    org: Org,
    project: str,  # noqa: F811
    server: Server,
    session: AsyncSession,
) -> None:
    r = await connect(client, org.group_admin)
    assert r.status_code == 201, r.text
    conn = r.json()
    assert conn["owner"] == "o" and conn["company_id"] is None  # spelled as GitHub does
    assert "token" not in r.text
    row = await session.get(RepoConnection, UUID(conn["id"]))
    assert row is not None and "tok1" not in row.token_encrypted

    h = {**auth(org.group_admin), "Accept-Language": "en"}
    base = f"/api/projects/{project}"
    r = await client.get(f"{base}/repo-connections", headers=h)
    assert [c["id"] for c in r.json()] == [conn["id"]]
    url = f"{base}/repo-connections/{conn['id']}/repositories"
    # Other owners and archived repositories are left out.
    assert (await client.get(url, headers=h)).json() == ["o/api", "o/r"]
    assert (await client.get(url, params={"search": "AP"}, headers=h)).json() == ["o/api"]

    # The connection is found from the owner.
    r = await client.post(f"{base}/repo-links", json={"repo": "o/r"}, headers=h)
    assert r.status_code == 201, r.text
    link = r.json()
    assert link["connection_id"] == conn["id"] and link["webhook_registered"]
    stored = await session.get(RepoLink, UUID(link["id"]))
    assert stored is not None and stored.token_encrypted is None
    assert stored.last_import_sha == "abc123"  # the background import used it too

    r = await client.post(f"{base}/repo-links", json={"repo": "other/x"}, headers=h)
    assert r.status_code == 422 and r.json()["detail"].startswith("No connection covers")
    r = await client.post(
        f"{base}/repo-links", json={"repo": "other/x", "connection_id": conn["id"]}, headers=h
    )
    assert r.status_code == 422
    r = await client.post(
        f"{base}/repo-links",
        json={"repo": "o/r", "connection_id": conn["id"], "token": "tok1"},
        headers=h,
    )
    assert r.status_code == 422

    # A new token reaches every link; a bad one is refused.
    r = await client.patch(f"/api/repo-connections/{conn['id']}", json={"token": "nope"}, headers=h)
    assert r.status_code == 422 and "Bad credentials" in r.json()["detail"]
    r = await client.patch(f"/api/repo-connections/{conn['id']}", json={"token": "tok2"}, headers=h)
    assert r.status_code == 200 and r.json()["link_count"] == 1
    server.tokens.clear()
    r = await client.post(f"/api/repo-links/{link['id']}/import", headers=h)
    assert r.status_code == 200 and set(server.tokens) == {"tok2"}

    # In use: cannot be deleted until the link is gone.
    r = await client.delete(f"/api/repo-connections/{conn['id']}", headers=h)
    assert r.status_code == 409
    assert (await client.delete(f"/api/repo-links/{link['id']}", headers=h)).status_code == 204
    r = await client.delete(f"/api/repo-connections/{conn['id']}", headers=h)
    assert r.status_code == 204


async def test_same_owner_twice(client: AsyncClient, org: Org, server: Server) -> None:
    parent = str(org.parent.id)
    assert (await connect(client, org.group_admin)).status_code == 201
    # A company may still have its own next to the group-wide one.
    assert (await connect(client, org.company_admin, company_id=parent)).status_code == 201
    r = await connect(client, org.group_admin)
    assert r.status_code == 409 and r.json()["detail"] == "This connection already exists"


async def test_switch_between_own_token_and_connection(
    client: AsyncClient,
    org: Org,
    project: str,  # noqa: F811
    server: Server,
    session: AsyncSession,
) -> None:
    h = auth(org.group_admin)
    r = await client.post(
        f"/api/projects/{project}/repo-links", json={"repo": "o/r", "token": "tok2"}, headers=h
    )
    assert r.status_code == 201 and r.json()["connection_id"] is None
    url = f"/api/repo-links/{r.json()['id']}"
    conn = (await connect(client, org.group_admin)).json()
    r = await client.patch(url, json={"connection_id": conn["id"]}, headers=h)
    assert r.status_code == 200 and r.json()["connection_id"] == conn["id"]
    link = await session.get(RepoLink, UUID(r.json()["id"]))
    assert link is not None and link.token_encrypted is None
    # Other settings leave it alone.
    r = await client.patch(url, json={"sync_issues": False}, headers=h)
    assert r.json()["connection_id"] == conn["id"]
    r = await client.patch(url, json={"token": "tok2"}, headers=h)
    assert r.json()["connection_id"] is None
    assert link.token_encrypted and secrets.decrypt(link.token_encrypted) == "tok2"


async def test_who_manages_and_uses_connections(
    client: AsyncClient,
    org: Org,
    project: str,  # noqa: F811
    server: Server,
) -> None:
    parent, affiliate = str(org.parent.id), str(org.affiliate.id)
    # Only administrators register; only group admins for every company.
    assert (await connect(client, org.head, company_id=parent)).status_code == 403
    assert (await connect(client, org.company_admin)).status_code == 403
    assert (await connect(client, org.company_admin, company_id=affiliate)).status_code == 403
    r = await connect(client, org.affiliate_admin, company_id=affiliate)
    assert r.status_code == 201, r.text
    other = r.json()["id"]

    # Hidden from the parent's admin and from the parent's projects.
    h = auth(org.company_admin)
    assert (await client.get("/api/repo-connections", headers=h)).json() == []
    r = await client.delete(f"/api/repo-connections/{other}", headers=h)
    assert r.status_code == 404
    base = f"/api/projects/{project}"
    ga = auth(org.group_admin)
    assert (await client.get(f"{base}/repo-connections", headers=ga)).json() == []
    r = await client.post(
        f"{base}/repo-links", json={"repo": "o/r", "connection_id": other}, headers=ga
    )
    assert r.status_code == 404

    # A group-wide one: company admins see it but cannot change it.
    shared = (await connect(client, org.group_admin)).json()["id"]
    r = await client.get("/api/repo-connections", headers=h)
    assert [(c["id"], c["can_edit"]) for c in r.json()] == [(shared, False)]
    r = await client.patch(f"/api/repo-connections/{shared}", json={"token": "tok2"}, headers=h)
    assert r.status_code == 403

    # Department heads manage the project and may link through it; members not.
    r = await client.post(f"{base}/repo-links", json={"repo": "o/r"}, headers=auth(org.head))
    assert r.status_code == 201, r.text
    r = await client.get(f"{base}/repo-connections", headers=auth(org.member))
    assert r.status_code == 403

    # It cannot be narrowed away from a project that uses it.
    url = f"/api/repo-connections/{shared}"
    r = await client.patch(url, json={"company_id": affiliate}, headers=ga)
    assert r.status_code == 409
    r = await client.patch(url, json={"company_id": parent}, headers=ga)
    assert r.status_code == 200 and r.json()["company_name"] == org.parent.name


async def test_owner_is_required_for_github(client: AsyncClient, org: Org, server: Server) -> None:
    assert (await connect(client, org.group_admin, owner=None)).status_code == 422
    assert (await connect(client, org.group_admin, owner="o/r")).status_code == 422
    assert not server.tokens


async def test_partner_cannot_use_a_connection(
    client: AsyncClient, org: Org, server: Server, session: AsyncSession
) -> None:
    """A BP user's own project would otherwise reach all repositories."""
    await connect(client, org.group_admin)
    p = await make_project(client, org.group_admin, "bp", None)
    from app.models.project import ProjectMember, ProjectRole

    session.add(ProjectMember(project_id=UUID(p["id"]), user_id=org.bp.id, role=ProjectRole.owner))
    await session.commit()
    h = auth(org.bp)
    r = await client.get(f"/api/projects/{p['id']}/repo-connections", headers=h)
    assert r.status_code == 200 and r.json() == []
    r = await client.post(f"/api/projects/{p['id']}/repo-links", json={"repo": "o/r"}, headers=h)
    assert r.status_code == 422


async def test_gitlab_server_and_group(
    client: AsyncClient,
    org: Org,
    project: str,  # noqa: F811
) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "git.example.com"
        assert request.headers["private-token"] == "glpat"
        path = request.url.raw_path.decode().split("?")[0]
        if path == "/api/v4/groups/grp%2Fsub":
            return httpx.Response(200, json={"full_path": "grp/sub"})
        if path == "/api/v4/groups/grp%2Fsub/projects":
            assert request.url.params["include_subgroups"] == "true"
            return httpx.Response(200, json=[{"path_with_namespace": "grp/sub/app"}])
        if path == "/api/v4/projects":
            assert request.url.params["membership"] == "true"
            return httpx.Response(200, json=[{"path_with_namespace": "grp/all"}])
        return httpx.Response(404, json={"message": "404 Not Found"})

    repo_client.transport = httpx.MockTransport(handle)
    try:
        h = auth(org.group_admin)
        base = {"provider": "gitlab", "base_url": "https://git.example.com/", "token": "glpat"}
        for owner, repos in ((None, ["grp/all"]), ("grp/sub", ["grp/sub/app"])):
            r = await client.post("/api/repo-connections", json={**base, "owner": owner}, headers=h)
            assert r.status_code == 201, r.text
            assert r.json()["base_url"] == "https://git.example.com"
            r = await client.get(
                f"/api/projects/{project}/repo-connections/{r.json()['id']}/repositories",
                headers=h,
            )
            assert r.json() == repos
    finally:
        repo_client.transport = None


def test_covering_prefers_the_narrowest() -> None:
    from app.services.repo.connections import covering, covers

    def conn(owner: str, company: UUID | None = None, url: str = "https://a") -> RepoConnection:
        return RepoConnection(
            provider="gitlab", base_url=url, owner=owner, company_id=company, token_encrypted=""
        )

    server, group, own = conn(""), conn("grp"), conn("grp", UUID(int=1))
    assert covering([server, group, own], "gitlab", None, "Grp/app") == [own, group, server]
    assert covering([server, group], "gitlab", "https://b/", "grp/app") == []
    assert covering([server], "github", None, "grp/app") == []
    assert not covers(group, "grpx/app")
    assert not covers(group, "grp/../other/app")
