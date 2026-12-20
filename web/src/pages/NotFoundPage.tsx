import { Link } from "../app/router";
import { PageHeader } from "../components/ui";

export default function NotFoundPage() {
  return (
    <>
      <PageHeader
        eyebrow="404"
        title="Page not found"
        lead="That route does not exist in EgoVerse Ship Gate."
      >
        <div className="page-header__actions">
          <Link to="/" className="btn btn--primary">
            Back to ship report
          </Link>
          <Link to="/checks" className="btn">
            View checks
          </Link>
          <Link to="/episodes" className="btn">
            Browse episodes
          </Link>
        </div>
      </PageHeader>
    </>
  );
}
