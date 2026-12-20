/**
 * A small hash router. Routes live after "#", so GitHub Pages always serves index.html and deep
 * links such as /egoverse-ship-gate/#/checks/slam_jump work on reload.
 */
import { type AnchorHTMLAttributes, type ReactNode, useCallback, useSyncExternalStore } from "react";

export interface Location {
  path: string;
  query: URLSearchParams;
}

function readHash(): string {
  return typeof window === "undefined" ? "" : window.location.hash;
}

export function parseHash(hash: string): Location {
  const raw = hash.replace(/^#/, "");
  const q = raw.indexOf("?");
  let path = q >= 0 ? raw.slice(0, q) : raw;
  const query = new URLSearchParams(q >= 0 ? raw.slice(q + 1) : "");
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  try {
    path = decodeURI(path);
  } catch {
    /* keep the raw path */
  }
  return { path, query };
}

function subscribe(cb: () => void): () => void {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

/** The current route, re-rendering on every hash change. */
export function useLocation(): Location {
  const hash = useSyncExternalStore(subscribe, readHash, () => "");
  return parseHash(hash);
}

/** Build an href for a route path plus optional query parameters. */
export function href(path: string, query?: Record<string, string | number | boolean | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === null || v === undefined || v === "" || v === false) continue;
    params.set(k, String(v));
  }
  const qs = params.toString();
  return `#${path}${qs ? `?${qs}` : ""}`;
}

/** Navigate to a route. replace=true does not add a history entry (used for filters). */
export function navigate(to: string, { replace = false }: { replace?: boolean } = {}): void {
  const target = to.startsWith("#") ? to : `#${to}`;
  if (target === window.location.hash) return;
  if (replace) {
    const url = `${window.location.pathname}${window.location.search}${target}`;
    window.history.replaceState(window.history.state, "", url);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    window.location.hash = target;
  }
}

/** Read and write query parameters of the current route without adding history entries. */
export function useQueryParams(): [URLSearchParams, (patch: Record<string, string | null | undefined>) => void] {
  const { path, query } = useLocation();
  const qs = query.toString();
  const update = useCallback(
    (patch: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(qs);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === "") next.delete(k);
        else next.set(k, v);
      }
      const s = next.toString();
      navigate(`${path}${s ? `?${s}` : ""}`, { replace: true });
    },
    [path, qs],
  );
  return [query, update];
}

/** Match "/checks/:id" style patterns; returns params or null. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/").filter(Boolean);
  const s = path.split("/").filter(Boolean);
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(":")) params[p[i].slice(1)] = s[i];
    else if (p[i] !== s[i]) return null;
  }
  return params;
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  to: string;
  query?: Record<string, string | number | boolean | null | undefined>;
  children: ReactNode;
};

/** An in-app link. A plain anchor, so open-in-new-tab and copy-link work as expected. */
export function Link({ to, query, children, ...rest }: LinkProps) {
  return (
    <a href={href(to, query)} {...rest}>
      {children}
    </a>
  );
}
