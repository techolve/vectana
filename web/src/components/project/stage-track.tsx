"use client";

import { useState } from "react";
import { ArrowRightIcon, CheckCheckIcon, CheckIcon, PauseIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { api, ARCHIVED_STATUSES, DELIVERY_STATUSES, MANAGED_STATUSES, yen, type Estimate, type Project, type ProjectMethod, type ProjectStatus } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LabeledField, OptionSelect } from "@/components/common";
import { useMe } from "@/components/app-shell";
import { shortDate } from "@/components/sales/status";

export const STAGES: ProjectStatus[] = ["inquiry", "proposal", "negotiation", "won", "development", "maintenance"];

function today() {
  return new Date().toISOString().slice(0, 10);
}

/** End of the month after `iso`: the default invoice date. */
function endOfNextMonth(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  const end = new Date(d.getFullYear(), d.getMonth() + 2, 0);
  return `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, "0")}-${String(end.getDate()).padStart(2, "0")}`;
}

/**
 * Where the project is, and one obvious button to move it on. Each step is
 * also a button for jumping straight to it; 保留, 失注 and 完了 sit apart so
 * they are never pressed by mistake.
 */
export function StageTrack({ project, onChanged }: { project: Project; onChanged: () => void }) {
  const t = useTranslations();
  const me = useMe();
  const [dialog, setDialog] = useState<null | "won" | "lost">(null);
  const status = project.status;
  if (!status) return null;

  const canSell = project.can_sell;
  const canDeliver = project.my_level === "manage";
  const allowed = (to: ProjectStatus) =>
    canSell || (canDeliver && MANAGED_STATUSES.includes(status) && MANAGED_STATUSES.includes(to));
  const idx = STAGES.indexOf(status);
  const next = idx >= 0 && idx < STAGES.length - 1 ? STAGES[idx + 1] : null;
  const archived = ARCHIVED_STATUSES.includes(status);
  const delivering = DELIVERY_STATUSES.includes(status);
  const completed = status === "completed";

  async function move(to: ProjectStatus) {
    if (to === "won" && !DELIVERY_STATUSES.includes(status!)) {
      setDialog("won");
      return;
    }
    try {
      await api(`/projects/${project.id}`, { method: "PATCH", json: { status: to } });
      toast.success(t("stage.moved", { stage: t(`labels.projectStatus.${to}`) }));
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("stage.title")}</CardTitle>
        {!archived && !me.is_partner && (canSell || (delivering && allowed("completed"))) && (
          <CardAction className="flex gap-2">
            {delivering && allowed("completed") && (
              <Button
                variant="outline"
                size="sm"
                className="text-emerald-700 dark:text-emerald-400"
                onClick={() => move("completed")}
              >
                <CheckCheckIcon /> {t("stage.complete")}
              </Button>
            )}
            {canSell && (
              <>
                <Button variant="outline" size="sm" onClick={() => move("on_hold")}>
                  <PauseIcon /> {t("stage.hold")}
                </Button>
                <Button variant="outline" size="sm" className="text-red-700 dark:text-red-400" onClick={() => setDialog("lost")}>
                  <XIcon /> {t("stage.lose")}
                </Button>
              </>
            )}
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <ol className="flex overflow-x-auto pb-1">
          {STAGES.map((s, i) => {
            const done = idx >= 0 && i < idx;
            const current = i === idx;
            const clickable = !current && allowed(s);
            const date = s === "won" && project.ordered_on ? shortDate(project.ordered_on) : null;
            const inner = (
              <>
                {i < STAGES.length - 1 && (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-3 right-[calc(-50%+14px)] left-[calc(50%+14px)] h-0.5",
                      done ? "bg-foreground" : "bg-border",
                    )}
                  />
                )}
                <span
                  aria-hidden
                  className={cn(
                    "relative flex size-6 items-center justify-center rounded-full",
                    done && "bg-foreground text-background",
                    current && "bg-background ring-[7px] ring-blue-600 ring-inset",
                    !done && !current && "bg-background ring-2 ring-border ring-inset",
                  )}
                >
                  {done && <CheckIcon className="size-3.5" />}
                </span>
                <span
                  className={cn(
                    "text-sm",
                    current ? "font-semibold text-blue-700 dark:text-blue-400" : done ? "text-foreground/80" : "text-muted-foreground",
                  )}
                >
                  {t(`labels.projectStatus.${s}`)}
                </span>
                <span className="h-4 text-xs text-muted-foreground tabular-nums">{current ? t("stage.now") : date}</span>
              </>
            );
            const cls = "relative flex w-full flex-col items-center gap-1.5 px-1 text-center";
            return (
              <li key={s} className="min-w-24 flex-1" aria-current={current ? "step" : undefined}>
                {clickable ? (
                  <button
                    type="button"
                    className={cn(cls, "rounded-md py-1 hover:bg-muted/60")}
                    title={t("stage.jump", { stage: t(`labels.projectStatus.${s}`) })}
                    onClick={() => move(s)}
                  >
                    {inner}
                  </button>
                ) : (
                  <div className={cn(cls, "py-1")}>{inner}</div>
                )}
              </li>
            );
          })}
        </ol>
        {archived ? (
          <div
            className={cn(
              "flex flex-wrap items-center gap-3 rounded-lg px-4 py-3",
              completed ? "bg-emerald-500/10" : "bg-amber-500/10",
            )}
          >
            <div className="min-w-60 flex-1">
              <p className="font-medium">{t(`stage.archived.${status as "on_hold" | "lost" | "completed"}`)}</p>
              {status === "lost" && project.lost_reason && (
                <p className="text-sm text-muted-foreground">{project.lost_reason}</p>
              )}
            </div>
            {completed
              ? allowed("development") && (
                  <Button variant="outline" onClick={() => move("development")}>
                    <RotateCcwIcon /> {t("stage.reopenWork")}
                  </Button>
                )
              : canSell && (
                  <Button variant="outline" onClick={() => move("negotiation")}>
                    <RotateCcwIcon /> {t("stage.reopen")}
                  </Button>
                )}
          </div>
        ) : (
          next &&
          allowed(next) && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-blue-600/8 px-4 py-3">
              <div className="min-w-60 flex-1">
                <p className="font-medium text-blue-900 dark:text-blue-200">
                  {t("stage.next", { stage: t(`labels.projectStatus.${next}`) })}
                </p>
                <p className="text-sm text-blue-800/80 dark:text-blue-300/80">{t(`stage.hint.${next as "won"}`)}</p>
              </div>
              <Button className="bg-blue-700 text-white hover:bg-blue-800" onClick={() => move(next)}>
                {t("stage.go", { stage: t(`labels.projectStatus.${next}`) })} <ArrowRightIcon />
              </Button>
            </div>
          )
        )}
      </CardContent>
      {dialog === "won" && <WinDialog project={project} onClose={() => setDialog(null)} onDone={onChanged} />}
      {dialog === "lost" && <LoseDialog project={project} onClose={() => setDialog(null)} onDone={onChanged} />}
    </Card>
  );
}

/** 受注: pick the estimate that was accepted; its amount becomes the order. */
function WinDialog({ project, onClose, onDone }: { project: Project; onClose: () => void; onDone: () => void }) {
  const t = useTranslations();
  const { data: estimates } = useApi<Estimate[]>(`/projects/${project.id}/estimates`);
  const open = (estimates ?? []).filter((e) => e.status === "draft" || e.status === "submitted");
  const [picked, setPicked] = useState<string | null>(null);
  const [decidedOn, setDecidedOn] = useState(today());
  const [method, setMethod] = useState<ProjectMethod>(project.method);
  const [bill, setBill] = useState(true);
  const [busy, setBusy] = useState(false);
  const chosen = open.find((e) => e.id === (picked ?? open[0]?.id)) ?? null;
  const canBill = !!chosen && chosen.billing === "one_time" && !!chosen.amount;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (chosen) {
        await api(`/estimates/${chosen.id}`, { method: "PATCH", json: { status: "won", decided_on: decidedOn } });
        if (bill && canBill) {
          await api(`/estimates/${chosen.id}/invoices`, {
            method: "PUT",
            json: { items: [{ label: chosen.title, planned_on: endOfNextMonth(decidedOn), amount: chosen.amount }] },
          });
        }
      } else {
        await api(`/projects/${project.id}`, { method: "PATCH", json: { status: "won" } });
      }
      if (method !== project.method && project.my_level === "manage") {
        await api(`/projects/${project.id}`, { method: "PATCH", json: { method } });
      }
      toast.success(t("stage.moved", { stage: t("labels.projectStatus.won") }));
      onDone();
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("stage.win.title")}</DialogTitle>
          <DialogDescription>
            {project.name} ・ {t(`labels.projectStatus.${project.status ?? "inquiry"}`)} → {t("labels.projectStatus.won")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit}>
          <FieldGroup>
            {estimates && open.length > 0 && (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium">{t("stage.win.estimate")}</legend>
                {open.map((e) => (
                  <label
                    key={e.id}
                    className={cn(
                      "grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-3 rounded-lg p-3 ring-1 ring-border",
                      chosen?.id === e.id && "bg-blue-600/5 ring-2 ring-blue-600",
                    )}
                  >
                    <input type="radio" name="estimate" checked={chosen?.id === e.id} onChange={() => setPicked(e.id)} />
                    <span className="flex flex-col">
                      <span className="font-medium">{e.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {[e.issued_on && shortDate(e.issued_on), e.effort_days != null && t("stage.win.days", { days: e.effort_days })]
                          .filter(Boolean)
                          .join(" ・ ")}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums">{yen(e.amount)}</span>
                  </label>
                ))}
              </fieldset>
            )}
            {estimates && open.length === 0 && <p className="text-sm text-muted-foreground">{t("stage.win.noEstimate")}</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              {chosen && (
                <LabeledField label={t("stage.win.date")} htmlFor="win-date">
                  <Input id="win-date" type="date" value={decidedOn} onChange={(e) => setDecidedOn(e.target.value)} />
                </LabeledField>
              )}
              {project.my_level === "manage" && (
                <LabeledField label={t("projects.method")}>
                  <OptionSelect
                    value={method}
                    onValueChange={(v) => setMethod(v as ProjectMethod)}
                    options={(["waterfall", "scrum"] as const).map((m) => ({ value: m, label: t(`labels.method.${m}`) }))}
                  />
                </LabeledField>
              )}
            </div>
            {canBill && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={bill} onCheckedChange={(v) => setBill(!!v)} />
                {t("stage.win.bill", { date: shortDate(endOfNextMonth(decidedOn)) })}
              </label>
            )}
            <div className="rounded-lg bg-muted/60 px-4 py-3 text-sm">
              <p className="font-medium">{t("stage.win.effects")}</p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {chosen && <li>{t("stage.win.effectAmount", { amount: yen(chosen.amount) })}</li>}
                {canBill && bill && <li>{t("stage.win.effectBill")}</li>}
                <li>{t("stage.win.effectTabs")}</li>
              </ul>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={busy} className="bg-blue-700 text-white hover:bg-blue-800">
                {t("stage.win.submit")}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LoseDialog({ project, onClose, onDone }: { project: Project; onClose: () => void; onDone: () => void }) {
  const t = useTranslations();
  const [reason, setReason] = useState("");
  const [competitor, setCompetitor] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api(`/projects/${project.id}`, {
        method: "PATCH",
        json: { status: "lost", lost_reason: reason || null, competitor: competitor || null },
      });
      toast.success(t("stage.moved", { stage: t("labels.projectStatus.lost") }));
      onDone();
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("stage.lose")}</DialogTitle>
          <DialogDescription>{t("stage.loseHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit}>
          <FieldGroup>
            <LabeledField label={t("projects.lostReason")} htmlFor="lose-reason">
              <Textarea id="lose-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </LabeledField>
            <LabeledField label={t("overview.competitor")} htmlFor="lose-competitor">
              <Input id="lose-competitor" value={competitor} onChange={(e) => setCompetitor(e.target.value)} />
            </LabeledField>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" variant="destructive">
                {t("stage.lose")}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
