import { createFileRoute } from "@tanstack/react-router";
import { MonthlyCatalog } from "@/features/catalog/MonthlyCatalog";
import { WeightLossSteps } from "@/features/catalog/WeightLossSteps";
import { weightLossMeta } from "@/features/catalog/weight-loss-content";

export const Route = createFileRoute("/medications")({
  head: () => ({ meta: weightLossMeta("Weight Loss Medications & Monthly Pricing | LegacyRX") }),
  component: MedicationsPage,
});

function MedicationsPage() {
  return (
    <>
      <MonthlyCatalog page />
      <WeightLossSteps />
    </>
  );
}
