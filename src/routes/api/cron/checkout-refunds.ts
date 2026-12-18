import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/cron/checkout-refunds")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { checkCheckoutRefunds } = await import("@/features/checkout/refund-cron.server");
        return checkCheckoutRefunds(request);
      },
    },
  },
});
