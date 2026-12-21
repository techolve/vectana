import type { RepoConnectionRef, RepoProvider } from "@/lib/api";

export const PROVIDERS: { value: RepoProvider; label: string }[] = [
  { value: "github", label: "GitHub" },
  { value: "gitlab", label: "GitLab" },
];

/** "github.com / techolve", "gitlab.example.com" */
export function connectionLabel(c: RepoConnectionRef): string {
  const host = c.base_url === "https://api.github.com" ? "github.com" : c.base_url.replace(/^https?:\/\//, "").replace(/\/api\/v3$/, "");
  return c.owner ? `${host} / ${c.owner}` : host;
}

/** Whether a connection reaches a repository on its server. */
export function connectionCovers(c: RepoConnectionRef, provider: RepoProvider, baseUrl: string, repo: string): boolean {
  return (
    c.provider === provider &&
    c.base_url === baseUrl &&
    (c.owner === "" || repo.toLowerCase().startsWith(`${c.owner.toLowerCase()}/`))
  );
}
