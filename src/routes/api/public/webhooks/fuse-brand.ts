import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/webhooks/fuse-brand")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { receiveFuseBrandWebhook } = await import("@/integrations/fusehealth/fuse-webhook.server");
        return receiveFuseBrandWebhook(request);
      },
    },
  },
});
