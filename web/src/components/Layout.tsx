/** Site header with navigation, footer with the attribution, and the mock data notice. */
import { type ReactNode, Suspense, use, useEffect, useState } from "react";
import { Link, useLocation } from "../app/router";
import { loadMeta } from "../data/load";
import { date } from "../lib/format";
import { ErrorBoundary } from "./states";
import { ExternalLink, GITHUB_REPO } from "./ui";

export const NAV = [
  { to: "/", label: "Ship report" },
  { to: "/checks", label: "Checks" },
  { to: "/episodes", label: "Episodes" },
  { to: "/audit", label: "Audit" },
  { to: "/benchmark", label: "Benchmark" },
  { to: "/hours", label: "Hours" },
  { to: "/spec", label: "Spec" },
  { to: "/method", label: "Method" },
] as const;

function isCurrent(navTo: string, path: string): boolean {
  if (navTo === "/") return path === "/";
  return path === navTo || path.startsWith(`${navTo}/`);
}

type Theme = "light" | "dark";

function systemTheme(): Theme {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme as Theme | undefined) ?? systemTheme());
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      onClick={() => {
        setTheme(next);
        try {
          localStorage.setItem("shipgate.theme", next);
        } catch {
          /* ignore */
        }
      }}
    >
      {theme === "dark" ? (
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="3.2" fill="currentColor" />
          <g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
            <path d="M8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3 3l1.1 1.1M11.9 11.9L13 13M3 13l1.1-1.1M11.9 4.1L13 3" />
          </g>
        </svg>
      ) : (
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M13.5 9.6A5.6 5.6 0 0 1 6.4 2.5a5.6 5.6 0 1 0 7.1 7.1z" fill="currentColor" />
        </svg>
      )}
    </button>
  );
}

export function Header() {
  const { path } = useLocation();
  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <Link to="/" className="brand" aria-label="EgoVerse Ship Gate, ship report">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" className="brand__mark">
            <rect x="1" y="1" width="20" height="20" rx="5" fill="var(--ink)" />
            <path d="M6 15V7M16 15V7M6 9.5h10" stroke="var(--surface)" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="11" cy="13.5" r="1.6" fill="var(--accent)" />
          </svg>
          <span className="brand__name">EgoVerse Ship Gate</span>
        </Link>
        <nav className="nav" aria-label="Main">
          <ul>
            {NAV.map((n) => (
              <li key={n.to}>
                <Link to={n.to} aria-current={isCurrent(n.to, path) ? "page" : undefined}>
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <ThemeToggle />
      </div>
    </header>
  );
}

function MockNoticeInner() {
  const meta = use(loadMeta());
  if (meta.gitSha !== "mock") return null;
  return (
    <div className="mock-banner" role="note">
      <div className="container">
        Mock data. This build runs on files generated to the data contract with placeholder numbers shaped like the research results. Pipeline output replaces them.
      </div>
    </div>
  );
}

export function MockNotice() {
  return (
    <ErrorBoundary fallback={() => null}>
      <Suspense fallback={null}>
        <MockNoticeInner />
      </Suspense>
    </ErrorBoundary>
  );
}

function RunInfo() {
  const meta = use(loadMeta());
  return (
    <p>
      Data from the pipeline run of {date(meta.generatedAt, true)}
      {meta.gitSha && meta.gitSha !== "mock" ? (
        <>
          {" "}
          at commit <ExternalLink href={`${GITHUB_REPO}/commit/${meta.gitSha}`}>{meta.gitSha.slice(0, 7)}</ExternalLink>
        </>
      ) : null}
      .
    </p>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container site-footer__inner">
        <div>
          <p>
            <strong>Independent demo, not affiliated with Mecka AI or the EgoVerse consortium.</strong>
          </p>
          <p>
            Episode data and frames derived from EgoVerse are licensed{" "}
            <ExternalLink href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</ExternalLink>, with attribution to the EgoVerse consortium and
            Mecka AI. Code is MIT licensed.
          </p>
        </div>
        <div>
          <p>
            Built by <ExternalLink href="https://github.com/RobOHt">Robin Zhong</ExternalLink> with coding agents.{" "}
            <ExternalLink href={GITHUB_REPO}>Source on GitHub</ExternalLink>.
          </p>
          <ErrorBoundary fallback={() => null}>
            <Suspense fallback={<p>&nbsp;</p>}>
              <RunInfo />
            </Suspense>
          </ErrorBoundary>
        </div>
      </div>
    </footer>
  );
}

export function SkipLink() {
  return (
    <a
      className="skip-link"
      href="#main"
      onClick={(e) => {
        e.preventDefault();
        document.getElementById("main")?.focus();
      }}
    >
      Skip to content
    </a>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <SkipLink />
      <Header />
      <MockNotice />
      {children}
      <Footer />
    </>
  );
}
