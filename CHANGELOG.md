# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.6.0] - 2026-12-26

### Added

- Project status `completed` (完了) for finished work. Like on hold and lost it is archived (the closed tab, kept out of the cross-project task list, pins, the command palette and the timesheet). Project managers move between delivery and completed without sales rights; the stage card gets "Mark completed" and "Reopen the work" (#36)

### Fixed

- Tasks of projects on hold or lost no longer appear in the cross-project task list (dashboard and MCP `list_my_tasks`) (#33)
- Listing overdue vulnerabilities includes acknowledged hits, as the dashboard count does (#33)

### Security

- Webhook secrets are returned only while the webhook has to be registered by hand, and never through MCP; a new action rotates the secret here and at the provider (#33)

## [1.5.1] - 2026-12-22

### Fixed

- pnpm 10+ lockfiles that start with a separate document for pnpm itself are imported; pnpm's own packages are skipped (#31)
- Files a repository import cannot read are shown as the link's last error until an import reads them (#31)

## [1.5.0] - 2026-12-21

### Added

- Shared GitHub / GitLab connections: an administrator registers the token of a GitHub owner (organization or personal account) or a GitLab server once under Organization → Connections, and projects link its repositories without entering a token. Links with their own token keep working and can switch over (#28)
- MCP tools `list_repo_connections`, `list_connection_repositories` and `create_repo_link` (#28)

### Changed

- Documentation screenshots record their source version and image hashes in `manifest.json`, and are only taken when the page renders in the macOS fonts (#25, #26)

### Security

- Update dnspython to 2.9.2 (GHSA-vvf4-9x63-8xvv) (#27)

## [1.4.0] - 2026-12-05

### Added

- Projects that link several repositories open each issue in the right one: security tasks go to the repository whose lockfile lists the package, and other tasks can pick a repository (`repo_link_id`, also in the MCP `create_task` / `update_task`) (#21)
- Sprints keep one milestone per linked repository (#21)
- ⌘K / Ctrl+K search for projects, pages and vulnerabilities (#23)
- Pinned projects in the sidebar (#23)

### Changed

- Dashboard, project overview and timesheet follow the new screen design (#20)
- Sidebar grouped into work, security and sales/accounting; vulnerabilities, EOL and per-organization views share one page (#23)
- Project screen has 5 tabs instead of 14, and stage changes are tidied up (#23)
- GitHub Releases are created from the CHANGELOG on version tags (#18)

### Security

- Update cross-spawn to 7.1.2 (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh; Windows only) (#22)

## [1.3.1] - 2026-11-22

### Fixed

- Dropdowns inside dialogs (such as the task form) can be clicked again (#15)

### Security

- Update Next.js and eslint-config-next to 16.4.5 (fixes 6 moderate Next.js advisories)

## [1.3.0] - 2026-11-15

### Added

- Remote MCP at `/mcp` with OAuth sign-in: add Vectana as a claude.ai connector and use it from the Claude web, desktop and mobile apps and projects, with no token to paste
- `vectana-mcp --http`: Streamable HTTP mode of the MCP server (the Docker image runs it for `/mcp`)

## [1.2.0] - 2026-11-07

### Added

- Project management: customers, deal stages, estimates and multiple roles (sales, accounting, PMO)
- Tasks with a Gantt chart, scrum board with burndown and velocity, and a maintenance list
- Security tasks created automatically per package upgrade, with the recommended version
- Timesheets, estimate vs actual, deal notes and staged billing
- GitHub and GitLab integration: issues and tasks, milestones and sprints, lockfile import on push
- Vulnerability triage with assignee, due date, comments and history
- Organization dashboard and weekly report
- Recommended upgrade version per vulnerable package
- Project API tokens for CI; SBOM import; Go, Composer, Cargo and Gradle lockfiles
- MCP server for AI clients (`@techolve/vectana-mcp`) and personal tokens
- Publish the Docker image from GitHub Actions on a version tag

### Changed

- `python -m app.worker --once` also imports linked repositories and sends the weekly report when due
- One overdue rule across the app

## [1.1.0] - 2026-11-01

### Added

- Sign in with OpenID Connect (SSO)

### Changed

- Manage tools and tasks with mise

### Documentation

- Image is public; link to the documentation site
- Add screenshot tooling for vectana-docs
- Credit OSV.dev and endoflife.date; declare AGPL-3.0 in package metadata

### Fixed

- Define the sans/mono font stacks

## [1.0.0] - 2026-10-25

### Added

- Add AGPL-3.0 license
- Show app name and version on the login right panel

## [0.1.5] - 2026-10-25

### Added

- Import runtimes from mise.toml and .tool-versions

### Changed

- Upgrade ESLint 9 -> 10 (ESLint 9 reached end of life)

## [0.1.4] - 2026-10-25

### Added

- Localized errors and emails, user locale, EOL tracking
- Sidebar-07 / login-02 layouts, EOL screens, dashboard redesign

## [0.1.3] - 2026-10-25

### Added

- Next-intl (ja/en), shadcn login-03 block and components, version display

## [0.1.2] - 2026-10-25

### Security

- Resolve vulnerabilities reported by Vectana itself

## [0.1.1] - 2026-10-25

### Added

- Vectana v0.1 monorepo — dependency vulnerability monitoring

### Changed

- Initial setup with mise and git-cliff
- Enrich git-cliff config with changelog header, footer and compare links
- Publish image as heki0824/vectana (Private)

### Documentation

- Format repository table for better readability
- Sending mail through the local docker-mailserver

### Fixed

- Add Date and Message-ID headers

[1.5.1]: https://github.com/techolve/vectana/compare/v1.5.0..v1.5.1
[1.5.0]: https://github.com/techolve/vectana/compare/v1.4.0..v1.5.0
[1.4.0]: https://github.com/techolve/vectana/compare/v1.3.1..v1.4.0
[1.3.1]: https://github.com/techolve/vectana/compare/v1.3.0..v1.3.1
[1.3.0]: https://github.com/techolve/vectana/compare/v1.2.0..v1.3.0
[1.2.0]: https://github.com/techolve/vectana/compare/v1.1.0..v1.2.0
[1.1.0]: https://github.com/techolve/vectana/compare/v1.0.0..v1.1.0
[1.0.0]: https://github.com/techolve/vectana/compare/v0.1.5..v1.0.0
[0.1.5]: https://github.com/techolve/vectana/compare/v0.1.4..v0.1.5
[0.1.4]: https://github.com/techolve/vectana/compare/v0.1.3..v0.1.4
[0.1.3]: https://github.com/techolve/vectana/compare/v0.1.2..v0.1.3
[0.1.2]: https://github.com/techolve/vectana/compare/v0.1.1..v0.1.2
[0.1.1]: https://github.com/techolve/vectana/tree/v0.1.1

<!-- generated by git-cliff -->
