import { createHash, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const noStore = { "Cache-Control": "no-store" };

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export async function queueIntakeReminders(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");
  if (
    !secret ||
    !authorization ||
    !timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))
  ) {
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
