"use client";

import { useEffect, useRef, useState } from "react";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";

import type { TimesheetRow } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { TaskKindBadge } from "@/components/task/task-common";

/** A row of the week being edited. Hours are kept as the text typed in the cell. */
export type Draft = Omit<TimesheetRow, "hours"> & {
  key: string;
  hours: string[];
  saved: number; // this row's hours of the week as last saved (part of actual_hours)
};

export const rowKey = (r: Pick<TimesheetRow, "project_id" | "task_id" | "label">) =>
  `${r.project_id ?? ""}|${r.task_id ?? ""}|${r.label ?? ""}`;

export function toDraft(r: TimesheetRow): Draft {
  return {
    ...r,
    key: rowKey(r),
    hours: r.hours.map((h) => (h ? String(h) : "")),
    saved: r.hours.reduce<number>((s, h) => s + (h ?? 0), 0),
  };
}

export const num = (v: string) => Number(v) || 0;
export const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

type Cell = { r: number; d: number };
type Range = { r1: number; r2: number; d1: number; d2: number };

const span = (a: Cell, b: Cell): Range => ({
  r1: Math.min(a.r, b.r),
  r2: Math.max(a.r, b.r),
  d1: Math.min(a.d, b.d),
  d2: Math.max(a.d, b.d),
});
const inRange = (g: Range | null, r: number, d: number) => !!g && r >= g.r1 && r <= g.r2 && d >= g.d1 && d <= g.d2;

/** Hours as stored in a cell, or null when the text is not a number. */
function toHours(v: string): string | null {
  const x = v.trim().replace(/h$/i, "").trim();
  if (x === "") return "";
  return Number.isNaN(Number(x)) ? null : String(Number(x));
}

/** Splits text copied from Excel or a sheet (tab separated) or a CSV file into cells. */
export function parseGrid(text: string): string[][] {
  const lines = text.replace(/\r/g, "").replace(/\n+$/, "").split("\n");
  const sep = lines.some((l) => l.includes("\t")) ? "\t" : ",";
  return lines.map((l) => l.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, "$1")));
}

/** The names a row answers to when a pasted line starts with a task or work name. */
function rowNames(r: Draft): string[] {
  const names = [r.task_title, r.label, r.task_title && r.task_number != null ? `#${r.task_number} ${r.task_title}` : null];
  if (!r.task_title && !r.label) names.push(r.project_name);
  return names.filter((n): n is string => !!n).map((n) => n.trim().toLowerCase());
}

export type PasteResult = { rows: Draft[]; range: Range | null; skipped: number; unmatched: string[] };

/**
 * Writes a block of cells starting at `at`. A block of numbers fills the cells as they are laid out.
 * When lines start with text (a task or work name, optionally after a project name), each line goes
 * to the row with that name instead, so a sheet kept in Excel can be pasted whole.
 */
export function applyBlock(rows: Draft[], block: string[][], at: Cell): PasteResult {
  const next = rows.map((row) => ({ ...row, hours: [...row.hours] }));
  const named = block.some((line) => line.some((c) => toHours(c) === null));
  let skipped = 0;
  const unmatched: string[] = [];
  const touched: number[] = [];
  let width = 0;

  const fill = (row: Draft, cells: string[]) => {
    cells.forEach((c, j) => {
      if (at.d + j > 6) return;
      row.hours[at.d + j] = toHours(c) ?? "";
    });
    width = Math.max(width, Math.min(cells.length, 7 - at.d));
  };

  if (!named) {
    block.forEach((line, i) => {
      const row = next[at.r + i];
      if (!row) {
        skipped++;
        return;
      }
      fill(row, line);
      touched.push(at.r + i);
    });
  } else {
    for (const line of block) {
      let last = -1;
      line.forEach((c, j) => {
        if (toHours(c) === null) last = j;
      });
      const cells = line.slice(last + 1);
      if (last < 0 || !cells.some((c) => c !== "")) continue; // a header or a blank line
      const name = line[last].trim().toLowerCase();
      const idx = next.findIndex((row) => rowNames(row).includes(name));
      if (idx < 0) {
        unmatched.push(line[last]);
        continue;
      }
      fill(next[idx], cells);
      touched.push(idx);
    }
  }
  const range = touched.length
    ? { r1: Math.min(...touched), r2: Math.max(...touched), d1: at.d, d2: at.d + Math.max(width, 1) - 1 }
    : null;
  return { rows: next, range, skipped, unmatched };
}

/** The grid as tab separated text, with a header line, for pasting into Excel. */
export function gridToTsv(rows: Draft[], days: string[], labels: { project: string; task: string; total: string }) {
  const head = [labels.project, labels.task, ...days.map((d) => d.replaceAll("-", "/")), labels.total];
  const body = rows.map((r) => [
    r.project_name ?? "",
    r.task_title ?? r.label ?? "",
    ...r.hours,
    fmt(r.hours.reduce((s, h) => s + num(h), 0)),
  ]);
  return [head, ...body].map((l) => l.join("\t")).join("\n");
}

const BLUE = "#2563eb";

/** Spreadsheet-like week grid: select a range with the mouse or Shift+arrows, copy, paste and drag to fill. */
export function SheetGrid({
  rows,
  days,
  today,
  editable,
  onChange,
}: {
  rows: Draft[];
  days: string[];
  today: string;
  editable: boolean;
  onChange: (rows: Draft[]) => void;
}) {
  const t = useTranslations("timesheet");
  const tc = useTranslations("common");
  const locale = useLocale();
  const [anchor, setAnchor] = useState<Cell>({ r: 0, d: 0 });
  const [focus, setFocus] = useState<Cell>({ r: 0, d: 0 });
  const [fillTo, setFillTo] = useState<Cell | null>(null);
  const dragging = useRef<"select" | "fill" | null>(null);
  const inputs = useRef(new Map<string, HTMLInputElement>());

  const maxR = Math.max(rows.length - 1, 0);
  const sel = rows.length ? span(anchor, focus) : null;
  const fill = sel && fillTo ? fillRange(sel, fillTo) : null;

  // Keep the selection inside the grid when rows are removed.
  if (rows.length && (anchor.r > maxR || focus.r > maxR)) {
    setAnchor({ r: Math.min(anchor.r, maxR), d: anchor.d });
    setFocus({ r: Math.min(focus.r, maxR), d: focus.d });
  }

  const latest = useRef({ rows, sel, fill, onChange });
  useEffect(() => {
    latest.current = { rows, sel, fill, onChange };
  });

  useEffect(() => {
    const up = () => {
      const { rows, sel, fill, onChange } = latest.current;
      if (dragging.current === "fill" && sel && fill) {
        onChange(applyFill(rows, sel, fill));
        setAnchor({ r: Math.min(sel.r1, fill.r1), d: Math.min(sel.d1, fill.d1) });
        setFocus({ r: Math.max(sel.r2, fill.r2), d: Math.max(sel.d2, fill.d2) });
      }
      dragging.current = null;
      setFillTo(null);
    };
    document.addEventListener("mouseup", up);
    return () => document.removeEventListener("mouseup", up);
  }, []);

  const focusCell = (c: Cell) => inputs.current.get(`${c.r}-${c.d}`)?.focus();
  const select = (a: Cell, f: Cell = a) => {
    setAnchor(a);
    setFocus(f);
  };
  const setCell = (r: number, d: number, v: string) =>
    onChange(rows.map((row, i) => (i === r ? { ...row, hours: row.hours.map((h, j) => (j === d ? v : h)) } : row)));

  function clear(g: Range) {
    onChange(
      rows.map((row, i) => (i < g.r1 || i > g.r2 ? row : { ...row, hours: row.hours.map((h, j) => (j >= g.d1 && j <= g.d2 ? "" : h)) })),
    );
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>, r: number, d: number) {
    const input = e.currentTarget;
    const multi = sel && (sel.r1 !== sel.r2 || sel.d1 !== sel.d2);
    const move = (dr: number, dd: number) => {
      e.preventDefault();
      if (e.shiftKey && e.key.startsWith("Arrow")) {
        setFocus({ r: clamp(focus.r + dr, 0, maxR), d: clamp(focus.d + dd, 0, 6) });
        return;
      }
      const c = { r: clamp(r + dr, 0, maxR), d: clamp(d + dd, 0, 6) };
      select(c);
      focusCell(c);
    };
    const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
    const atEnd = input.selectionStart === input.value.length;
    switch (e.key) {
      case "ArrowUp":
        return move(-1, 0);
      case "ArrowDown":
        return move(1, 0);
      case "ArrowLeft":
        if (e.shiftKey || atStart || multi) move(0, -1);
        return;
      case "ArrowRight":
        if (e.shiftKey || atEnd || multi) move(0, 1);
        return;
      case "Enter":
        return move(e.shiftKey ? -1 : 1, 0);
      case "Escape":
        select({ r, d });
        return;
      case "Delete":
      case "Backspace":
        if (multi && sel) {
          e.preventDefault();
          clear(sel);
        }
        return;
    }
  }

  function onCopy(e: React.ClipboardEvent<HTMLInputElement>) {
    if (!sel || (sel.r1 === sel.r2 && sel.d1 === sel.d2)) return;
    e.preventDefault();
    const text = rows
      .slice(sel.r1, sel.r2 + 1)
      .map((row) => row.hours.slice(sel.d1, sel.d2 + 1).join("\t"))
      .join("\n");
    e.clipboardData.setData("text/plain", text);
  }

  function onPaste(e: React.ClipboardEvent<HTMLInputElement>) {
    if (!sel) return;
    const text = e.clipboardData.getData("text/plain");
    const single = !/[\t\n]/.test(text.trim());
    const multi = sel.r1 !== sel.r2 || sel.d1 !== sel.d2;
    if (single && !multi) return; // an ordinary paste into one cell
    e.preventDefault();
    const before = rows;
    let result: PasteResult;
    if (single) {
      // One value into a selected range fills every cell, as in Excel.
      const v = toHours(text) ?? "";
      const next = rows.map((row, i) =>
        i < sel.r1 || i > sel.r2 ? row : { ...row, hours: row.hours.map((h, j) => (j >= sel.d1 && j <= sel.d2 ? v : h)) },
      );
      result = { rows: next, range: sel, skipped: 0, unmatched: [] };
    } else {
      result = applyBlock(rows, parseGrid(text), { r: sel.r1, d: sel.d1 });
    }
    onChange(result.rows);
    if (result.range) {
      select({ r: result.range.r1, d: result.range.d1 }, { r: result.range.r2, d: Math.min(result.range.d2, 6) });
      toast.success(t("pasted", { rows: result.range.r2 - result.range.r1 + 1, cols: result.range.d2 - result.range.d1 + 1 }), {
        action: { label: t("undo"), onClick: () => onChange(before) },
      });
    }
    if (result.skipped) toast.warning(t("pasteTooMany"));
    if (result.unmatched.length) toast.warning(t("unmatched", { names: result.unmatched.join("、") }));
  }

  const weekday = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(locale, { weekday: "short" });
  const dayLabel = (iso: string) => iso.slice(5).replace("-", "/").replace(/^0/, "");
  const th = "h-9 border px-2 text-xs font-medium whitespace-nowrap text-muted-foreground bg-muted/60";
  const td = "h-9 border px-2 whitespace-nowrap";
  const active = rows.length ? { r: anchor.r, d: anchor.d } : null;

  return (
    <div className="overflow-hidden rounded-lg border">
      {editable && active && rows[active.r] && (
        <div className="flex items-stretch border-b text-sm">
          <span className="flex items-center border-r bg-muted/60 px-3 font-mono text-xs whitespace-nowrap text-muted-foreground">
            {t("cellPosition", { row: active.r + 1, day: `${dayLabel(days[active.d])}（${weekday(days[active.d])}）` })}
          </span>
          <label htmlFor="ts-value" className="flex items-center border-r px-3 text-xs text-muted-foreground">
            {t("value")}
          </label>
          <input
            id="ts-value"
            inputMode="decimal"
            className="h-9 min-w-0 flex-1 bg-transparent px-3 tabular-nums outline-none"
            value={rows[active.r].hours[active.d]}
            onChange={(e) => setCell(active.r, active.d, e.target.value.replace(/[^\d.]/g, ""))}
          />
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] border-collapse border-hidden text-sm" aria-label={t("title")}>
          <thead>
            <tr>
              <th scope="col" className={cn(th, "w-10 text-center")}>
                <span className="sr-only">{t("rowNo")}</span>
              </th>
              <th scope="col" className={cn(th, "min-w-32 text-left")}>{t("project")}</th>
              <th scope="col" className={cn(th, "min-w-52 text-left")}>{t("task")}</th>
              <th scope="col" className={cn(th, "text-left")}>{t("kind")}</th>
              {days.map((d, i) => (
                <th
                  key={d}
                  scope="col"
                  className={cn(th, "w-16 text-right tabular-nums", i >= 5 && "text-muted-foreground/70", d === today && "text-primary")}
                >
                  {dayLabel(d)} {weekday(d)}
                </th>
              ))}
              <th scope="col" className={cn(th, "w-16 text-right")}>{t("total")}</th>
              <th scope="col" className={cn(th, "w-20 text-right")}>{t("remaining")}</th>
              {editable && (
                <th scope="col" className={cn(th, "w-10")}>
                  <span className="sr-only">{tc("delete")}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={14} className="border py-8 text-center text-sm text-muted-foreground">
                  {editable ? t("emptyEditable") : t("empty")}
                </td>
              </tr>
            )}
            {rows.map((r, ri) => {
              const total = r.hours.reduce((s, h) => s + num(h), 0);
              const actual = (r.actual_hours ?? 0) - r.saved + total;
              const remaining = r.estimate_hours != null ? r.estimate_hours - actual : null;
              return (
                <tr key={r.key}>
                  <th scope="row" className={cn(th, "text-center font-normal tabular-nums")}>
                    {ri + 1}
                  </th>
                  <td className={cn(td, "max-w-40 truncate text-muted-foreground")}>
                    {r.project_name ?? t("outsideProjects")}
                  </td>
                  <td className={cn(td, "max-w-64 truncate")}>
                    {r.task_title ? (
                      <>
                        <span className="text-muted-foreground tabular-nums">#{r.task_number} </span>
                        {r.task_title}
                      </>
                    ) : r.label ? (
                      r.label
                    ) : (
                      <span className="text-muted-foreground">{t("noTask")}</span>
                    )}
                  </td>
                  <td className={td}>{r.task_kind ? <TaskKindBadge kind={r.task_kind} /> : <span className="text-muted-foreground">—</span>}</td>
                  {r.hours.map((h, di) => {
                    const inSel = inRange(sel, ri, di);
                    const isActive = active?.r === ri && active?.d === di;
                    const edges: string[] = [];
                    if (inSel && sel) {
                      if (ri === sel.r1) edges.push(`inset 0 2px 0 ${BLUE}`);
                      if (ri === sel.r2) edges.push(`inset 0 -2px 0 ${BLUE}`);
                      if (di === sel.d1) edges.push(`inset 2px 0 0 ${BLUE}`);
                      if (di === sel.d2) edges.push(`inset -2px 0 0 ${BLUE}`);
                    }
                    const corner = editable && sel && ri === sel.r2 && di === sel.d2;
                    return (
                      <td
                        key={di}
                        className={cn(
                          "relative h-9 border p-0",
                          di >= 5 && "bg-muted/40",
                          inSel && !isActive && "bg-blue-50 dark:bg-blue-500/15",
                          isActive && "bg-background",
                        )}
                        style={{
                          boxShadow: edges.join(", ") || undefined,
                          outline: inRange(fill, ri, di) && !inSel ? `1px dashed ${BLUE}` : undefined,
                          outlineOffset: -2,
                        }}
                        onMouseDown={(e) => {
                          if (!editable || e.button !== 0) return;
                          if (e.shiftKey) {
                            e.preventDefault();
                            setFocus({ r: ri, d: di });
                            return;
                          }
                          select({ r: ri, d: di });
                          dragging.current = "select";
                        }}
                        onMouseEnter={() => {
                          if (dragging.current === "select") setFocus({ r: ri, d: di });
                          else if (dragging.current === "fill") setFillTo({ r: ri, d: di });
                        }}
                      >
                        {editable ? (
                          <input
                            ref={(el) => {
                              if (el) inputs.current.set(`${ri}-${di}`, el);
                              else inputs.current.delete(`${ri}-${di}`);
                            }}
                            inputMode="decimal"
                            aria-label={`${r.task_title ?? r.label ?? r.project_name} ${days[di]}`}
                            className="h-9 w-full bg-transparent px-2 text-right tabular-nums outline-none"
                            value={h}
                            onFocus={() => {
                              if (!dragging.current && !inRange(sel, ri, di)) select({ r: ri, d: di });
                            }}
                            onChange={(e) => setCell(ri, di, e.target.value.replace(/[^\d.]/g, ""))}
                            onKeyDown={(e) => onKeyDown(e, ri, di)}
                            onCopy={onCopy}
                            onPaste={onPaste}
                          />
                        ) : (
                          <div className="px-2 text-right tabular-nums">{h || ""}</div>
                        )}
                        {corner && (
                          <span
                            aria-hidden
                            className="absolute -right-1 -bottom-1 z-10 size-2 cursor-crosshair border border-background bg-blue-600"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              dragging.current = "fill";
                            }}
                          />
                        )}
                      </td>
                    );
                  })}
                  <td className={cn(td, "bg-muted/30 text-right font-medium tabular-nums")}>{total ? fmt(total) : ""}</td>
                  <td
                    className={cn(td, "bg-muted/30 text-right text-xs tabular-nums", remaining != null && remaining < 0 && "text-destructive")}
                    title={r.estimate_hours != null ? t("estimateOf", { hours: r.estimate_hours }) : undefined}
                  >
                    {remaining != null ? t("hours", { hours: fmt(remaining) }) : "—"}
                  </td>
                  {editable && (
                    <td className="border p-0 text-center">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={tc("delete")}
                        onClick={() => onChange(rows.filter((_, i) => i !== ri))}
                      >
                        <Trash2Icon />
                      </Button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={4} className={cn(th, "text-left text-foreground")}>
                {t("dayTotal")}
              </th>
              {days.map((_, i) => {
                const v = rows.reduce((s, r) => s + num(r.hours[i]), 0);
                return (
                  <td key={i} className={cn(td, "bg-muted/60 text-right font-medium tabular-nums", v > 24 && "text-destructive")}>
                    {v ? fmt(v) : ""}
                  </td>
                );
              })}
              <td className={cn(td, "bg-muted/60 text-right font-semibold tabular-nums")}>
                {fmt(rows.reduce((s, r) => s + r.hours.reduce((a, h) => a + num(h), 0), 0))}
              </td>
              <td colSpan={editable ? 2 : 1} className={cn(td, "bg-muted/60")} />
            </tr>
          </tfoot>
        </table>
      </div>
      {editable && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t px-4 py-2.5 text-xs text-muted-foreground">
          {(
            [
              ["Ctrl+V", "hintPaste"],
              ["Ctrl+C", "hintCopy"],
              ["Shift+←↑↓→", "hintSelect"],
              ["Enter", "hintMove"],
              ["■", "hintFill"],
              ["Delete", "hintDelete"],
            ] as const
          ).map(([k, h]) => (
            <span key={h} className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-b-2 bg-background px-1.5 font-mono text-[11px] text-foreground">{k}</kbd>
              {t(h)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The cells a drag of the fill handle from `sel` to `to` adds, along one direction only. */
function fillRange(sel: Range, to: Cell): Range | null {
  if (to.r > sel.r2) return { r1: sel.r2 + 1, r2: to.r, d1: sel.d1, d2: sel.d2 };
  if (to.r < sel.r1) return { r1: to.r, r2: sel.r1 - 1, d1: sel.d1, d2: sel.d2 };
  if (to.d > sel.d2) return { r1: sel.r1, r2: sel.r2, d1: sel.d2 + 1, d2: to.d };
  if (to.d < sel.d1) return { r1: sel.r1, r2: sel.r2, d1: to.d, d2: sel.d1 - 1 };
  return null;
}

/** Repeats the selected values over the fill range, like dragging Excel's fill handle. */
function applyFill(rows: Draft[], sel: Range, fill: Range): Draft[] {
  const h = sel.r2 - sel.r1 + 1;
  const w = sel.d2 - sel.d1 + 1;
  const src = (r: number, d: number) => {
    const rr = sel.r1 + (((r - sel.r1) % h) + h) % h;
    const dd = sel.d1 + (((d - sel.d1) % w) + w) % w;
    return rows[rr].hours[dd];
  };
  return rows.map((row, r) =>
    r < fill.r1 || r > fill.r2 ? row : { ...row, hours: row.hours.map((v, d) => (d >= fill.d1 && d <= fill.d2 ? src(r, d) : v)) },
  );
}
