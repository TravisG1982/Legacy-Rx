import { createFileRoute, Link } from "@tanstack/react-router";
import { PlanContents } from "@/features/catalog/MonthlyCatalog";
import { WeightLossSteps } from "@/features/catalog/WeightLossSteps";
import { weightLossMeta } from "@/features/catalog/weight-loss-content";
import boxImage from "@/assets/legacyrx-box.webp";

export const Route = createFileRoute("/how-it-works")({
  head: () => ({
    meta: weightLossMeta(
      "How It Works | LegacyRX",
      "Learn about plan selection, payment, consultation and delivery for brand-name weight loss medications.",
    ),
  }),
  component: HowItWorksPage,
});

function HowItWorksPage() {
  return (
    <>
      <WeightLossSteps page />
      <section className="lx bg-card">
        <div className="container-lx hero-grid">
          <img
            loading="lazy"
            decoding="async"
            src={boxImage}
            width={1200}
            height={744}
            alt="LegacyRX shipping box"
            className="h-auto w-full rounded-2xl"
          />
          <div>
            <h2>Monthly plan pricing</h2>
            <PlanContents />
            <Link className="btn btn-ghost mt-6" to="/medications">
              Compare plans
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
