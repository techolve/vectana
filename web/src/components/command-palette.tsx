"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { FolderIcon, SearchIcon, ShieldIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { useRouter } from "@/i18n/navigation";
import type { Me, Project } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { navSections } from "@/components/app-sidebar";

const OpenContext = createContext<() => void>(() => {});

/** Open the ⌘K palette from anywhere inside the app shell. */
export function useOpenCommandPalette() {
  return useContext(OpenContext);
}

type Item = {
  key: string;
  label: string;
  hint?: string;
  group: string;
  icon: React.ComponentType<{ className?: string }>;
  go: () => void;
};

export function CommandPaletteProvider({ me, children }: { me: Me; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <OpenContext.Provider value={() => setOpen(true)}>
      {children}
      {open && <Palette me={me} onClose={() => setOpen(false)} />}
    </OpenContext.Provider>
  );
}

function Palette({ me, onClose }: { me: Me; onClose: () => void }) {
  const t = useTranslations();
  const tNav = useTranslations("nav");
  const router = useRouter();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const { data: projects } = useApi<Project[]>("/projects");

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const match = (...s: (string | null | undefined)[]) => !needle || s.some((x) => x?.toLowerCase().includes(needle));
    const go = (fn: () => void) => () => {
      onClose();
      fn();
    };
    const out: Item[] = [];
    for (const p of projects ?? []) {
      if (p.archived || !match(p.name, p.customer?.name)) continue;
      out.push({
        key: `p-${p.id}`,
        label: p.name,
        hint: [p.status ? t(`labels.projectStatus.${p.status}`) : null, p.customer?.name].filter(Boolean).join(" ・ "),
        group: t("palette.projects"),
        icon: FolderIcon,
        go: go(() => router.push({ pathname: "/projects/detail/", query: { id: p.id } })),
      });
      if (out.length >= 6) break;
    }
    for (const section of navSections(me, tNav)) {
      for (const n of section.items) {
        if (!match(n.label, section.label)) continue;
        out.push({ key: `n-${n.href}`, label: n.label, hint: section.label, group: t("palette.pages"), icon: n.icon, go: go(() => router.push(n.href)) });
      }
    }
    if (needle) {
      out.push({
        key: "vuln-search",
        label: t("palette.searchVulns", { q: q.trim() }),
        group: t("palette.security"),
        icon: ShieldIcon,
        go: go(() => router.push({ pathname: "/vulnerabilities/", query: { q: q.trim() } })),
      });
    }
    return out;
  }, [q, projects, me, t, tNav, router, onClose]);

  const current = Math.min(active, Math.max(items.length - 1, 0));
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((current + 1) % Math.max(items.length, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((current - 1 + items.length) % Math.max(items.length, 1));
    } else if (e.key === "Enter" && items[current]) {
      e.preventDefault();
      items[current].go();
    }
  }

  let lastGroup = "";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-24 max-w-xl translate-y-0 gap-0 overflow-hidden p-0" onKeyDown={onKeyDown}>
        <DialogTitle className="sr-only">{t("palette.title")}</DialogTitle>
        <label className="flex items-center gap-2 border-b px-4 py-3 text-muted-foreground">
          <SearchIcon className="size-4" />
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="palette-list"
            aria-activedescendant={items[current] ? `palette-${items[current].key}` : undefined}
            aria-label={t("palette.title")}
            placeholder={t("palette.placeholder")}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            className="w-full bg-transparent text-base text-foreground outline-none"
          />
        </label>
        <div id="palette-list" role="listbox" className="max-h-96 overflow-y-auto p-1.5">
          {items.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("palette.empty")}</p>}
          {items.map((it, i) => {
            const header = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            const Icon = it.icon;
            return (
              <div key={it.key}>
                {header && <div className="px-3 pt-2 pb-1 text-xs text-muted-foreground">{header}</div>}
                <div
                  id={`palette-${it.key}`}
                  role="option"
                  aria-selected={i === current}
                  onMouseEnter={() => setActive(i)}
                  onClick={it.go}
                  className={cn("flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm", i === current && "bg-muted")}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-medium">{it.label}</span>
                  {it.hint && <span className="truncate text-xs text-muted-foreground">{it.hint}</span>}
                </div>
              </div>
            );
          })}
        </div>
        <div className="border-t px-4 py-2 text-xs text-muted-foreground">{t("palette.keys")}</div>
      </DialogContent>
    </Dialog>
  );
}
