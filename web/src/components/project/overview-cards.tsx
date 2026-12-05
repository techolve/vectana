"use client";

import { useTranslations } from "next-intl";

import {
  yen,
  type Activity,
  type Actuals,
  type Estimate,
  type Invoice,
  type Member,
  type Project,
  type Task,
} from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EstimateStatusBadge, shortDate, userLabel } from "@/components/sales/status";
import { InvoiceStatusBadge } from "@/components/billing/invoice-common";
import { SeverityBadge } from "@/components/common";

/** Opens another tab of the project page. */
export type OpenTab = (tab: "estimates" | "actuals" | "security" | "activity" | "settings") => void;

function More({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="text-sm font-medium hover:underline">
      {children}
    </button>
  );
}

/** Every estimate of the project: the first build, additions and maintenance renewals. */
export function EstimatesCard({ project, openTab }: { project: Project; openTab: OpenTab }) {
  const t = useTranslations();
  const { data } = useApi<Estimate[]>(`/projects/${project.id}/estimates`);
  if (!data) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("overviewCards.estimates")}</CardTitle>
        <CardDescription>{t("overviewCards.estimatesHint")}</CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" onClick={() => openTab("estimates")}>
            {t("overviewCards.openEstimates")}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("projects.noEstimate")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("overviewCards.estimate")}</TableHead>
                <TableHead>{t("overviewCards.kind")}</TableHead>
                <TableHead className="text-right">{t("overviewCards.amount")}</TableHead>
                <TableHead className="text-right">{t("overviewCards.effort")}</TableHead>
                <TableHead>{t("overviewCards.status")}</TableHead>
                <TableHead>{t("overviewCards.date")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="font-medium">{e.title}</TableCell>
                  <TableCell className="text-xs">{t(`labels.estimateKind.${e.kind}`)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {e.billing === "monthly" && e.amount != null ? t("projects.perMonth", { amount: yen(e.amount) }) : yen(e.amount)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {e.effort_days != null ? t("overviewCards.days", { days: e.effort_days }) : "—"}
                  </TableCell>
                  <TableCell>
                    <EstimateStatusBadge status={e.status} />
                  </TableCell>
                  <TableCell className="text-xs tabular-nums">{shortDate(e.decided_on ?? e.issued_on ?? e.created_at.slice(0, 10))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

/** The billing schedule made from won estimates. Hidden when the user cannot see invoices. */
export function InvoicesCard({ project, openTab }: { project: Project; openTab: OpenTab }) {
  const t = useTranslations();
  const { data, error } = useApi<Invoice[]>(`/projects/${project.id}/invoices`);
  if (error || !data) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("overviewCards.invoices")}</CardTitle>
        <CardDescription>{t("overviewCards.invoicesHint")}</CardDescription>
        <CardAction>
          <More onClick={() => openTab("estimates")}>{t("overviewCards.editSchedule")}</More>
        </CardAction>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("overviewCards.noInvoices")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("overviewCards.invoice")}</TableHead>
                <TableHead>{t("overviewCards.plannedOn")}</TableHead>
                <TableHead className="text-right">{t("overviewCards.amountExTax")}</TableHead>
                <TableHead>{t("overviewCards.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((inv) => (
                <TableRow key={inv.id}>
                  <TableCell>
                    <div className="font-medium">{inv.label}</div>
                    <div className="text-xs text-muted-foreground">
                      {inv.estimate_title} ({inv.seq}/{inv.count})
                    </div>
                  </TableCell>
                  <TableCell className="text-xs tabular-nums">{shortDate(inv.planned_on)}</TableCell>
                  <TableCell className="text-right tabular-nums">{yen(inv.amount)}</TableCell>
                  <TableCell>
                    <InvoiceStatusBadge invoice={inv} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

/** Estimated against actual days, per phase, with overruns in orange. */
export function ActualsCard({ project, openTab }: { project: Project; openTab: OpenTab }) {
  const t = useTranslations();
  const { data } = useApi<Actuals>(`/projects/${project.id}/actuals`);
  if (!data) return null;
  const d = (n: number) => Math.round(n * 10) / 10;
  const phases = data.phases.filter((p) => p.estimate_days != null || p.actual_days > 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("overviewCards.actuals")}</CardTitle>
        <CardDescription>{t("overviewCards.actualsHint")}</CardDescription>
        <CardAction>
          <More onClick={() => openTab("actuals")}>{t("overviewCards.details")}</More>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {phases.length === 0 && data.actual_days === 0 ? (
          <p className="text-sm text-muted-foreground">{t("actuals.empty")}</p>
        ) : (
          phases.map((p) => {
            const over = p.estimate_days != null && p.actual_days > p.estimate_days;
            const pct = p.estimate_days ? Math.min((p.actual_days / p.estimate_days) * 100, 100) : p.actual_days ? 100 : 0;
            return (
              <div key={p.task_id ?? "none"} className="grid grid-cols-[minmax(0,8rem)_1fr_auto] items-center gap-3 text-sm">
                <span className="truncate">{p.title ?? t("actuals.noPhase")}</span>
                <span aria-hidden className="relative h-3 overflow-hidden rounded bg-muted">
                  <span className={cn("absolute inset-y-0 left-0 rounded", over ? "bg-orange-500" : "bg-foreground/60")} style={{ width: `${pct}%` }} />
                </span>
                <span className="text-xs whitespace-nowrap tabular-nums">
                  {t("overviewCards.actualOfEstimate", {
                    actual: d(p.actual_days),
                    estimate: p.estimate_days != null ? d(p.estimate_days) : "—",
                  })}
                  {over && p.estimate_days != null && (
                    <b className="ml-1 text-orange-700 dark:text-orange-400">+{d(p.actual_days - p.estimate_days)}</b>
                  )}
                </span>
              </div>
            );
          })
        )}
        <div className="mt-1 flex flex-wrap gap-x-4 border-t pt-3 text-sm">
          <span>
            {t("overviewCards.total")}{" "}
            <b className="tabular-nums">
              {t("overviewCards.actualOfEstimate", {
                actual: d(data.actual_days),
                estimate: data.estimate_days != null ? d(data.estimate_days) : "—",
              })}
            </b>
          </span>
          {data.estimate_amount != null && <span className="text-muted-foreground">{yen(data.estimate_amount)}</span>}
        </div>
      </CardContent>
    </Card>
  );
}

/** Open security tasks: one upgrade each, soonest first. */
export function SecurityCard({ project, openTab }: { project: Project; openTab: OpenTab }) {
  const t = useTranslations();
  const { data } = useApi<Task[]>(`/projects/${project.id}/tasks?kind=security`);
  if (!data) return null;
  const open = data
    .filter((x) => x.status !== "done")
    .sort((a, b) => (a.effective_due ?? "9999").localeCompare(b.effective_due ?? "9999"));
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("overviewCards.security")}</CardTitle>
        <CardAction>
          <More onClick={() => openTab("security")}>{t("overviewCards.details")}</More>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tabular-nums">{open.length}</span>
          <span className="text-sm text-muted-foreground">{t("overviewCards.securityOpen")}</span>
        </div>
        {open.slice(0, 4).map((task) => (
          <div key={task.id} className="flex items-center gap-2 text-sm">
            {task.security?.max_severity && <SeverityBadge severity={task.security.max_severity} />}
            <span className="min-w-0 flex-1 truncate">{task.title}</span>
            <span className={cn("text-xs tabular-nums", task.overdue ? "font-medium text-red-700 dark:text-red-400" : "text-muted-foreground")}>
              {task.effective_due ? shortDate(task.effective_due) : "—"}
            </span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function MembersCard({ project, openTab }: { project: Project; openTab: OpenTab }) {
  const t = useTranslations();
  const { data } = useApi<Member[]>(`/projects/${project.id}/members`);
  if (!data) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("overviewCards.members")}</CardTitle>
        <CardAction>
          <More onClick={() => openTab("settings")}>{t("overviewCards.manage")}</More>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {data.length === 0 && <p className="text-sm text-muted-foreground">{t("overviewCards.noMembers")}</p>}
        {data.map((m) => (
          <div key={m.id} className="flex items-center gap-2 text-sm">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold">
              {userLabel(m).slice(0, 2)}
            </span>
            <span className="min-w-0 flex-1 truncate">{userLabel(m)}</span>
            <span className="text-xs text-muted-foreground">{t(`labels.projectRole.${m.role}`)}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** The two latest deal notes. */
export function RecentActivityCard({ project, openTab }: { project: Project; openTab: OpenTab }) {
  const t = useTranslations();
  const { data } = useApi<Activity[]>(`/projects/${project.id}/activities`);
  if (!data || data.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("overviewCards.activity")}</CardTitle>
        <CardAction>
          <More onClick={() => openTab("activity")}>{t("overviewCards.details")}</More>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {data.slice(0, 2).map((a) => (
          <div key={a.id}>
            <div className="text-xs text-muted-foreground">
              {shortDate(a.occurred_on)} {t(`activity.kind.${a.kind}`)}
              {a.participants ? ` ・ ${a.participants}` : ""}
            </div>
            <p className="line-clamp-2">{a.body}</p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
