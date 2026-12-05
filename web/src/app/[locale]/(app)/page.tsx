"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { Link, useRouter } from "@/i18n/navigation";
import { SEVERITIES, type Dashboard, type Project, type Severity, type SeverityCounts, type Task } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Empty,
  ErrorText,
  PageHeader,
  PageTabs,
  SeverityCountsInline,
  useFormatDate,
} from "@/components/common";
import { MatchTable } from "@/components/match-table";
import { EOL_STYLE, EolTable } from "@/components/eol-table";
import { useMe } from "@/components/app-shell";
import { TaskRow } from "@/components/task/task-list";

export default function DashboardPage() {
  const t = useTranslations();
  const me = useMe();
  const { data, error, reload } = useApi<Dashboard>("/dashboard");
  const [tab, setTab] = useState<"vulns" | "eol">("vulns");

  return (
    <>
      <PageHeader title={t("dashboard.title")} description={t("dashboard.description", { group: me.group_name })} />
      <ErrorText>{error}</ErrorText>
      {data && (
        <>
          <div className="grid grid-cols-1 overflow-hidden rounded-xl border sm:grid-cols-3">
            <KpiCell
              label={t("dashboard.mine")}
              value={data.triage.mine}
              href={{ pathname: "/vulnerabilities/", query: { status: "open,ack", assignee: "me" } }}
            />
            <KpiCell
              label={t("dashboard.overdue")}
              value={data.triage.overdue}
              danger={data.triage.overdue > 0}
              href={{ pathname: "/vulnerabilities/", query: { status: "open,ack", overdue: "true" } }}
            />
            <KpiCell
              label={t("dashboard.unassigned")}
              value={data.triage.unassigned}
              note={t("dashboard.assign")}
              href={{ pathname: "/vulnerabilities/", query: { status: "open", assignee: "none" } }}
            />
          </div>

          <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
            <div className="min-w-0 xl:flex-[2]">
              <TasksCard />
            </div>
            <div className="flex min-w-0 flex-col gap-4 xl:flex-1">
              <SeveritySummary counts={data.open_counts} overdue={data.triage.overdue} eol={data.eol_counts} />
              <div className="grid grid-cols-2 overflow-hidden rounded-xl border">
                <KpiCell label={t("dashboard.projects")} value={data.project_count} href="/projects/" small />
                <KpiCell label={t("dashboard.packages")} value={data.package_count} small />
              </div>
            </div>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{t("dashboard.health")}</CardTitle>
              <CardDescription>{t("dashboard.healthDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              {data.projects.length === 0 ? (
                <Empty>{t("dashboard.noProjects")}</Empty>
              ) : (
                <ProjectHealthTable projects={data.projects} />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("dashboard.todo")}</CardTitle>
              <CardAction />
            </CardHeader>
            <CardContent>
              <PageTabs
                value={tab}
                onChange={setTab}
                tabs={[
                  { value: "vulns", label: t("dashboard.tabVulns", { count: data.recent.length }) },
                  { value: "eol", label: t("dashboard.tabEol", { count: data.eol.length }) },
                ]}
              />
              {tab === "vulns" && (
                <MatchTable
                  matches={data.recent}
                  onChanged={reload}
                  showProject
                  empty={
                    <>
                      {t("dashboard.empty")}{" "}
                      {data.package_count === 0 &&
                        t.rich("dashboard.emptyHint", {
                          link: (chunks) => (
                            <Link href="/projects/" className="underline">
                              {chunks}
                            </Link>
                          ),
                        })}
                    </>
                  }
                />
              )}
              {tab === "eol" &&
                (data.eol.length === 0 ? <Empty>{t("dashboard.eolEmpty")}</Empty> : <EolTable findings={data.eol} showProject />)}
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}

type TaskScope = "mine" | "team" | "unassigned";

/** What to work on next: my tasks, my projects' tasks, or nobody's yet. */
function TasksCard() {
  const t = useTranslations();
  const router = useRouter();
  const [scope, setScope] = useState<TaskScope>("mine");
  const { data } = useApi<Task[]>(`/tasks?scope=${scope}&limit=10`);
  const open = (task: Task) => router.push({ pathname: "/projects/detail/", query: { id: task.project_id } });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("dashboard.tasks")}</CardTitle>
      </CardHeader>
      <CardContent>
        <PageTabs
          value={scope}
          onChange={setScope}
          tabs={[
            { value: "mine", label: t("dashboard.tasksMine") },
            { value: "team", label: t("dashboard.tasksTeam") },
            { value: "unassigned", label: t("dashboard.tasksUnassigned") },
          ]}
        />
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

/** One cell of a bordered KPI strip; only an alarming number gets colour. */
function KpiCell({
  label,
  value,
  note,
  danger,
  small,
  href,
}: {
  label: string;
  value: number;
  note?: string;
  danger?: boolean;
  small?: boolean;
  href?: React.ComponentProps<typeof Link>["href"];
}) {
  const cls = cn(
    "flex h-full flex-col gap-1 border-b px-5 py-4 last:border-0 sm:border-r sm:border-b-0",
    href && "hover:bg-muted/50",
  );
  const body = (
    <>
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className={cn("font-semibold tabular-nums", small ? "text-2xl" : "text-3xl", danger && "text-red-700 dark:text-red-400")}>
        {value}
      </span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </>
  );
  return href ? (
    <Link href={href} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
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
        <div className="grid grid-cols-2 gap-y-1 text-sm">
          {SEVERITIES.filter((k) => k !== "UNKNOWN" || counts[k] > 0).map((k) => (
            <Link
              key={k}
              href={{ pathname: "/vulnerabilities/", query: { severity: k } }}
              className="inline-flex items-center gap-1.5 hover:underline"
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
