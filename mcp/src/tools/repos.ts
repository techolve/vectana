import { z } from "zod";

import { apiEnum, defineTool, given, id, type Schemas } from "./define.ts";

type RepoLink = Schemas["RepoLinkOut"];

/** The webhook secret must not reach a conversation. The web app shows it when
 * a webhook has to be registered by hand. */
function withoutSecret({ webhook_secret: _, ...link }: RepoLink) {
  return link;
}

export const repoTools = [
  defineTool({
    name: "list_repo_connections",
    title: "List repository connections",
    description:
      "GitHub owners (organizations or personal accounts) and GitLab servers an administrator registered, which the project may link repositories through. Adding one needs an access token: administrators do that in the web app. Project managers only.",
    input: { project_id: id("Project") },
    run: ({ project_id }, c) => c.get(`/api/projects/${project_id}/repo-connections`),
  }),
  defineTool({
    name: "list_connection_repositories",
    title: "List repositories of a connection",
    description: "Full names of the repositories a connection reaches (archived ones left out). Project managers only.",
    input: {
      project_id: id("Project"),
      connection_id: id("Connection (from list_repo_connections)"),
      search: z.string().max(200).optional().describe("Part of the name"),
    },
    run: ({ project_id, connection_id, search }, c) =>
      c.get(`/api/projects/${project_id}/repo-connections/${connection_id}/repositories`, { search }),
  }),
  defineTool({
    name: "create_repo_link",
    title: "Link a repository",
    description:
      "Link a GitHub / GitLab repository to a project through a registered connection, then import its lockfiles, SBOMs and open issues in the background. With sync_issues, tasks made from then on become issues in the repository; with security_issues, so do automatic security tasks. Both are visible to everyone who can see the repository, so ask before turning them on for a public one. Project managers only.",
    write: true,
    input: {
      project_id: id("Project"),
      repo: z.string().max(300).describe("owner/name, or group/project"),
      provider: apiEnum<Schemas["RepoProvider"]>()(["github", "gitlab"]).default("github"),
      connection_id: id("Connection").optional().describe("Default: the one that covers the repository"),
      sync_issues: z.boolean().describe("Keep issues and tasks in step, both ways"),
      security_issues: z.boolean().describe("Open issues for security tasks created automatically"),
      import_paths: z.array(z.string()).max(50).optional().describe("Globs of files to import. Default: everywhere"),
      register_webhook: z.boolean().optional().describe("Register the webhook (default true)"),
    },
    run: async ({ project_id, ...body }, c) =>
      withoutSecret((await c.post(`/api/projects/${project_id}/repo-links`, given(body))) as RepoLink),
  }),
  defineTool({
    name: "list_repo_links",
    title: "List linked repositories",
    description:
      "GitHub / GitLab repositories linked to a project: default branch, whether issues sync, the last import and the last error. When webhook_registered is false, a manager finds the secret to register it by hand in the web app.",
    input: { project_id: id("Project") },
    run: async ({ project_id }, c) =>
      ((await c.get(`/api/projects/${project_id}/repo-links`)) as RepoLink[]).map(withoutSecret),
  }),
  defineTool({
    name: "import_from_repo",
    title: "Import dependency files from a repository",
    description:
      "Read the lockfiles and SBOMs on the default branch of a linked repository now (it also happens on push and daily). Returns each file's result. Project managers only.",
    write: true,
    idempotent: true,
    input: { repo_link_id: id("Repository link (from list_repo_links)") },
    run: ({ repo_link_id }, c) => c.post(`/api/repo-links/${repo_link_id}/import`),
  }),
  defineTool({
    name: "sync_repo_issues",
    title: "Import issues from a repository",
    description:
      "Bring the open issues and milestones of a linked repository in as tasks and sprints (catching up on missed webhooks). Project managers only.",
    write: true,
    idempotent: true,
    input: { repo_link_id: id("Repository link (from list_repo_links)") },
    run: ({ repo_link_id }, c) => c.post(`/api/repo-links/${repo_link_id}/sync`),
  }),
];
