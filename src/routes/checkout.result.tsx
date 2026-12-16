import { createFileRoute } from "@tanstack/react-router";
import {
  CheckoutResultPending,
  CheckoutResultRoute,
  type CheckoutSearch,
} from "@/features/checkout/CheckoutResultPage";

export const Route = createFileRoute("/checkout/result")({
  validateSearch: (s: Record<string, unknown>): CheckoutSearch => ({
    o: typeof s.o === "string" ? s.o : undefined,
    t: typeof s.t === "string" ? s.t : undefined,
    order: typeof s.order === "string" ? s.order : undefined,
    cancelled:
      s.cancelled === true || s.cancelled === 1 || s.cancelled === "1" || s.cancelled === "true"
        ? true
        : undefined,
  }),
  ssr: false,
  staticData: { layout: "funnel" },
  head: () => ({
    meta: [
      { title: "Payment status - LegacyRX" },
      { name: "robots", content: "noindex, nofollow" },
      // Legacy receipt URLs can contain an access token.
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: CheckoutResultRoute,
  pendingComponent: CheckoutResultPending,
});
