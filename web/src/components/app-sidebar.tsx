"use client";

import {
  ClockIcon,
  ContactIcon,
  FolderIcon,
  LayoutDashboardIcon,
  PinIcon,
  ReceiptIcon,
  SearchIcon,
  ShieldAlertIcon,
  ShieldIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Link, usePathname } from "@/i18n/navigation";
import type { Me, Project } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { usePinnedProjects } from "@/lib/pins";
import { cn } from "@/lib/utils";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { NavUser } from "@/components/nav-user";
import { useOpenCommandPalette } from "@/components/command-palette";

type T = ReturnType<typeof useTranslations<"nav">>;
export type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Other paths that light this item up (e.g. the security tabs). */
  also?: string[];
};

/** The sidebar menu, grouped: daily work, security, then sales and billing (by role). */
export function navSections(me: Me, t: T): { label: string; items: NavItem[] }[] {
  const sales: NavItem[] = [
    ...(me.can_see_customers ? [{ href: "/customers/", label: t("customers"), icon: ContactIcon }] : []),
    ...(me.can_see_invoices ? [{ href: "/billing/", label: t("billing"), icon: ReceiptIcon }] : []),
  ];
  return [
    {
      label: t("work"),
      items: [
        { href: "/", label: t("dashboard"), icon: LayoutDashboardIcon },
        { href: "/projects/", label: t("projects"), icon: FolderIcon },
        { href: "/timesheet/", label: t("timesheet"), icon: ClockIcon },
      ],
    },
    {
      label: t("securityGroup"),
      items: [{ href: "/vulnerabilities/", label: t("security"), icon: ShieldAlertIcon, also: ["/eol/", "/org/"] }],
    },
    ...(sales.length ? [{ label: t("salesGroup"), items: sales }] : []),
  ];
}

// Based on the shadcn sidebar-07 block (collapses to icons).
export function AppSidebar({ me, ...props }: { me: Me } & React.ComponentProps<typeof Sidebar>) {
  const t = useTranslations();
  const tNav = useTranslations("nav");
  const pathname = usePathname();
  const openPalette = useOpenCommandPalette();
  const { pins } = usePinnedProjects();
  const { data: all } = useApi<Project[]>("/projects");
  const pinned = pins.map((id) => all?.find((p) => p.id === id)).filter((p): p is Project => !!p && !p.archived);
  const projectId = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("id");

  const norm = (p: string) => p.replace(/\/$/, "") || "/";
  const isActive = (item: NavItem) =>
    [item.href, ...(item.also ?? [])].some((h) => (h === "/" ? pathname === "/" : norm(pathname).startsWith(norm(h))));

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link href="/" />}>
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                <ShieldIcon className="size-4" />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">Vectana</span>
                <span className="truncate text-xs text-muted-foreground">{me.group_name}</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip={t("palette.title")}
              onClick={openPalette}
              className="border bg-background text-muted-foreground shadow-xs"
            >
              <SearchIcon />
              <span className="flex-1">{t("palette.title")}</span>
              <kbd className="rounded border px-1 font-mono text-[10px] group-data-[collapsible=icon]:hidden">⌘K</kbd>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {navSections(me, tNav).map((section) => (
          <SidebarGroup key={section.label}>
            <SidebarGroupLabel>{section.label}</SidebarGroupLabel>
            <SidebarMenu>
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton tooltip={item.label} isActive={isActive(item)} render={<Link href={item.href} />}>
                      <Icon />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        ))}
        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>{tNav("pinned")}</SidebarGroupLabel>
          <SidebarMenu>
            {pinned.map((p) => (
              <SidebarMenuItem key={p.id}>
                <SidebarMenuButton
                  isActive={pathname.startsWith("/projects/detail") && projectId === p.id}
                  render={<Link href={{ pathname: "/projects/detail/", query: { id: p.id } }} />}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      p.open_counts.CRITICAL || p.eol_counts.eol
                        ? "bg-red-600"
                        : p.open_counts.HIGH || p.eol_counts.approaching
                          ? "bg-orange-500"
                          : "bg-muted-foreground/40",
                    )}
                  />
                  <span>{p.name}</span>
                </SidebarMenuButton>
                {p.open_counts.CRITICAL > 0 && <SidebarMenuBadge>{p.open_counts.CRITICAL}</SidebarMenuBadge>}
              </SidebarMenuItem>
            ))}
            {pinned.length === 0 && (
              <li className="flex items-start gap-2 px-2 py-1 text-xs text-muted-foreground">
                <PinIcon className="mt-0.5 size-3 shrink-0" />
                {tNav("pinHint")}
              </li>
            )}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <NavUser me={me} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
