import { assessmentStart } from "@/features/assessment/assessment-search";
import { createFileRoute, Link } from "@tanstack/react-router";
import { FunnelShell } from "@/components/layout/FunnelShell";

export const Route = createFileRoute("/not-eligible")({
  validateSearch: assessmentStart,
  staticData: { layout: "funnel" },
  head: () => ({
    meta: [
      { title: "Not Eligible - LegacyRX" },
      {
        name: "description",
        content: "Based on your responses, this program may not be the right fit at this time.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: NotEligiblePage,
});

function NotEligiblePage() {
  const context = Route.useSearch();
  return (
    <FunnelShell pct={0} wide={false}>
      <div style={{ textAlign: "center", padding: "8px 4px" }}>
        <h2 className="qcard-title" style={{ marginBottom: 12 }}>
          We're Sorry
        </h2>
        <p className="qsub" style={{ marginBottom: 24 }}>
          Based on your responses, this program may not be right for you at this time. Please
          consult with your doctor for personalized guidance.
        </p>
        <Link className="btn btn-primary" to="/qualify" search={assessmentStart(context)} replace>
          ← Go Back
        </Link>
      </div>
    </FunnelShell>
  );
}
