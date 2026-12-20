import { type ComponentType, lazy, useEffect, useRef } from "react";
import { Shell } from "../components/Layout";
import { DataBoundary } from "../components/states";
import HomePage from "../pages/HomePage";
import { matchPath, useLocation } from "./router";

const ChecksPage = lazy(() => import("../pages/ChecksPage"));
const CheckDetailPage = lazy(() => import("../pages/CheckDetailPage"));
const EpisodesPage = lazy(() => import("../pages/EpisodesPage"));
const EpisodeDetailPage = lazy(() => import("../pages/EpisodeDetailPage"));
const AuditPage = lazy(() => import("../pages/AuditPage"));
const BenchmarkPage = lazy(() => import("../pages/BenchmarkPage"));
const HoursPage = lazy(() => import("../pages/HoursPage"));
const SpecPage = lazy(() => import("../pages/SpecPage"));
const MethodPage = lazy(() => import("../pages/MethodPage"));
const NotFoundPage = lazy(() => import("../pages/NotFoundPage"));

interface RouteDef {
  pattern: string;
  title: string;
  component: ComponentType<{ params: Record<string, string> }>;
}

const ROUTES: RouteDef[] = [
  { pattern: "/", title: "Ship report", component: HomePage },
  { pattern: "/checks", title: "Checks", component: ChecksPage },
  { pattern: "/checks/:id", title: "Check", component: CheckDetailPage },
  { pattern: "/episodes", title: "Episodes", component: EpisodesPage },
  { pattern: "/episodes/:id", title: "Episode", component: EpisodeDetailPage },
  { pattern: "/audit", title: "Audit", component: AuditPage },
  { pattern: "/benchmark", title: "Benchmark", component: BenchmarkPage },
  { pattern: "/hours", title: "Hours", component: HoursPage },
  { pattern: "/spec", title: "Spec", component: SpecPage },
  { pattern: "/method", title: "Method", component: MethodPage },
];

function resolve(path: string): { route: RouteDef | null; params: Record<string, string> } {
  for (const route of ROUTES) {
    const params = matchPath(route.pattern, path);
    if (params) return { route, params };
  }
  return { route: null, params: {} };
}

export function App() {
  const { path } = useLocation();
  const { route, params } = resolve(path);
  const Page = route?.component ?? NotFoundPage;
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);

  useEffect(() => {
    const detail = params.id ? ` ${params.id}` : "";
    document.title = route ? (route.pattern === "/" ? "EgoVerse Ship Gate" : `${route.title}${detail} · EgoVerse Ship Gate`) : "Not found · EgoVerse Ship Gate";
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    // a new page: start at the top and move focus to the content for screen readers
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Shell>
      <main id="main" ref={mainRef} tabIndex={-1} className="site-main">
        <div className="container">
          <DataBoundary resetKey={path}>
            <Page params={params} />
          </DataBoundary>
        </div>
      </main>
    </Shell>
  );
}
