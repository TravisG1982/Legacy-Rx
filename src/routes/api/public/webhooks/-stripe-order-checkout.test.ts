import Stripe from "stripe";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Route } from "./stripe";

const { rpc, account, getRefund } = vi.hoisted(() => ({
  rpc: vi.fn(),
  account: vi.fn(),
  getRefund: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc } }));
vi.mock("@/features/checkout/stripe-checkout-config.server", async (original) => {
  const actual = await original<typeof import("@/features/checkout/stripe-checkout-config.server")>();
  return {
    ...actual,
    stripeWebhookConnection() {
      const conn = actual.stripeWebhookConnection();
      if (!conn) return null;
      conn.stripe.refunds.retrieve = getRefund;
      return { ...conn, accountId: account };
    },
  };
});

const sandboxSecret = "whsec_sandbox";
const liveSecret = "whsec_live";
const order = "15b9913e-81f3-4d41-ac84-58b79a9bef30";
const sdk = new Stripe("sk_test_synthetic");
type Handlers = { POST(args: { request: Request }): Promise<Response> };

function event(mode = "test", session: Record<string, unknown> = {}) {
  return {
    id: "evt_session",
    object: "event",
    type: "checkout.session.completed",
    livemode: mode === "live",
    data: {
      object: {
        id: "cs_" + mode + "_example",
        livemode: mode === "live",
        mode: "payment",
        payment_status: "paid",
        client_reference_id: order,
        payment_intent: "pi_paid",
        currency: "usd",
        amount_total: 19900,
        metadata: { flow: "legacyrx_order_checkout" },
        ...session,
      },
    },
  };
}

function post(input: object, secret: string, tamper = false) {
  const payload = JSON.stringify(input);
  const signature = sdk.webhooks.generateTestHeaderString({ payload, secret });
  const request = new Request("https://example.test/api/public/webhooks/stripe", {
    method: "POST",
    body: tamper ? payload + " " : payload,
    headers: { "stripe-signature": signature },
  });
  return (Route.options.server!.handlers as Handlers).POST({ request });
}

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_synthetic");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", liveSecret);
  rpc.mockReset().mockResolvedValue({ data: "applied", error: null });
  getRefund.mockReset();
  account.mockReset().mockResolvedValue("acct_example");
});
afterEach(() => vi.unstubAllEnvs());

it("handles both modes on the same endpoint using the configured Stripe credentials", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", sandboxSecret);
  expect((await post(event(), sandboxSecret)).status).toBe(200);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_synthetic");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", liveSecret);
  expect((await post(event("live"), liveSecret)).status).toBe(200);
  expect(rpc).toHaveBeenNthCalledWith(
    1,
    "apply_stripe_order_checkout_event",
    expect.objectContaining({
      p_mode: "test",
      p_account_id: "acct_example",
      p_order_id: order,
    }),
  );
  expect(rpc).toHaveBeenNthCalledWith(
    2,
    "apply_stripe_order_checkout_event",
    expect.objectContaining({ p_mode: "live" }),
  );
});

it("does not change orders on a bad signature, foreign mode or unpaid checkout", async () => {
  expect((await post(event("live"), sandboxSecret)).status).toBe(400);
  expect((await post(event(), liveSecret)).status).toBe(400);
  expect((await post(event("live"), liveSecret, true)).status).toBe(400);
  expect((await post(event("live", { payment_status: "unpaid" }), liveSecret)).status).toBe(200);
  expect(rpc).not.toHaveBeenCalled();
});

it("ignores checkout events unrelated to order-backed payments", async () => {
  const response = await post(event("live", { metadata: { order_id: order } }), liveSecret);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ received: true, ignored: true });
  expect(rpc).not.toHaveBeenCalled();
});

it("returns a retryable error if the verified update was not stored", async () => {
  rpc.mockResolvedValue({ error: { code: "P0001" } });
  expect((await post(event("live"), liveSecret)).status).toBe(503);
});

it("reads the current refund rather than applying a stale webhook snapshot", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", sandboxSecret);
  const refund = {
    id: "re_example",
    amount: 19900,
    currency: "usd",
    status: "succeeded",
    payment_intent: "pi_paid",
    metadata: { flow: "legacyrx_order_checkout", order_id: order },
  };
  getRefund.mockResolvedValue(refund);
  expect(
    (
      await post(
        {
          id: "evt_refund",
          object: "event",
          type: "refund.created",
          livemode: false,
          data: { object: { ...refund, status: "pending" } },
        },
        sandboxSecret,
      )
    ).status,
  ).toBe(200);
  expect(rpc).toHaveBeenCalledWith(
    "save_stripe_order_refund",
    expect.objectContaining({
      p_refund_status: "succeeded",
      p_refund_id: "re_example",
      p_mode: "test",
    }),
  );
});
