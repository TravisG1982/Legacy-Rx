import { createFileRoute } from "@tanstack/react-router";
import { CheckoutPage, CheckoutPending } from "@/features/checkout/CheckoutPage";
import { checkoutOfferSearch } from "@/features/checkout/checkout-offer";

export const Route = createFileRoute("/checkout/$med")({
  ssr: false,
  validateSearch: (search) => checkoutOfferSearch.parse(search),
  staticData: { layout: "funnel" },
  head: () => ({
    meta: [{ title: "Checkout - LegacyRX" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: CheckoutPage,
  pendingComponent: CheckoutPending,
});
