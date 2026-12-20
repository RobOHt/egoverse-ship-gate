/** Loading and error states for data-driven pages. */
import { Component, type ErrorInfo, type ReactNode, Suspense } from "react";
import { DataError, retryFailed } from "../data/load";

export function Skeleton({ lines = 3, block = 0 }: { lines?: number; block?: number }) {
  return (
    <div className="skeleton" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton__line" style={{ width: `${92 - ((i * 17) % 40)}%` }} />
      ))}
      {block ? <div className="skeleton__block" style={{ height: block }} /> : null}
    </div>
  );
}

/** Full page placeholder that reserves roughly the space the page will take. */
export function PageSkeleton() {
  return (
    <div className="page-skeleton" role="status" aria-live="polite">
      <span className="visually-hidden">Loading data</span>
      <div className="skeleton__title" />
      <Skeleton lines={2} />
      <div className="skeleton__grid">
        <div className="skeleton__block" style={{ height: 180 }} />
        <div className="skeleton__block" style={{ height: 180 }} />
        <div className="skeleton__block" style={{ height: 180 }} />
      </div>
      <div className="skeleton__block" style={{ height: 320 }} />
    </div>
  );
}

export function SectionSkeleton({ height = 240 }: { height?: number }) {
  return (
    <div role="status" aria-live="polite">
      <span className="visually-hidden">Loading</span>
      <div className="skeleton__block" style={{ height }} />
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const isData = error instanceof DataError;
  const title =
    isData && error.kind === "http" && error.status === 404
      ? "This data is not available"
      : isData && error.kind === "contract"
        ? "The data does not match the contract"
        : "The data could not be loaded";
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="error-state" role="alert">
      <h2 className="error-state__title">{title}</h2>
      <p>{message}</p>
      {isData && error.kind === "contract" && error.issues.length > 1 ? (
        <details>
          <summary>All contract problems ({error.issues.length})</summary>
          <ul className="error-state__issues">
            {error.issues.slice(0, 40).map((i, k) => (
              <li key={k}>
                <code>{i.path || "(top level)"}</code> {i.message}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {onRetry ? (
        <button type="button" className="btn" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

interface BoundaryProps {
  children: ReactNode;
  /** resets the boundary when it changes, e.g. the route */
  resetKey?: string;
  fallback?: (error: unknown, retry: () => void) => ReactNode;
}

interface BoundaryState {
  error: unknown;
  key?: string;
}

export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return { error };
  }

  static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): Partial<BoundaryState> | null {
    if (props.resetKey !== state.key) return { error: null, key: props.resetKey };
    return null;
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    if (!(error instanceof DataError)) console.error(error, info.componentStack);
  }

  retry = () => {
    retryFailed();
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return this.props.fallback ? this.props.fallback(this.state.error, this.retry) : <ErrorState error={this.state.error} onRetry={this.retry} />;
    }
    return this.props.children;
  }
}

/** Suspense plus an error boundary: the standard wrapper around anything that reads data. */
export function DataBoundary({ children, fallback, resetKey }: { children: ReactNode; fallback?: ReactNode; resetKey?: string }) {
  return (
    <ErrorBoundary resetKey={resetKey}>
      <Suspense fallback={fallback ?? <PageSkeleton />}>{children}</Suspense>
    </ErrorBoundary>
  );
}
