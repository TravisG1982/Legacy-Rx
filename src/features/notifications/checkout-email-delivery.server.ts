import { supabaseAdmin } from "../../integrations/supabase/client.server.ts";
import { requirePublicSiteOrigin } from "../../lib/site-url.ts";
import { checkoutTransactionalEmail } from "./checkout-transactional-email.ts";

type CheckoutEmailMessage = {
  deliveryId: string;
  to: string;
  subject: string;
  text: string;
  html: string;
};

type SendResult =
  | { outcome: "accepted"; messageId: string }
  // Only return not_sent when the provider could not have accepted the message.
  | { outcome: "not_sent" | "unconfirmed" };

type DeliveryScope = { mode: "test"; orderId: string } | { mode: "live"; orderId?: string };

export async function deliverCheckoutEmails({
  mode,
  orderId,
  siteUrl,
  send,
}: DeliveryScope & {
  siteUrl: string | undefined;
  send: (message: CheckoutEmailMessage) => Promise<SendResult>;
}) {
  const origin = requirePublicSiteOrigin(siteUrl);
  const counts = { sent: 0, notSent: 0, uncertain: 0, skipped: 0 };

  for (let index = 0; index < 10; index++) {
    const { data, error } = await supabaseAdmin.rpc("claim_checkout_email", {
      p_mode: mode,
      p_order_id: orderId,
    });
    if (error) throw new Error("Could not claim a checkout email.");
    const job = data?.[0];
    if (!job) break;
    if (job.status === "skipped") {
      counts.skipped++;
      continue;
    }

    const result = job.recipient
      ? await send({
          ...checkoutTransactionalEmail(job.kind, origin),
          deliveryId: job.id,
          to: job.recipient,
        }).catch((): SendResult => ({ outcome: "unconfirmed" }))
      : ({ outcome: "not_sent" } as const);
    const acknowledgement = {
      p_id: job.id,
      p_attempt: job.attempts,
      p_result: result.outcome,
      p_provider_message_id: result.outcome === "accepted" ? result.messageId : undefined,
    };
    let { error: saveError } = await supabaseAdmin.rpc("finish_checkout_email", acknowledgement);
    if (saveError && result.outcome === "accepted") {
      ({ error: saveError } = await supabaseAdmin.rpc("finish_checkout_email", acknowledgement));
    }
    if (saveError) throw new Error("Could not record a checkout email attempt.");

    if (result.outcome === "accepted") counts.sent++;
    else if (result.outcome === "not_sent") counts.notSent++;
    else counts.uncertain++;
  }

  return counts;
}
