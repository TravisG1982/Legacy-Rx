import { parseArgs } from "node:util";
import { z } from "zod";
import { supabaseAdmin } from "../src/integrations/supabase/client.server.ts";
import { checkoutTransactionalEmail } from "../src/features/notifications/checkout-transactional-email.ts";
import { publicSiteOrigin, requirePublicSiteOrigin } from "../src/lib/site-url.ts";

const { values } = parseArgs({
  options: {
    "order-id": { type: "string" },
    mailpit: { type: "string", default: "http://127.0.0.1:54324" },
  },
});

function localOrigin(value, name) {
  const origin = publicSiteOrigin(value);
  if (!origin || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname)) {
    throw new Error(`${name} must point to a local service.`);
  }
  return origin;
}

const notification = z.union([
  z.enum(["payment", "cancellation"]),
  z
    .string()
    .regex(/^refund:re_[A-Za-z0-9_]+$/)
    .transform(() => "refund"),
  z
    .string()
    .regex(/^reminder:(1|3|7|10|13)$/)
    .transform(() => "reminder"),
]);
const jobs = z.array(z.object({ id: z.string().uuid(), notification, attempts: z.number().int() }));
const mailpitMessage = z.object({ ID: z.string().min(1) });
const mailpitSearch = z.object({ messages: z.array(mailpitMessage).nullable() });

async function mailpitRequest(url, body) {
  const response = await fetch(url, {
    ...(body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`Mailpit returned HTTP ${response.status}.`);
  return response.json();
}

async function captureEmail(mailpitOrigin, siteUrl, job) {
  // Use the delivery ID to recover a capture after an interrupted attempt.
  const tag = `legacyrx-${job.id}`;
  const lookup = new URL("/api/v1/search", mailpitOrigin);
  lookup.searchParams.set("query", `tag:${tag}`);
  lookup.searchParams.set("limit", "1");
  const previous = mailpitSearch.parse(await mailpitRequest(lookup)).messages?.[0];
  if (previous) return previous.ID;

  const email = checkoutTransactionalEmail(job.notification, siteUrl);
  const result = await mailpitRequest(new URL("/api/v1/send", mailpitOrigin), {
    From: { Email: "notifications@legacyrx.test", Name: "LegacyRX" },
    To: [{ Email: "checkout-qa@legacyrx.test" }],
    Subject: email.subject,
    Text: email.text,
    HTML: email.html,
    Tags: [tag],
  });
  return mailpitMessage.parse(result).ID;
}

async function main() {
  localOrigin(process.env.SUPABASE_URL, "SUPABASE_URL");
  const order = z.string().uuid().safeParse(values["order-id"]);
  if (!order.success) throw new Error("Provide a local Stripe Sandbox order UUID with --order-id.");
  const mailpit = localOrigin(values.mailpit, "Mailpit");
  const siteUrl = requirePublicSiteOrigin(process.env.VITE_SITE_URL);
  const { data, error } = await supabaseAdmin.rpc("claim_sandbox_checkout_emails", {
    p_order_id: order.data,
  });
  if (error)
    throw new Error(
      "Could not claim emails. Apply scripts/qa-checkout-emails.sql to local Supabase.",
    );
  const claimed = jobs.parse(data);

  const deliveries = await Promise.all(
    claimed.map(async (job) => {
      const receipt = await captureEmail(mailpit, siteUrl, job).catch(() => null);
      const saved = await supabaseAdmin.rpc("finish_sandbox_checkout_email", {
        p_id: job.id,
        p_attempt: job.attempts,
        p_mailpit_id: receipt,
      });
      return Boolean(receipt) && !saved.error;
    }),
  );
  const captured = deliveries.filter(Boolean).length;
  const failed = claimed.length - captured;
  console.log(JSON.stringify({ captured, failed }));
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
