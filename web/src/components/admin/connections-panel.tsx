"use client";

import { useState } from "react";
import { PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { api, hasRole, type Company, type RepoConnection, type RepoProvider } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Empty, ErrorText, LabeledField, OptionSelect } from "@/components/common";
import { useMe } from "@/components/app-shell";
import { connectionLabel, PROVIDERS } from "@/components/repo-provider";

/** GitHub owners and GitLab servers whose token projects share. `companies`:
 * those the user administers. */
export function ConnectionsPanel({ companies }: { companies: Company[] }) {
  const t = useTranslations("connections");
  const tc = useTranslations("common");
  const me = useMe();
  const { data, error, reload } = useApi<RepoConnection[]>("/repo-connections");
  const [adding, setAdding] = useState(false);
  const [renewing, setRenewing] = useState<RepoConnection | null>(null);

  // "" = every company, which only group admins may choose.
  const scopes = [
    ...(hasRole(me, "group_admin") ? [{ value: "", label: t("allCompanies") }] : []),
    ...companies.map((c) => ({ value: c.id, label: c.name })),
  ];

  async function call(fn: () => Promise<unknown>) {
    try {
      await fn();
      toast.success(tc("saved"));
      reload();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="max-w-3xl text-sm text-muted-foreground">{t("description")}</p>
        <Button onClick={() => setAdding(true)}>
          <PlusIcon /> {t("add")}
        </Button>
      </div>
      <ErrorText>{error}</ErrorText>
      {data && data.length === 0 && <Empty>{t("empty")}</Empty>}
      {data && data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("connection")}</TableHead>
              <TableHead>{t("scope")}</TableHead>
              <TableHead>{t("links")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <span className="flex items-center gap-2 font-medium">
                    <Badge variant="outline">{c.provider === "github" ? "GitHub" : "GitLab"}</Badge>
                    {connectionLabel(c)}
                  </span>
                </TableCell>
                <TableCell>
                  {c.can_edit && scopes.length > 1 ? (
                    <OptionSelect
                      value={c.company_id ?? ""}
                      onValueChange={(v) =>
                        call(() => api(`/repo-connections/${c.id}`, { method: "PATCH", json: { company_id: v || null } }))
                      }
                      options={scopes}
                    />
                  ) : (
                    (c.company_name ?? t("allCompanies"))
                  )}
                </TableCell>
                <TableCell>{c.link_count}</TableCell>
                <TableCell className="text-right">
                  {c.can_edit && (
                    <>
                      <Button variant="ghost" size="sm" onClick={() => setRenewing(c)}>
                        {t("changeToken")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive"
                        disabled={c.link_count > 0}
                        title={c.link_count > 0 ? t("inUse") : undefined}
                        onClick={() =>
                          confirm(t("confirmDelete", { name: connectionLabel(c) })) &&
                          call(() => api(`/repo-connections/${c.id}`, { method: "DELETE" }))
                        }
                      >
                        {tc("delete")}
                      </Button>
                    </>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {(adding || renewing) && (
        <ConnectionDialog
          renewing={renewing}
          scopes={scopes}
          onClose={() => {
            setAdding(false);
            setRenewing(null);
          }}
          onSaved={() => {
            setAdding(false);
            setRenewing(null);
            toast.success(tc("saved"));
            reload();
          }}
        />
      )}
    </div>
  );
}

/** Register a connection, or give an existing one (`renewing`) a new token. */
function ConnectionDialog({
  renewing,
  scopes,
  onClose,
  onSaved,
}: {
  renewing: RepoConnection | null;
  scopes: { value: string; label: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("connections");
  const tr = useTranslations("repos");
  const tc = useTranslations("common");
  const [provider, setProvider] = useState<RepoProvider>(renewing?.provider ?? "github");
  const [selfHosted, setSelfHosted] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [owner, setOwner] = useState("");
  const [company, setCompany] = useState(scopes[0]?.value ?? "");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const github = provider === "github";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (renewing) await api(`/repo-connections/${renewing.id}`, { method: "PATCH", json: { token } });
      else
        await api("/repo-connections", {
          method: "POST",
          json: {
            provider,
            base_url: selfHosted && baseUrl ? baseUrl : null,
            owner: owner.trim() || null,
            company_id: company || null,
            token,
          },
        });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{renewing ? `${t("changeToken")}: ${connectionLabel(renewing)}` : t("add")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={save}>
          <FieldGroup>
            {!renewing && (
              <>
                <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
                  <LabeledField label={tr("provider")}>
                    <OptionSelect value={provider} onValueChange={(v) => setProvider(v as RepoProvider)} options={PROVIDERS} />
                  </LabeledField>
                  <LabeledField
                    label={t(github ? "ownerGithub" : "ownerGitlab")}
                    htmlFor="connection-owner"
                    hint={t(github ? "ownerHintGithub" : "ownerHintGitlab")}
                  >
                    <Input
                      id="connection-owner"
                      required={github}
                      pattern={github ? "[A-Za-z0-9_.\\-]+" : "[A-Za-z0-9_.\\-]+(/[A-Za-z0-9_.\\-]+)*"}
                      placeholder={github ? "acme" : "group/subgroup"}
                      value={owner}
                      onChange={(e) => setOwner(e.target.value)}
                    />
                  </LabeledField>
                </div>
                <Label className="flex items-center gap-2 font-normal">
                  <Checkbox checked={selfHosted} onCheckedChange={(v) => setSelfHosted(!!v)} />
                  {tr(github ? "enterprise" : "selfHosted")}
                </Label>
                {selfHosted && (
                  <LabeledField label={tr("baseUrl")} htmlFor="connection-base" hint={tr(github ? "baseUrlHintGithub" : "baseUrlHintGitlab")}>
                    <Input
                      id="connection-base"
                      type="url"
                      required
                      placeholder={github ? "https://github.example.com/api/v3" : "https://gitlab.example.com"}
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                    />
                  </LabeledField>
                )}
                <LabeledField label={t("scope")} hint={t("scopeHint")}>
                  <OptionSelect value={company} onValueChange={setCompany} options={scopes} />
                </LabeledField>
              </>
            )}
            <LabeledField label={tr("token")} htmlFor="connection-token" hint={t(github ? "tokenHintGithub" : "tokenHintGitlab")}>
              <Input id="connection-token" type="password" required autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
            </LabeledField>
            <ErrorText>{error}</ErrorText>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                {tc("cancel")}
              </Button>
              <Button type="submit" disabled={saving}>
                {tc("save")}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
