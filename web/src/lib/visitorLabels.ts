/**
 * The visitor's audit labels, kept in localStorage and shared across tabs.
 * Labels are stored with the audit set's fingerprint and ignored if the set changes.
 */
import { useCallback, useSyncExternalStore } from "react";
import type { VisitorLabels } from "./audit";

const KEY = "shipgate.audit.v1";

interface Stored {
  fingerprint: string;
  labels: VisitorLabels;
}

const listeners = new Set<() => void>();
let cacheRaw: string | null | undefined;
let cacheValue: Stored | null = null;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function parse(raw: string | null): Stored | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Stored;
    if (!v || typeof v.fingerprint !== "string" || typeof v.labels !== "object" || v.labels === null) return null;
    const labels: VisitorLabels = {};
    for (const [id, l] of Object.entries(v.labels)) {
      if (l && typeof l.label === "string") labels[id] = { label: l.label, at: typeof l.at === "string" ? l.at : "" };
    }
    return { fingerprint: v.fingerprint, labels };
  } catch {
    return null;
  }
}

function snapshot(): Stored | null {
  const raw = readRaw();
  if (raw !== cacheRaw) {
    cacheRaw = raw;
    cacheValue = parse(raw);
  }
  return cacheValue;
}

function emit() {
  for (const l of listeners) l();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

function write(value: Stored | null) {
  try {
    if (value === null) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    /* storage full or blocked: labels stay in memory for this page only */
    cacheRaw = value === null ? null : JSON.stringify(value);
    cacheValue = value;
  }
  emit();
}

const EMPTY: VisitorLabels = Object.freeze({}) as VisitorLabels;

export function useVisitorLabels(fingerprint: string) {
  const stored = useSyncExternalStore(subscribe, snapshot, () => null);
  const labels = stored && stored.fingerprint === fingerprint ? stored.labels : EMPTY;

  const setLabel = useCallback(
    (itemId: string, label: string) => {
      const current = snapshot();
      const base = current && current.fingerprint === fingerprint ? current.labels : {};
      write({ fingerprint, labels: { ...base, [itemId]: { label, at: new Date().toISOString() } } });
    },
    [fingerprint],
  );

  const reset = useCallback(() => write(null), []);

  return { labels, setLabel, reset };
}
