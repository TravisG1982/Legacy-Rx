import { Link } from "@tanstack/react-router";

export function AssessmentCtaBand() {
  return (
    <section className="lx" style={{ paddingTop: 0 }}>
      <div className="container-lx">
        <div className="ctaband">
          <h2>Start your assessment today</h2>
          <p style={{ maxWidth: 520, margin: "0 auto 22px" }}>
            A U.S.-licensed clinician reviews your information usually within 1 day.
          </p>
          <Link className="btn btn-cream btn-lg" to="/qualify">
            Get started →
          </Link>
        </div>
      </div>
    </section>
  );
}
