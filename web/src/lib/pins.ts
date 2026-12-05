"use client";

import { useCallback, useSyncExternalStore } from "react";

// Projects pinned to the sidebar. Kept in this browser only: pinning is a
// personal shortcut, not something the team needs to see.
const KEY = "vectana.pinnedProjects";
export const PIN_LIMIT = 5;
const listeners = new Set<() => void>();

function read(): string {
  if (typeof window === "undefined") return "[]";
  return window.localStorage.getItem(KEY) ?? "[]";
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => e.key === KEY && fn();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

function parse(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function usePinnedProjects() {
  const raw = useSyncExternalStore(subscribe, read, () => "[]");
  const pins = parse(raw);
  const toggle = useCallback((id: string) => {
    const now = parse(read());
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id].slice(-PIN_LIMIT);
    window.localStorage.setItem(KEY, JSON.stringify(next));
    listeners.forEach((fn) => fn());
  }, []);
  return { pins, isPinned: (id: string) => pins.includes(id), toggle };
}
