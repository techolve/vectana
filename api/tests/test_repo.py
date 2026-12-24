"""GitHub / GitLab links: issues <-> tasks, milestones <-> sprints, webhooks and
dependency-file import. The providers are faked with an httpx.MockTransport."""

import hashlib
import hmac
import json
import re
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from typing import Any
from uuid import UUID

import httpx
import pytest
from httpx import AsyncClient
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.models.package import Package
from app.models.repo import RepoLink
from app.models.task import Sprint, SprintMilestone, Task
from app.models.user import User
from app.routers import repo as repo_router
from app.services.repo import client as repo_client
from tests.conftest import Org, auth, make_project
from tests.test_tasks import add_vuln

LOCK = json.dumps(
    {
        "name": "app",
        "lockfileVersion": 3,
        "packages": {
            "": {"name": "app"},
            "node_modules/lodash": {"version": "4.17.20"},
        },
    }
).encode()


class FakeGitHub:
    """Enough of the GitHub REST API for the sync code. ``add_repo`` serves
    another repository from the same fake host."""

    def __init__(self, repo: str = "o/r", hub: dict[str, FakeGitHub] | None = None) -> None:
        self.repo = repo
        self.hub = hub if hub is not None else {}
        self.hub[repo] = self
        self.issues: dict[int, dict[str, Any]] = {}
        self.milestones: dict[int, dict[str, Any]] = {}
        self.files: dict[str, bytes] = {"package-lock.json": LOCK}
        self.hooks: dict[int, dict[str, Any]] = {}
        self.calls: list[tuple[str, str]] = []
        self.fail_hooks = False
        self.token_ok = True

    def add_repo(self, repo: str) -> FakeGitHub:
        return FakeGitHub(repo, self.hub)

    def route(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        for name, fake in self.hub.items():
            if path == f"/repos/{name}" or path.startswith(f"/repos/{name}/"):
                return fake.handle(request)
        return httpx.Response(404, json={"message": f"no repo {path}"})

    def _issue(self, n: int, body: dict[str, Any]) -> dict[str, Any]:
        ms = body.get("milestone")
        return {
            "number": n,
            "title": body.get("title", ""),
            "body": body.get("body"),
            "state": body.get("state", "open"),
            "html_url": f"https://github.com/{self.repo}/issues/{n}",
            "labels": [{"name": lb} for lb in body.get("labels", [])],
            "assignees": [{"login": a} for a in body.get("assignees", [])],
            "milestone": self.milestones.get(ms) if ms else None,
        }

    def handle(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.replace(f"/repos/{self.repo}", "/repos/o/r", 1)
        method = request.method
        self.calls.append((method, path))
        if not self.token_ok:
            return httpx.Response(401, json={"message": "Bad credentials"})
        data = json.loads(request.content) if request.content else {}
        if path == "/repos/o/r":
            return httpx.Response(200, json={"default_branch": "main"})
        if path == "/repos/o/r/hooks" and method == "POST":
            if self.fail_hooks:
                return httpx.Response(404, json={"message": "Not Found"})
            self.hooks[7] = data
            return httpx.Response(201, json={"id": 7})
        if m := re.fullmatch(r"/repos/o/r/hooks/(\d+)/config", path):
            if self.fail_hooks:
                return httpx.Response(404, json={"message": "Not Found"})
            self.hooks[int(m.group(1))]["config"].update(data)
            return httpx.Response(200, json=data)
        if m := re.fullmatch(r"/repos/o/r/hooks/(\d+)", path):
            self.hooks.pop(int(m.group(1)), None)
            return httpx.Response(204)
        if path == "/repos/o/r/commits/main":
            return httpx.Response(200, json={"sha": "abc123"})
        if path == "/repos/o/r/git/trees/abc123":
            tree = [{"path": p, "type": "blob"} for p in self.files]
            tree.append({"path": "node_modules/x/package-lock.json", "type": "blob"})
            return httpx.Response(200, json={"tree": tree})
        if path.startswith("/repos/o/r/contents/"):
            name = path.removeprefix("/repos/o/r/contents/")
            return httpx.Response(200, content=self.files[name])
        if path == "/repos/o/r/issues":
            if method == "GET":
                return httpx.Response(
                    200, json=[i for i in self.issues.values() if i["state"] == "open"]
                )
            n = max([*self.issues, *self.milestones, 0]) + 1
            self.issues[n] = self._issue(n, data)
            return httpx.Response(201, json=self.issues[n])
        if m := re.fullmatch(r"/repos/o/r/issues/(\d+)", path):
            n = int(m.group(1))
            if method == "PATCH":
                cur = self.issues[n]
                merged = {
                    "title": cur["title"],
                    "body": cur["body"],
                    "state": cur["state"],
                    "labels": [lb["name"] for lb in cur["labels"]],
                    "assignees": [a["login"] for a in cur["assignees"]],
                    "milestone": (cur["milestone"] or {}).get("number"),
                    **data,
                }
                self.issues[n] = self._issue(n, merged)
            return httpx.Response(200, json=self.issues[n])
        if path == "/repos/o/r/milestones":
            if method == "GET":
                return httpx.Response(200, json=list(self.milestones.values()))
            n = max([*self.issues, *self.milestones, 0]) + 1
            self.milestones[n] = {"number": n, **data}
            return httpx.Response(201, json=self.milestones[n])
        if m := re.fullmatch(r"/repos/o/r/milestones/(\d+)", path):
            n = int(m.group(1))
            if method == "PATCH":
                self.milestones[n].update(data)
            return httpx.Response(200, json=self.milestones[n])
        return httpx.Response(404, json={"message": f"no route {method} {path}"})


@pytest.fixture
def gh(session: AsyncSession) -> Iterator[FakeGitHub]:
    fake = FakeGitHub()
    repo_client.transport = httpx.MockTransport(fake.route)

    @asynccontextmanager
    async def same_session() -> AsyncIterator[AsyncSession]:
        yield session

    old = repo_router.session_factory
    repo_router.session_factory = same_session
    yield fake
    repo_client.transport = None
    repo_router.session_factory = old


@pytest.fixture
async def project(client: AsyncClient, org: Org) -> str:
    p = await make_project(client, org.group_admin, "app", org.dev1.id)
    r = await client.post(
        f"/api/projects/{p['id']}/members",
        json={"user_id": str(org.member.id), "role": "member"},
        headers=auth(org.group_admin),
    )
    assert r.status_code == 201
    return str(p["id"])


async def link_repo(client: AsyncClient, org: Org, project: str, **extra: Any) -> dict[str, Any]:
    r = await client.post(
        f"/api/projects/{project}/repo-links",
        json={"provider": "github", "repo": "o/r", "token": "ghp_x", **extra},
        headers=auth(org.group_admin),
    )
    assert r.status_code == 201, r.text
    return r.json()  # type: ignore[no-any-return]


async def milestone(session: AsyncSession, sprint_id: UUID, link: dict[str, Any]) -> int | None:
    row = (
        await session.exec(
            select(SprintMilestone).where(
                SprintMilestone.sprint_id == sprint_id,
                SprintMilestone.repo_link_id == UUID(link["id"]),
            )
        )
    ).first()
    return row.milestone_number if row else None


def signed(gh: FakeGitHub, event: str, payload: dict[str, Any]) -> dict[str, Any]:
    raw = json.dumps(payload).encode()
    secret = gh.hooks[7]["config"]["secret"]
    digest = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    return {
        "content": raw,
        "headers": {
            "x-github-event": event,
            "x-hub-signature-256": f"sha256={digest}",
            "content-type": "application/json",
        },
    }


async def test_link_registers_webhook_and_imports(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub, session: AsyncSession
) -> None:
    gh.issues[1] = gh._issue(1, {"title": "既存の Issue", "labels": ["priority: high"]})
    link = await link_repo(client, org, project)
    assert link["webhook_registered"] and link["default_branch"] == "main"
    # Registered automatically: not even managers get the secret back.
    assert link["webhook_secret"] is None
    r = await client.get(f"/api/projects/{project}/repo-links", headers=auth(org.group_admin))
    assert r.json()[0]["webhook_secret"] is None
    assert link["html_url"] == "https://github.com/o/r"
    assert gh.hooks[7]["config"]["url"].endswith(f"/api/repo-hooks/{link['id']}")
    stored = await session.get(RepoLink, UUID(link["id"]))
    assert stored is not None and "ghp_x" not in stored.token_encrypted

    # Background: lockfile imported (vendored dirs skipped) and the open issue pulled in.
    pkgs = (await session.exec(select(Package).where(Package.project_id == UUID(project)))).all()
    assert [(p.name, p.source) for p in pkgs] == [("lodash", "lockfile:git:o/r/package-lock.json")]
    task = (await session.exec(select(Task).where(Task.issue_number == 1))).one()
    assert task.title == "既存の Issue" and task.priority == "high"

    # Readers see the link but not the secret; viewers cannot manage it.
    r = await client.get(f"/api/projects/{project}/repo-links", headers=auth(org.member))
    assert r.status_code == 200 and r.json()[0]["webhook_secret"] is None
    r = await client.post(
        f"/api/projects/{project}/repo-links",
        json={"provider": "github", "repo": "o/r2", "token": "x"},
        headers=auth(org.member),
    )
    assert r.status_code == 403

    # Same repository twice -> 409.
    r = await client.post(
        f"/api/projects/{project}/repo-links",
        json={"provider": "github", "repo": "o/r", "token": "ghp_x"},
        headers=auth(org.group_admin),
    )
    assert r.status_code == 409


async def test_bad_token_and_webhook_failure(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub
) -> None:
    gh.token_ok = False
    r = await client.post(
        f"/api/projects/{project}/repo-links",
        json={"provider": "github", "repo": "o/r", "token": "bad"},
        headers={**auth(org.group_admin), "Accept-Language": "en"},
    )
    assert r.status_code == 422 and "Bad credentials" in r.json()["detail"]

    gh.token_ok = True
    gh.fail_hooks = True
    link = await link_repo(client, org, project)
    assert not link["webhook_registered"]
    assert link["last_error"].startswith("Webhook not registered")
    assert link["webhook_secret"]  # shown so it can be registered by hand

    # By hand means reissuing only changes our side, and shows the new one.
    r = await client.post(
        f"/api/repo-links/{link['id']}/rotate-secret", headers=auth(org.group_admin)
    )
    assert r.status_code == 200
    assert r.json()["webhook_secret"] not in (None, link["webhook_secret"])


async def test_rotate_webhook_secret(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub
) -> None:
    link = await link_repo(client, org, project)
    hook, rotate = f"/api/repo-hooks/{link['id']}", f"/api/repo-links/{link['id']}/rotate-secret"
    payload = {"ref": "refs/heads/feature"}
    before = signed(gh, "push", payload)
    assert (await client.post(hook, **before)).status_code == 200

    assert (await client.post(rotate, headers=auth(org.member))).status_code == 403

    # The provider refused: both sides keep the old secret.
    gh.fail_hooks = True
    assert (await client.post(rotate, headers=auth(org.group_admin))).status_code == 502
    assert (await client.post(hook, **before)).status_code == 200

    gh.fail_hooks = False
    r = await client.post(rotate, headers=auth(org.group_admin))
    assert r.status_code == 200 and r.json()["webhook_secret"] is None
    assert (await client.post(hook, **before)).status_code == 401
    assert (await client.post(hook, **signed(gh, "push", payload))).status_code == 200


async def test_task_changes_reach_the_issue(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub, session: AsyncSession
) -> None:
    org.member.github_login = "Member-GH"
    session.add(org.member)
    await session.commit()
    link = await link_repo(client, org, project)
    h = auth(org.member)
    r = await client.post(
        f"/api/projects/{project}/tasks",
        json={"title": "ログイン画面", "assignee_id": str(org.member.id), "priority": "high"},
        headers=h,
    )
    assert r.status_code == 201, r.text
    task = r.json()
    assert task["issue_number"] and task["issue_url"].startswith("https://github.com/o/r/issues/")
    issue = gh.issues[task["issue_number"]]
    assert issue["title"] == "ログイン画面"
    assert [lb["name"] for lb in issue["labels"]] == ["priority: high"]
    assert [a["login"] for a in issue["assignees"]] == ["Member-GH"]
    assert f"<!-- vectana:task:{task['id']} -->" in issue["body"]

    # A label added on GitHub survives; done closes the issue.
    issue["labels"].append({"name": "frontend"})
    r = await client.patch(
        f"/api/tasks/{task['id']}", json={"status": "done", "priority": None}, headers=h
    )
    assert r.status_code == 200, r.text
    issue = gh.issues[task["issue_number"]]
    assert issue["state"] == "closed"
    assert [lb["name"] for lb in issue["labels"]] == ["frontend"]

    # Fields Vectana keeps to itself do not call the provider.
    before = len(gh.calls)
    r = await client.patch(f"/api/tasks/{task['id']}", json={"points": 3}, headers=h)
    assert r.status_code == 200 and len(gh.calls) == before

    # Sprints become milestones; the issue joins it.
    r = await client.post(
        f"/api/projects/{project}/sprints",
        json={"name": "Sprint 1", "starts_on": "2026-11-02", "ends_on": "2026-11-13"},
        headers=auth(org.group_admin),
    )
    assert r.status_code == 201, r.text
    sprint_id = UUID(r.json()["id"])
    number = await milestone(session, sprint_id, link)
    assert number is not None and gh.milestones[number]["title"] == "Sprint 1"
    r = await client.patch(
        f"/api/tasks/{task['id']}", json={"sprint_id": str(sprint_id)}, headers=h
    )
    assert gh.issues[task["issue_number"]]["milestone"]["number"] == number


async def test_tasks_made_before_link_get_no_issue(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub
) -> None:
    r = await client.post(
        f"/api/projects/{project}/tasks", json={"title": "前から"}, headers=auth(org.member)
    )
    old = r.json()
    await link_repo(client, org, project)
    r = await client.patch(
        f"/api/tasks/{old['id']}", json={"title": "改名"}, headers=auth(org.member)
    )
    assert r.json()["issue_number"] is None
    assert not gh.issues


async def test_issue_webhook(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub, session: AsyncSession
) -> None:
    org.member.github_login = "member-gh"
    session.add(org.member)
    await session.commit()
    link = await link_repo(client, org, project)
    url = f"/api/repo-hooks/{link['id']}"

    # Wrong signature -> 401.
    r = await client.post(
        url, content=b"{}", headers={"x-github-event": "issues", "x-hub-signature-256": "sha256=0"}
    )
    assert r.status_code == 401

    gh.milestones[50] = {"number": 50, "title": "v1.0", "state": "open", "due_on": None}
    issue = {
        "number": 42,
        "title": "検索が遅い",
        "state": "open",
        "html_url": "https://github.com/o/r/issues/42",
        "body": "詳細",
        "labels": [{"name": "Priority: Low"}, {"name": "other"}],
        "assignees": [{"login": "MEMBER-GH"}],
        "milestone": {"number": 50, "title": "v1.0", "state": "open"},
    }
    r = await client.post(url, **signed(gh, "issues", {"action": "opened", "issue": issue}))
    assert r.status_code == 200 and r.json()["handled"], r.text
    task = (await session.exec(select(Task).where(Task.issue_number == 42))).one()
    assert (task.title, task.kind, task.priority) == ("検索が遅い", "other", "low")
    assert task.assignee_id == org.member.id
    sprint = await session.get(Sprint, task.sprint_id)
    assert sprint is not None and sprint.name == "v1.0"
    assert await milestone(session, sprint.id, link) == 50

    # Closing the issue completes the task; an unknown assignee leaves it alone.
    issue |= {"state": "closed", "assignees": [{"login": "stranger"}], "title": "検索を速く"}
    r = await client.post(url, **signed(gh, "issues", {"action": "closed", "issue": issue}))
    await session.refresh(task)
    assert task.status == "done" and task.title == "検索を速く"
    assert task.assignee_id == org.member.id

    # An issue Vectana opened is matched by its marker, not duplicated.
    r = await client.post(
        f"/api/projects/{project}/tasks", json={"title": "API"}, headers=auth(org.member)
    )
    mine = r.json()
    echo = gh.issues[mine["issue_number"]] | {"number": 99}
    await client.post(url, **signed(gh, "issues", {"action": "opened", "issue": echo}))
    count = len((await session.exec(select(Task).where(Task.title == "API"))).all())
    assert count == 1


async def test_merged_pull_request_completes_tasks(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub, session: AsyncSession
) -> None:
    link = await link_repo(client, org, project)
    r = await client.post(
        f"/api/projects/{project}/tasks", json={"title": "修正"}, headers=auth(org.member)
    )
    task = r.json()
    payload = {
        "action": "closed",
        "pull_request": {"merged": True, "title": "Fix", "body": f"Closes #{task['issue_number']}"},
    }
    r = await client.post(f"/api/repo-hooks/{link['id']}", **signed(gh, "pull_request", payload))
    assert r.json()["handled"]
    row = await session.get(Task, UUID(task["id"]))
    assert row is not None and row.status == "done"


async def test_push_imports_and_removes_deleted_files(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub, session: AsyncSession
) -> None:
    link = await link_repo(client, org, project)
    gh.files = {"web/package-lock.json": LOCK}
    r = await client.post(
        f"/api/repo-hooks/{link['id']}", **signed(gh, "push", {"ref": "refs/heads/feature"})
    )
    assert not r.json()["handled"]
    r = await client.post(
        f"/api/repo-hooks/{link['id']}", **signed(gh, "push", {"ref": "refs/heads/main"})
    )
    assert r.json()["handled"]
    pkgs = (await session.exec(select(Package).where(Package.project_id == UUID(project)))).all()
    assert [p.source for p in pkgs] == ["lockfile:git:o/r/web/package-lock.json"]

    # Import paths limit what is read.
    r = await client.patch(
        f"/api/repo-links/{link['id']}",
        json={"import_paths": ["api/**"]},
        headers=auth(org.group_admin),
    )
    assert r.status_code == 200
    r = await client.post(f"/api/repo-links/{link['id']}/import", headers=auth(org.group_admin))
    assert r.status_code == 200 and r.json()["files"] == [] and r.json()["removed_sources"] == 1


async def test_unreadable_file_stays_on_the_link(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub, session: AsyncSession
) -> None:
    """A file that cannot be read shows on the link until an import reads it,
    even when issue syncs succeed in between."""
    from app.services.repo import sync as repo_sync

    link = await link_repo(client, org, project)
    gh.files = {"package-lock.json": LOCK, "pnpm-lock.yaml": b"a: [\n"}
    url = f"/api/repo-links/{link['id']}"
    r = await client.post(f"{url}/import", headers=auth(org.group_admin))
    assert r.status_code == 200
    stored = await session.get(RepoLink, UUID(link["id"]))
    assert stored is not None
    await session.refresh(stored)
    assert stored.last_error and stored.last_error.startswith("Could not import pnpm-lock.yaml: ")
    await repo_sync.pull_issues(session, stored)
    await session.refresh(stored)
    assert stored.last_error and stored.last_error.startswith("Could not import ")

    gh.files = {"package-lock.json": LOCK}
    r = await client.post(f"{url}/import", headers=auth(org.group_admin))
    await session.refresh(stored)
    assert stored.last_error is None


async def test_auto_security_task_opens_issue(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub, session: AsyncSession
) -> None:
    from app.services import tasks as security_tasks

    await link_repo(client, org, project, sync_issues=False)
    await add_vuln(session, project, "lodash", "GHSA-1", "CRITICAL", "4.17.20", "4.17.21")
    await security_tasks.sync(session, [UUID(project)])
    task = (await session.exec(select(Task).where(Task.kind == "security"))).one()
    assert task.issue_number is not None
    issue = gh.issues[task.issue_number]
    assert issue["title"] == "lodash を 4.17.21 に更新"
    assert [lb["name"] for lb in issue["labels"]] == ["security"]

    # With sync_issues off, hand-made tasks stay in Vectana.
    r = await client.post(
        f"/api/projects/{project}/tasks", json={"title": "手作業"}, headers=auth(org.member)
    )
    assert r.json()["issue_number"] is None


async def test_gitlab_issue_hook(
    client: AsyncClient, org: Org, project: str, session: AsyncSession
) -> None:
    tokens: list[str] = []

    def handle(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "git.example.com"
        if request.url.raw_path == b"/api/v4/projects/grp%2Fapp":
            return httpx.Response(200, json={"default_branch": "main"})
        if request.url.path.endswith(("/hooks", "/hooks/3")):
            tokens.append(json.loads(request.content)["token"])
            return httpx.Response(201, json={"id": 3})
        return httpx.Response(404, json={"message": "404 Not Found"})

    repo_client.transport = httpx.MockTransport(handle)
    old = repo_router.session_factory
    repo_router.session_factory = lambda: _noop_session()  # skip the initial import
    try:
        r = await client.post(
            f"/api/projects/{project}/repo-links",
            json={
                "provider": "gitlab",
                "base_url": "https://git.example.com/",
                "repo": "grp/app",
                "token": "glpat",
            },
            headers=auth(org.group_admin),
        )
        assert r.status_code == 201, r.text
        link = r.json()
        assert link["html_url"] == "https://git.example.com/grp/app"
        r = await client.post(
            f"/api/repo-links/{link['id']}/rotate-secret", headers=auth(org.group_admin)
        )
        assert r.status_code == 200, r.text
        assert len(tokens) == 2 and tokens[0] != tokens[1]
        payload = {
            "object_kind": "issue",
            "object_attributes": {
                "iid": 5,
                "title": "障害対応",
                "state": "opened",
                "url": "https://git.example.com/grp/app/-/issues/5",
                "description": "",
            },
            "labels": [{"title": "security"}],
            "assignees": [],
        }
        url = f"/api/repo-hooks/{link['id']}"
        r = await client.post(
            url, json=payload, headers={"x-gitlab-event": "Issue Hook", "x-gitlab-token": "no"}
        )
        assert r.status_code == 401
        r = await client.post(
            url,
            json=payload,
            headers={"x-gitlab-event": "Issue Hook", "x-gitlab-token": tokens[-1]},
        )
        assert r.status_code == 200 and r.json()["handled"], r.text
    finally:
        repo_client.transport = None
        repo_router.session_factory = old
    task = (await session.exec(select(Task).where(Task.issue_number == 5))).one()
    assert task.kind == "security" and task.issue_url.endswith("/-/issues/5")


@asynccontextmanager
async def _noop_session() -> AsyncIterator[AsyncSession]:
    class Empty:
        async def get(self, *_: object) -> None:
            return None

    yield Empty()  # type: ignore[misc]


async def test_account_names(client: AsyncClient, org: Org, session: AsyncSession) -> None:
    r = await client.put(
        "/api/auth/accounts",
        json={"github_login": " @Octo ", "gitlab_username": ""},
        headers=auth(org.member),
    )
    assert r.status_code == 200 and r.json() == {"github_login": "Octo", "gitlab_username": None}
    me = (await client.get("/api/auth/me", headers=auth(org.member))).json()
    assert me["github_login"] == "Octo"
    r = await client.put(
        "/api/auth/accounts", json={"github_login": "octo"}, headers=auth(org.head)
    )
    assert r.status_code == 409
    user = await session.get(User, org.head.id)
    assert user is not None and user.github_login is None


LOCK2 = json.dumps(
    {
        "name": "api",
        "lockfileVersion": 3,
        "packages": {"": {"name": "api"}, "node_modules/express": {"version": "4.0.0"}},
    }
).encode()


def test_source_link_matches_the_repository() -> None:
    from app.services.repo.sync import source_link

    a = RepoLink(
        project_id=UUID(int=1),
        provider="gitlab",
        base_url="x",
        repo="g/p",
        token_encrypted="",
        webhook_secret="",
    )
    b = RepoLink(
        project_id=UUID(int=1),
        provider="gitlab",
        base_url="x",
        repo="g/p/sub",
        token_encrypted="",
        webhook_secret="",
    )
    assert source_link("lockfile:git:g/p/package-lock.json", [a, b]) is a
    assert source_link("file:git:g/p/sub/mise.toml", [a, b]) is b
    assert source_link("lockfile:git:g/pp/package-lock.json", [a, b]) is None
    assert source_link("lockfile:package-lock.json", [a, b]) is None
    assert source_link("manual", [a, b]) is None


async def test_security_issue_goes_to_the_source_repository(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub, session: AsyncSession
) -> None:
    from app.services import tasks as security_tasks

    r2 = gh.add_repo("o/r2")
    r2.files = {"package-lock.json": LOCK2}
    await link_repo(client, org, project)
    await link_repo(client, org, project, repo="o/r2")
    await add_vuln(session, project, "express", "GHSA-2", "CRITICAL", "4.0.0", "4.0.1")
    await add_vuln(session, project, "lodash", "GHSA-1", "CRITICAL", "4.17.20", "4.17.21")
    # Entered by hand: no repository to follow, so the first link.
    await add_vuln(session, project, "left-pad", "GHSA-3", "CRITICAL", "1.0.0", "1.0.1")
    await security_tasks.sync(session, [UUID(project)])
    tasks = {
        t.subject_name: t
        for t in (await session.exec(select(Task).where(Task.kind == "security"))).all()
    }
    titles = lambda fake: sorted(i["title"] for i in fake.issues.values())  # noqa: E731
    assert titles(r2) == ["express を 4.0.1 に更新"]
    assert titles(gh) == ["left-pad を 1.0.1 に更新", "lodash を 4.17.21 に更新"]
    assert tasks["express"].issue_url and "/o/r2/" in tasks["express"].issue_url


async def test_pick_the_repository_of_a_task(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub, session: AsyncSession
) -> None:
    r2 = gh.add_repo("o/r2")
    r2.files = {}
    h = auth(org.member)
    r = await client.post(f"/api/projects/{project}/tasks", json={"title": "前から"}, headers=h)
    old = r.json()
    await link_repo(client, org, project)
    second = await link_repo(client, org, project, repo="o/r2")

    # Without a pick: the first link. With one: that repository.
    r = await client.post(f"/api/projects/{project}/tasks", json={"title": "自動"}, headers=h)
    assert r.json()["issue_url"].startswith("https://github.com/o/r/")
    r = await client.post(
        f"/api/projects/{project}/tasks",
        json={"title": "API側", "repo_link_id": second["id"]},
        headers=h,
    )
    assert r.status_code == 201, r.text
    picked = r.json()
    assert picked["repo_link_id"] == second["id"]
    assert r2.issues[picked["issue_number"]]["title"] == "API側"

    # The issue exists: the repository is fixed.
    first_id = (await client.get(f"/api/projects/{project}/repo-links", headers=h)).json()[0]["id"]
    r = await client.patch(f"/api/tasks/{picked['id']}", json={"repo_link_id": first_id}, headers=h)
    assert r.status_code == 409

    # A task made before linking gets its issue once someone picks a repository.
    r = await client.patch(
        f"/api/tasks/{old['id']}", json={"repo_link_id": second["id"]}, headers=h
    )
    assert r.status_code == 200 and r.json()["issue_url"].startswith("https://github.com/o/r2/")

    # Another project's link is refused.
    other = await make_project(client, org.group_admin, "other", org.dev1.id)
    r = await client.post(
        f"/api/projects/{other['id']}/tasks",
        json={"title": "x", "repo_link_id": second["id"]},
        headers=auth(org.group_admin),
    )
    assert r.status_code == 422


async def test_sprint_milestone_in_each_repository(
    client: AsyncClient, org: Org, project: str, gh: FakeGitHub, session: AsyncSession
) -> None:
    r2 = gh.add_repo("o/r2")
    r2.files = {}
    first = await link_repo(client, org, project)
    second = await link_repo(client, org, project, repo="o/r2")
    admin = auth(org.group_admin)
    r = await client.post(
        f"/api/projects/{project}/sprints",
        json={"name": "Sprint 1", "starts_on": "2026-11-02", "ends_on": "2026-11-13"},
        headers=admin,
    )
    sprint_id = UUID(r.json()["id"])
    # Made in the first repository only, until an issue elsewhere joins.
    assert await milestone(session, sprint_id, first) is not None
    assert not r2.milestones

    r = await client.post(
        f"/api/projects/{project}/tasks",
        json={"title": "API側", "repo_link_id": second["id"], "sprint_id": str(sprint_id)},
        headers=admin,
    )
    task = r.json()
    number = await milestone(session, sprint_id, second)
    assert number is not None and r2.milestones[number]["title"] == "Sprint 1"
    assert r2.issues[task["issue_number"]]["milestone"]["number"] == number
    # The first repository's milestone stays put.
    assert await milestone(session, sprint_id, first) is not None

    # Renaming updates both milestones.
    r = await client.patch(f"/api/sprints/{sprint_id}", json={"name": "Sprint 1b"}, headers=admin)
    assert r.status_code == 200
    assert [m["title"] for m in gh.milestones.values()] == ["Sprint 1b"]
    assert [m["title"] for m in r2.milestones.values()] == ["Sprint 1b"]

    # Same-named milestones of different repositories are one sprint.
    r2.milestones[90] = {"number": 90, "title": "Sprint 2", "state": "open", "due_on": None}
    gh.milestones[91] = {"number": 91, "title": "Sprint 2", "state": "open", "due_on": None}
    for link, fake, num in ((second, r2, 90), (first, gh, 91)):
        r = await client.post(
            f"/api/repo-hooks/{link['id']}",
            **signed(
                fake,
                "milestone",
                {
                    "action": "created",
                    "milestone": {"number": num, "title": "Sprint 2", "state": "open"},
                },
            ),
        )
        assert r.status_code == 200, r.text
    sprints = (await session.exec(select(Sprint).where(Sprint.name == "Sprint 2"))).all()
    assert len(sprints) == 1
    assert await milestone(session, sprints[0].id, first) == 91
    assert await milestone(session, sprints[0].id, second) == 90
