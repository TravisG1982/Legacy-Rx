import { createFileRoute } from "@tanstack/react-router";
import { CheckoutPage, CheckoutPending } from "@/features/checkout/CheckoutPage";

export const Route = createFileRoute("/checkout/$med")({
  ssr: false,
  staticData: { layout: "funnel" },
  head: () => ({
    meta: [{ title: "Checkout - LegacyRX" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: CheckoutPage,
  pendingComponent: CheckoutPending,
});
