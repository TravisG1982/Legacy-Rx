import { useSyncExternalStore } from "react";
import { preferenceRevision, subscribeToReset } from "@/features/assessment/plan-preference";
import { createFileRoute } from "@tanstack/react-router";
import { WeightLossPreference } from "@/features/assessment/WeightLossPreference";
import { QualifyPage } from "@/features/assessment/QualifyPage";
import { assessmentSearch } from "@/features/assessment/assessment-search";

export const Route = createFileRoute("/qualify")({
  staticData: { layout: "funnel" },
  validateSearch: assessmentSearch,
  head: () => ({
    meta: [
      { title: "Start Your Assessment - LegacyRX" },
      {
        name: "description",
        content: "Choose a weight loss program and check availability in your state.",
      },
      { property: "og:title", content: "Start Your Assessment - LegacyRX" },
      {
        property: "og:description",
        content: "See if you qualify for a doctor-prescribed GLP-1 program.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AssessmentEntry,
});

function AssessmentEntry() {
  const search = Route.useSearch();
  const revision = useSyncExternalStore(subscribeToReset, preferenceRevision, () => 0);
  if (search.order || search.offer) return <QualifyPage key={search.order ?? search.offer} />;
  return (
    <WeightLossPreference
      key={revision}
      product={search.product}
      assessing={search.program === "monthly"}
    />
  );
}
