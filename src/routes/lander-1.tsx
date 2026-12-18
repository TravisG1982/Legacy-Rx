import { createFileRoute } from "@tanstack/react-router";
import { campaignHead } from "@/features/catalog/weight-loss-content";
import { WeightLossCampaign } from "@/features/catalog/WeightLossCampaign";

export const Route = createFileRoute("/lander-1")({
  staticData: { layout: "chromeless" },
  head: campaignHead,
  component: WeightLossCampaign,
});
