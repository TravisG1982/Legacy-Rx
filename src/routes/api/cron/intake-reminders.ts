import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/cron/intake-reminders")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { queueIntakeReminders } = await import("@/lib/intake-reminder-cron.server");
        return queueIntakeReminders(request);
      },
    },
  },
});
