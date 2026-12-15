import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/webhooks/stripe")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { receiveStripeWebhook } = await import("@/lib/stripe-webhook.server");
        return receiveStripeWebhook(request);
      },
    },
  },
});
