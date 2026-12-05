"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MoreHorizontalIcon, PinIcon, PinOffIcon, RefreshCwIcon, SettingsIcon } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { useRouter } from "@/i18n/navigation";
import { api, SEVERITIES, type Company, type Department, type Match, type Project } from "@/lib/api";
import { usePinnedProjects } from "@/lib/pins";
import { useApi } from "@/lib/hooks";
import { useMe, usePageCrumb } from "@/components/app-shell";
import { ProjectStatusBadge, shortDate, userLabel } from "@/components/sales/status";
import { OverviewPanel } from "@/components/project/overview-panel";
import { EstimatesPanel } from "@/components/project/estimates-panel";
import { ActivityPanel } from "@/components/project/activity-panel";
import { ActualsPanel } from "@/components/project/actuals-panel";
import { SecurityPanel } from "@/components/project/security-panel";
import { TasksPanel } from "@/components/project/tasks-panel";
import { Button } from "@/components/ui/button";
import { ErrorText, PageTabs, SubTabs } from "@/components/common";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MatchTable } from "@/components/match-table";
import { EolPanel } from "@/components/project/eol-panel";
import { PackagesPanel } from "@/components/project/packages-panel";
import { MembersPanel } from "@/components/project/members-panel";
import { WebhooksPanel } from "@/components/project/webhooks-panel";
import { TokensPanel } from "@/components/project/tokens-panel";
import { ReposPanel } from "@/components/project/repos-panel";
import { SettingsPanel } from "@/components/project/settings-panel";
import { cn } from "@/lib/utils";

type Tab = "overview" | "tasks" | "security" | "business" | "settings";
type SecuritySection = "tasks" | "vulns" | "eol" | "packages";
type BusinessSection = "activity" | "estimates" | "actuals";
type SettingsSection = "basic" | "members" | "repos" | "webhooks" | "tokens";

function ProjectDetail() {
  const t = useTranslations();
  const id = useSearchParams().get("id");
  const router = useRouter();
  const me = useMe();
  const { isPinned, toggle } = usePinnedProjects();
  const [tab, setTab] = useState<Tab>("overview");
  const [secSection, setSecSection] = useState<SecuritySection>("tasks");
  const [bizSection, setBizSection] = useState<BusinessSection>("estimates");
  const [section, setSection] = useState<SettingsSection | null>(null);
  const { data: project, error, reload } = useApi<Project>(id ? `/projects/${id}` : null);
  const { data: matches, reload: reloadMatches } = useApi<Match[]>(id ? `/vulnerabilities?project_id=${id}&status=` : null);
  const { data: companies } = useApi<Company[]>("/companies");
  const { data: departments } = useApi<Department[]>("/departments");
  usePageCrumb(project?.name);

  if (!id) return <ErrorText>{t("project.notSpecified")}</ErrorText>;
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!project) return null;

  const canWrite = project.my_level === "write" || project.my_level === "manage";
  const canManage = project.my_level === "manage";
  const refreshAll = () => {
    reload();
    reloadMatches();
  };

  async function scan() {
    try {
      const r = await api<{ packages: number }>(`/projects/${id}/scan`, { method: "POST" });
      toast.success(t("project.scanStarted", { count: r.packages }));
      setTimeout(refreshAll, 5000);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  // Overview cards link into a tab and, inside it, the matching section.
  function openTab(to: "estimates" | "actuals" | "security" | "activity" | "settings") {
    if (to === "security") {
      setSecSection("tasks");
      setTab("security");
    } else if (to === "settings") {
      setSection("members");
      setTab("settings");
    } else {
      setBizSection(to);
      setTab("business");
    }
  }

  const deal = !me.is_partner && project.is_deal;
  const alarm = project.open_counts.CRITICAL + project.open_counts.HIGH + project.eol_counts.eol;
  const business = { value: "business" as const, label: t("project.tabs.business") };
  const delivery: { value: Tab; label: React.ReactNode }[] = [
    { value: "tasks", label: t("project.tabs.tasks") },
    {
      value: "security",
      label: (
        <span className="inline-flex items-center gap-1.5">
          {t("project.tabs.security")}
          {project.open_security_tasks > 0 && (
            <span
              className={cn(
                "rounded-full px-1.5 text-xs font-semibold tabular-nums",
                alarm ? "bg-red-600/10 text-red-700 dark:text-red-400" : "bg-muted text-foreground/70",
              )}
            >
              {project.open_security_tasks}
            </span>
          )}
        </span>
      ),
    },
  ];
  // Before the order the money tab comes right after the overview.
  const tabs: { value: Tab; label: React.ReactNode }[] = [
    { value: "overview", label: t("project.tabs.overview") },
    ...(me.is_partner ? delivery : deal ? [business, ...delivery] : [...delivery, business]),
    { value: "settings", label: t("project.tabs.settings") },
  ];
  const sections: SettingsSection[] = canManage ? ["basic", "members", "repos", "webhooks", "tokens"] : ["members"];
  const current = section && sections.includes(section) ? section : sections[0];
  const meta = [
    project.customer?.name ?? (me.is_partner ? null : t("projects.internal")),
    project.manager ? t("project.managerIs", { name: userLabel(project.manager) }) : null,
    project.starts_on || project.ends_on ? `${shortDate(project.starts_on)} – ${shortDate(project.ends_on)}` : null,
  ].filter(Boolean);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold">{project.name}</h1>
            <ProjectStatusBadge status={project.status} />
          </div>
          {meta.length > 0 && <p className="mt-1 text-sm text-muted-foreground">{meta.join(" ・ ")}</p>}
        </div>
        <div className="flex items-center gap-2">
          {canWrite && (
            <Button variant="outline" onClick={scan}>
              <RefreshCwIcon /> {t("project.scan")}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label={t("project.more")} />}>
              <MoreHorizontalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuItem onClick={() => toggle(project.id)}>
                {isPinned(project.id) ? <PinOffIcon /> : <PinIcon />}
                {isPinned(project.id) ? t("project.unpin") : t("project.pin")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  setSection(null);
                  setTab("settings");
                }}
              >
                <SettingsIcon />
                {t("project.tabs.settings")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <PageTabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "overview" && (
        <OverviewPanel project={project} canManage={canManage} onSaved={reload} openTab={openTab} />
      )}
      {tab === "tasks" && <TasksPanel project={project} canWrite={canWrite} />}
      {tab === "security" && (
        <>
          <SubTabs
            value={secSection}
            onChange={setSecSection}
            label={t("project.tabs.security")}
            tabs={[
              { value: "tasks", label: t("project.security.tasks"), count: project.open_security_tasks },
              { value: "vulns", label: t("project.security.vulns"), count: SEVERITIES.reduce((n, k) => n + project.open_counts[k], 0) },
              { value: "eol", label: t("project.security.eol"), count: project.eol_counts.eol + project.eol_counts.approaching },
              { value: "packages", label: t("project.security.packages"), count: project.package_count },
            ]}
          />
          {secSection === "tasks" && (
            <SecurityPanel project={project} canWrite={canWrite} canManage={canManage} onChanged={refreshAll} />
          )}
          {secSection === "vulns" && matches && (
            <MatchTable matches={matches} onChanged={refreshAll} canTriage={canWrite} empty={t("project.noMatches")} />
          )}
          {secSection === "eol" && <EolPanel projectId={project.id} canWrite={canWrite} onChanged={reload} />}
          {secSection === "packages" && (
            <PackagesPanel projectId={project.id} canWrite={canWrite} onChanged={refreshAll} />
          )}
        </>
      )}
      {tab === "business" && !me.is_partner && (
        <>
          <SubTabs
            value={bizSection}
            onChange={setBizSection}
            label={t("project.tabs.business")}
            tabs={[
              { value: "estimates", label: t("project.business.estimates"), count: project.estimate_count ?? 0 },
              { value: "activity", label: t("project.business.activity") },
              ...(deal ? [] : [{ value: "actuals" as const, label: t("project.business.actuals") }]),
            ]}
          />
          {bizSection === "activity" && <ActivityPanel project={project} onChanged={reload} />}
          {bizSection === "estimates" && <EstimatesPanel project={project} onChanged={reload} />}
          {bizSection === "actuals" && <ActualsPanel project={project} />}
        </>
      )}
      {tab === "settings" && (
        <div className="flex flex-col gap-6 md:flex-row md:items-start">
          <nav aria-label={t("project.tabs.settings")} className="flex gap-1 overflow-x-auto md:w-52 md:flex-none md:flex-col">
            {sections.map((s) => (
              <button
                key={s}
                type="button"
                aria-current={s === current ? "page" : undefined}
                onClick={() => setSection(s)}
                className={cn(
                  "rounded-md px-3 py-2 text-left text-sm whitespace-nowrap hover:bg-muted",
                  s === current ? "bg-muted font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {t(`project.settingsNav.${s}`)}
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1">
            {current === "basic" && departments && (
              <SettingsPanel
                project={project}
                departments={departments}
                onSaved={reload}
                onDeleted={() => router.replace("/projects/")}
              />
            )}
            {current === "members" && companies && (
              <MembersPanel projectId={project.id} canManage={canManage} companies={companies} />
            )}
            {current === "repos" && <ReposPanel projectId={project.id} canManage={canManage} />}
            {current === "webhooks" && <WebhooksPanel projectId={project.id} />}
            {current === "tokens" && <TokensPanel projectId={project.id} />}
          </div>
        </div>
      )}
    </>
  );
}

export default function ProjectDetailPage() {
  return (
    <Suspense>
      <ProjectDetail />
    </Suspense>
  );
}
