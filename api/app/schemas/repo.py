from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.models.repo import RepoProvider
from app.schemas.project import ImportResult

REPO_PATTERN = r"^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)+$"


OWNER_PATTERN = r"^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$"


class RepoConnectionBody(BaseModel):
    provider: RepoProvider
    base_url: str | None = Field(default=None, max_length=300, pattern=r"^https?://")
    owner: str | None = Field(
        default=None,
        max_length=200,
        pattern=OWNER_PATTERN,
        description="GitHub: organization or user (required). GitLab: group, or empty",
    )
    company_id: UUID | None = Field(default=None, description="Empty: every company of the group")
    token: str = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def _github_owner(self) -> RepoConnectionBody:
        if self.provider == RepoProvider.github and (not self.owner or "/" in self.owner):
            raise ValueError("owner must be a GitHub organization or user")
        return self


class RepoConnectionUpdate(BaseModel):
    token: str | None = Field(default=None, min_length=1, max_length=500)
    company_id: UUID | None = None


class RepoConnectionRef(BaseModel):
    """What project managers see when they pick a connection."""

    id: UUID
    provider: str
    base_url: str
    owner: str


class RepoConnectionOut(RepoConnectionRef):
    company_id: UUID | None
    company_name: str | None
    link_count: int
    can_edit: bool
    created_at: datetime


class RepoLinkBody(BaseModel):
    """Uses a shared connection (``connection_id``, or the one that covers the
    repository when neither it nor ``token`` is given), or the link's own token."""

    provider: RepoProvider = RepoProvider.github
    connection_id: UUID | None = None
    # API root. Default: https://api.github.com / https://gitlab.com. For GitHub
    # Enterprise use https://HOST/api/v3; for GitLab the server's URL.
    base_url: str | None = Field(default=None, max_length=300, pattern=r"^https?://")
    repo: str = Field(max_length=300, pattern=REPO_PATTERN, description="owner/name, group/project")
    token: str | None = Field(default=None, min_length=1, max_length=500)
    sync_issues: bool = True
    security_issues: bool = True
    import_paths: list[str] = Field(default_factory=list, max_length=50)
    register_webhook: bool = True


class RepoLinkUpdate(BaseModel):
    # Either one replaces the other.
    connection_id: UUID | None = None
    token: str | None = Field(default=None, min_length=1, max_length=500)
    default_branch: str | None = Field(default=None, min_length=1, max_length=200)
    sync_issues: bool | None = None
    security_issues: bool | None = None
    import_paths: list[str] | None = Field(default=None, max_length=50)


class RepoLinkOut(BaseModel):
    id: UUID
    project_id: UUID
    connection_id: UUID | None
    provider: str
    base_url: str
    repo: str
    html_url: str
    default_branch: str
    sync_issues: bool
    security_issues: bool
    import_paths: list[str]
    webhook_url: str
    webhook_registered: bool
    # Only for project managers, and only while the webhook is not registered
    # (to register it by hand).
    webhook_secret: str | None
    last_import_at: datetime | None
    last_import_sha: str | None
    last_event_at: datetime | None
    last_error: str | None
    last_error_at: datetime | None
    created_at: datetime


class RepoImportFile(BaseModel):
    path: str
    result: ImportResult | None
    error: str | None


class RepoImportOut(BaseModel):
    sha: str
    files: list[RepoImportFile]
    removed_sources: int


class RepoSyncOut(BaseModel):
    tasks: int
    sprints: int
