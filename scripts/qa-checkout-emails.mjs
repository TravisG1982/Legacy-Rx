import { parseArgs } from "node:util";
import { z } from "zod";
import { deliverCheckoutEmails } from "../src/features/notifications/checkout-email-delivery.server.ts";
import { publicSiteOrigin } from "../src/lib/site-url.ts";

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

async function findCapture(mailpitOrigin, tag) {
  const lookup = new URL("/api/v1/search", mailpitOrigin);
  lookup.searchParams.set("query", `tag:${tag}`);
  lookup.searchParams.set("limit", "1");
  return mailpitSearch.parse(await mailpitRequest(lookup)).messages?.[0]?.ID;
}

async function captureEmail(mailpitOrigin, email) {
  const tag = `legacyrx-${email.deliveryId}`;
  try {
    const previous = await findCapture(mailpitOrigin, tag);
    if (previous) return { outcome: "accepted", messageId: previous };
  } catch {
    return { outcome: "not_sent" };
  }

  try {
    const result = await mailpitRequest(new URL("/api/v1/send", mailpitOrigin), {
      From: { Email: "notifications@legacyrx.test", Name: "LegacyRX" },
      To: [{ Email: "checkout-qa@legacyrx.test" }],
      Subject: email.subject,
      Text: email.text,
      HTML: email.html,
      Tags: [tag],
    });
    return { outcome: "accepted", messageId: mailpitMessage.parse(result).ID };
  } catch {
    const captured = await findCapture(mailpitOrigin, tag).catch(() => null);
    return captured ? { outcome: "accepted", messageId: captured } : { outcome: "unconfirmed" };
  }
}

async function main() {
  localOrigin(process.env.SUPABASE_URL, "SUPABASE_URL");
  const order = z.string().uuid().safeParse(values["order-id"]);
  if (!order.success) throw new Error("Provide a local Stripe Sandbox order UUID with --order-id.");
  const mailpit = localOrigin(values.mailpit, "Mailpit");
  const result = await deliverCheckoutEmails({
    mode: "test",
    orderId: order.data,
    siteUrl: process.env.VITE_SITE_URL,
    send: (email) => captureEmail(mailpit, email),
  });
  console.log(JSON.stringify(result));
  if (result.notSent || result.uncertain) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
