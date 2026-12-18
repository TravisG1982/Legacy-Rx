import { cronAuthorized } from "@/lib/cron.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const noStore = { "Cache-Control": "no-store" };

export async function queueIntakeReminders(request: Request) {
  if (!cronAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }

  const { data, error } = await supabaseAdmin.rpc("queue_checkout_intake_reminders");
  if (error) {
    return Response.json(
      { error: "Could not prepare reminders" },
      { status: 503, headers: noStore },
    );
  }
  return Response.json({ queued: data }, { headers: noStore });
}
