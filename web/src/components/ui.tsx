/** Small presentational primitives shared by every page. */
import { type ReactNode, useState } from "react";
import { Link } from "../app/router";
import type { CheckKind, Disposition, Severity } from "../data/types";

/* ------------------------------------------------------------------------------------------ */
/* Status: severity, decision. Status colors always come with an icon and a label.            */
/* ------------------------------------------------------------------------------------------ */

const SEVERITY_TEXT: Record<string, string> = { critical: "Critical", major: "Major", minor: "Minor", info: "Info" };

export function SeverityIcon({ severity, size = 12 }: { severity: Severity | string; size?: number }) {
  const s = size;
  const h = s / 2;
  switch (severity) {
    case "critical":
      // octagon, like a stop sign
      return (
        <svg width={s} height={s} viewBox="0 0 12 12" aria-hidden="true" className="sev-icon">
          <path d="M3.6 0.6h4.8l3 3v4.8l-3 3h-4.8l-3-3v-4.8z" fill="var(--critical)" />
          <rect x="5.25" y="2.8" width="1.5" height="4" rx="0.5" fill="#fff" />
          <rect x="5.25" y="7.8" width="1.5" height="1.5" rx="0.5" fill="#fff" />
        </svg>
      );
    case "major":
      return (
        <svg width={s} height={s} viewBox="0 0 12 12" aria-hidden="true" className="sev-icon">
          <path d="M6 0.8l5.4 10h-10.8z" fill="var(--serious)" />
        </svg>
      );
    case "minor":
      return (
        <svg width={s} height={s} viewBox="0 0 12 12" aria-hidden="true" className="sev-icon">
          <circle cx="6" cy="6" r="4.6" fill="var(--warning)" />
        </svg>
      );
    default:
      return (
        <svg width={s} height={s} viewBox="0 0 12 12" aria-hidden="true" className="sev-icon">
          <circle cx={h} cy={h} r={h - 1.6} fill="none" stroke="var(--ink-2)" strokeWidth="1.6" />
        </svg>
      );
  }
}

export function SeverityBadge({ severity }: { severity: Severity | string }) {
  return (
    <span className={`badge badge--sev badge--${severity}`}>
      <SeverityIcon severity={severity} />
      {SEVERITY_TEXT[severity] ?? severity}
    </span>
  );
}

const KIND_TEXT: Record<string, string> = { baseline: "Baseline", gate: "Gate", verifier: "Verifier", monitor: "Monitor" };

export function KindBadge({ kind }: { kind: CheckKind | string }) {
  return <span className="badge badge--plain">{KIND_TEXT[kind] ?? kind}</span>;
}

const DISPOSITION_TEXT: Record<string, string> = { drop: "Drop", trim: "Trim", mark: "Mark and hold", review: "Review", none: "No action" };

export function dispositionText(d: Disposition | string): string {
  return DISPOSITION_TEXT[d] ?? d;
}

export function DispositionBadge({ disposition }: { disposition: Disposition | string }) {
  return <span className="badge badge--outline">{dispositionText(disposition)}</span>;
}

export function DecisionIcon({ decision, size = 16 }: { decision: "ship" | "no-ship"; size?: number }) {
  return decision === "ship" ? (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className="decision-icon">
      <circle cx="8" cy="8" r="8" fill="var(--good)" />
      <path d="M4.4 8.3l2.4 2.4 4.8-5" stroke="#fff" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className="decision-icon">
      <circle cx="8" cy="8" r="8" fill="var(--critical)" />
      <path d="M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  );
}

export function decisionText(decision: "ship" | "no-ship"): string {
  return decision === "ship" ? "Ship" : "No ship";
}

export function DecisionBadge({ decision, large = false }: { decision: "ship" | "no-ship"; large?: boolean }) {
  return (
    <span className={`decision decision--${decision}${large ? " decision--large" : ""}`} data-decision={decision}>
      <DecisionIcon decision={decision} size={large ? 22 : 14} />
      {decisionText(decision)}
    </span>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Text and links                                                                             */
/* ------------------------------------------------------------------------------------------ */

export function Chip({ children, to, title }: { children: ReactNode; to?: string; title?: string }) {
  if (to) {
    return (
      <Link to={to} className="chip chip--link" title={title}>
        {children}
      </Link>
    );
  }
  return (
    <span className="chip" title={title}>
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function ExternalLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className="ext-icon">
        <path d="M3.5 1.5h5v5M8.5 1.5l-7 7" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinecap="round" />
      </svg>
      <span className="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <button
      type="button"
      className="btn btn--small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("done");
        } catch {
          setState("failed");
        }
        window.setTimeout(() => setState("idle"), 1600);
      }}
    >
      <span aria-live="polite">{state === "done" ? "Copied" : state === "failed" ? "Copy failed" : label}</span>
    </button>
  );
}

export const GITHUB_REPO = "https://github.com/RobOHt/egoverse-ship-gate";

export function sourceUrl(path: string): string {
  return `${GITHUB_REPO}/blob/main/${path.replace(/^\/+/, "")}`;
}

/* ------------------------------------------------------------------------------------------ */
/* Page structure                                                                             */
/* ------------------------------------------------------------------------------------------ */

export function Crumbs({ items }: { items: { label: ReactNode; to?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="crumbs">
      <ol>
        {items.map((it, i) => (
          <li key={i}>{it.to ? <Link to={it.to}>{it.label}</Link> : <span aria-current="page">{it.label}</span>}</li>
        ))}
      </ol>
    </nav>
  );
}

export function PageHeader({ eyebrow, title, lead, children }: { eyebrow?: ReactNode; title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-header">
      {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
      <h1 className="page-title" tabIndex={-1} data-page-title>
        {title}
      </h1>
      {lead ? <p className="lead">{lead}</p> : null}
      {children}
    </header>
  );
}

export function Section({ title, intro, aside, children, id, className }: { title: ReactNode; intro?: ReactNode; aside?: ReactNode; children: ReactNode; id?: string; className?: string }) {
  return (
    <section className={`section${className ? ` ${className}` : ""}`} aria-labelledby={id ? `${id}-title` : undefined}>
      <div className="section__head">
        <div>
          <h2 className="section__title" id={id ? `${id}-title` : undefined}>
            {title}
          </h2>
          {intro ? <p className="section__intro">{intro}</p> : null}
        </div>
        {aside ? <div className="section__aside">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function Facts({ items, className }: { items: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={`facts${className ? ` ${className}` : ""}`}>
      {items.map(([k, v], i) => (
        <div className="facts__item" key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A numeric stat with a label underneath, for decision cards and summaries. */
export function Stat({ label, value, detail }: { label: ReactNode; value: ReactNode; detail?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat__label">{label}</div>
      <div className="stat__value">{value}</div>
      {detail ? <div className="stat__detail">{detail}</div> : null}
    </div>
  );
}
