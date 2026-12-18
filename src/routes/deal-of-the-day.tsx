import { createFileRoute } from "@tanstack/react-router";
import { campaignHead } from "@/features/catalog/weight-loss-content";
import { WeightLossCampaign } from "@/features/catalog/WeightLossCampaign";

export const Route = createFileRoute("/deal-of-the-day")({
  staticData: { layout: "chromeless" },
  head: campaignHead,
  component: WeightLossCampaign,
});
