"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { Link, useRouter } from "@/i18n/navigation";
import { SEVERITIES, type Dashboard, type Project, type Severity, type SeverityCounts, type Task } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Empty, ErrorText, PageHeader, SeverityCountsInline, useFormatDate } from "@/components/common";
import { EOL_STYLE } from "@/components/eol-table";
import { useMe } from "@/components/app-shell";
import { TaskRow } from "@/components/task/task-list";

export default function DashboardPage() {
  const t = useTranslations();
  const me = useMe();
  const { data, error } = useApi<Dashboard>("/dashboard");

  return (
    <>
      <PageHeader title={t("dashboard.title")} description={t("dashboard.description", { group: me.group_name })} />
      <ErrorText>{error}</ErrorText>
      {data && (
        <>
          <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
            <div className="min-w-0 xl:flex-[2]">
              <TasksCard overdue={data.triage.overdue} />
            </div>
            <div className="flex min-w-0 flex-col gap-4 xl:flex-1">
              <SeveritySummary counts={data.open_counts} overdue={data.triage.overdue} eol={data.eol_counts} />
            </div>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{t("dashboard.health")}</CardTitle>
              <CardDescription>{t("dashboard.healthDescription")}</CardDescription>
              <CardAction>
                <Link href="/projects/" className="text-sm font-medium hover:underline">
                  {t("dashboard.seeAll")}
                </Link>
              </CardAction>
            </CardHeader>
            <CardContent>
              {data.projects.length === 0 ? (
                <Empty>
                  {t("dashboard.noProjects")}{" "}
                  {data.package_count === 0 &&
                    t.rich("dashboard.emptyHint", {
                      link: (chunks) => (
                        <Link href="/projects/" className="underline">
                          {chunks}
                        </Link>
                      ),
                    })}
                </Empty>
              ) : (
                <ProjectHealthTable projects={data.projects} />
              )}
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}

type TaskScope = "mine" | "team" | "unassigned";

/** What to work on next: my tasks, my projects' tasks, or nobody's yet. */
function TasksCard({ overdue }: { overdue: number }) {
  const t = useTranslations();
  const router = useRouter();
  const [scope, setScope] = useState<TaskScope>("mine");
  const { data: mine } = useApi<Task[]>("/tasks?scope=mine&limit=100");
  const { data: team } = useApi<Task[]>("/tasks?scope=team&limit=100");
  const { data: unassigned } = useApi<Task[]>("/tasks?scope=unassigned&limit=100");
  const lists = { mine, team, unassigned };
  const data = lists[scope]?.slice(0, 10);
  const count = (l?: Task[]) => (l ? (l.length >= 100 ? "99+" : String(l.length)) : undefined);
  const open = (task: Task) => router.push({ pathname: "/projects/detail/", query: { id: task.project_id } });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("dashboard.tasks")}</CardTitle>
        {overdue > 0 && (
          <CardDescription>
            <Link
              href={{ pathname: "/vulnerabilities/", query: { status: "open,ack", overdue: "true" } }}
              className="font-medium text-red-700 hover:underline dark:text-red-400"
            >
              {t("dashboard.overdueVulns", { count: overdue })}
            </Link>
          </CardDescription>
        )}
        <CardAction>
          <ScopeSwitch
            value={scope}
            onChange={setScope}
            tabs={[
              { value: "mine", label: t("dashboard.tasksMine"), count: count(mine) },
              { value: "team", label: t("dashboard.tasksTeam"), count: count(team) },
              { value: "unassigned", label: t("dashboard.tasksUnassigned"), count: count(unassigned) },
            ]}
          />
        </CardAction>
      </CardHeader>
      <CardContent>
        {data &&
          (data.length === 0 ? (
            <Empty>{t("dashboard.tasksEmpty")}</Empty>
          ) : (
            <Table>
              <TableBody>
                {data.map((task) => (
                  <TaskRow key={task.id} task={task} onOpen={open} showProject />
                ))}
              </TableBody>
            </Table>
          ))}
      </CardContent>
    </Card>
  );
}

function ScopeSwitch<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { value: T; label: string; count?: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" className="inline-flex rounded-lg bg-muted p-0.5">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          aria-pressed={tab.value === value}
          onClick={() => onChange(tab.value)}
          className={cn(
            "rounded-md px-2.5 py-1 text-sm whitespace-nowrap",
            tab.value === value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {tab.label}
          {tab.count != null && <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}

const SEVERITY_BAR: Record<Severity, string> = {
  CRITICAL: "bg-red-600",
  HIGH: "bg-orange-500",
  MEDIUM: "bg-yellow-400",
  LOW: "bg-blue-400",
  UNKNOWN: "bg-muted-foreground/40",
};

/** Open vulnerabilities as one stacked bar by severity, with EOL counts underneath. */
function SeveritySummary({
  counts,
  overdue,
  eol,
}: {
  counts: SeverityCounts;
  overdue: number;
  eol: { eol: number; approaching: number };
}) {
  const t = useTranslations();
  const total = SEVERITIES.reduce((s, k) => s + counts[k], 0);
  const shown = SEVERITIES.filter((k) => counts[k] > 0);
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("dashboard.vulns")}</CardTitle>
        <CardAction>
          <Link href="/vulnerabilities/" className="text-sm font-medium hover:underline">
            {t("dashboard.seeAll")}
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <span className="text-3xl font-semibold tabular-nums">{total}</span>
        <div
          role="img"
          aria-label={shown.map((k) => `${k} ${counts[k]}`).join(", ") || t("common.none")}
          className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted"
        >
          {shown.map((k) => (
            <Link
              key={k}
              href={{ pathname: "/vulnerabilities/", query: { severity: k } }}
              className={SEVERITY_BAR[k]}
              style={{ flex: counts[k] }}
              aria-label={`${k} ${counts[k]}`}
            />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
          {SEVERITIES.filter((k) => k !== "UNKNOWN" || counts[k] > 0).map((k) => (
            <Link
              key={k}
              href={{ pathname: "/vulnerabilities/", query: { severity: k } }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap hover:underline"
            >
              <span aria-hidden className={cn("size-2.5 rounded-full", SEVERITY_BAR[k])} />
              <span className="font-medium">{k}</span>
              <span className="text-muted-foreground tabular-nums">
                {counts[k]}・{pct(counts[k])}%
              </span>
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-t pt-3 text-sm text-muted-foreground">
          <span>
            {t("dashboard.overdue")} <b className={cn("tabular-nums", overdue ? "text-red-700 dark:text-red-400" : "text-foreground")}>{overdue}</b>
          </span>
          <Link href="/eol/" className="hover:underline">
            {t("dashboard.eolReached")} <b className="text-foreground tabular-nums">{eol.eol}</b>
          </Link>
          <Link href="/eol/" className="hover:underline">
            {t("dashboard.eolApproaching")} <b className="text-foreground tabular-nums">{eol.approaching}</b>
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

function ProjectHealthTable({ projects }: { projects: Project[] }) {
  const t = useTranslations();
  const formatDate = useFormatDate();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("dashboard.project")}</TableHead>
          <TableHead>{t("dashboard.vulns")}</TableHead>
          <TableHead>{t("dashboard.eol")}</TableHead>
          <TableHead className="text-right">{t("dashboard.packages")}</TableHead>
          <TableHead>{t("dashboard.lastScanned")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {projects.map((p) => (
          <TableRow key={p.id}>
            <TableCell>
              <Link href={{ pathname: "/projects/detail/", query: { id: p.id } }} className="font-medium hover:underline">
                {p.name}
              </Link>
            </TableCell>
            <TableCell>
              <SeverityCountsInline counts={p.open_counts} empty={t("common.none")} />
            </TableCell>
            <TableCell>
              {p.eol_counts.eol + p.eol_counts.approaching === 0 ? (
                <span className="text-xs text-muted-foreground">{t("common.none")}</span>
              ) : (
                <span className="flex flex-wrap gap-1">
                  {p.eol_counts.eol > 0 && (
                    <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold", EOL_STYLE.eol)}>
                      {t("eol.statusLabel.eol")} {p.eol_counts.eol}
                    </span>
                  )}
                  {p.eol_counts.approaching > 0 && (
                    <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold", EOL_STYLE.approaching)}>
                      {t("eol.statusLabel.approaching")} {p.eol_counts.approaching}
                    </span>
                  )}
                </span>
              )}
            </TableCell>
            <TableCell className="text-right tabular-nums">{p.package_count}</TableCell>
            <TableCell className="text-xs">{formatDate(p.last_scanned_at)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
