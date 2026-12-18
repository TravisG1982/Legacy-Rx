import Stripe from "stripe";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Route } from "./stripe";

const { rpc, account, getRefund, getIntent, getSession, receipt } = vi.hoisted(() => ({
  rpc: vi.fn(),
  receipt: {
    select: vi.fn().mockReturnThis(),
    match: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(),
  },
  getIntent: vi.fn(),
  getSession: vi.fn(),
  account: vi.fn(),
  getRefund: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc,
    from: (table: string) => table === "stripe_order_checkout_events" && receipt,
  },
}));
vi.mock("@/features/checkout/stripe-checkout-config.server", async (original) => {
  const actual =
    await original<typeof import("@/features/checkout/stripe-checkout-config.server")>();
  return {
    ...actual,
    stripeWebhookConnection() {
      const conn = actual.stripeWebhookConnection();
      if (!conn) return null;
      conn.stripe.paymentIntents.retrieve = getIntent;
      conn.stripe.checkout.sessions.retrieve = getSession;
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
        status: "complete",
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
  receipt.maybeSingle.mockReset().mockResolvedValue({ data: null, error: null });
  receipt.match.mockClear();
  getRefund.mockReset();
  getSession.mockReset();
  getIntent.mockReset().mockImplementation(() => {
    const livemode = process.env.STRIPE_SECRET_KEY?.startsWith("sk_live_");
    return {
      id: "pi_paid",
      livemode,
      amount: 19900,
      amount_received: 19900,
      currency: "usd",
      status: "succeeded",
      latest_charge: {
        payment_intent: "pi_paid",
        livemode,
        amount_captured: 19900,
        amount_refunded: 0,
        refunded: false,
        disputed: false,
        captured: true,
        currency: "usd",
        status: "succeeded",
      },
    };
  });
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
  expect(getSession).not.toHaveBeenCalled();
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

it("does not change orders on a bad signature, foreign mode or connected account", async () => {
  expect((await post(event("live"), sandboxSecret)).status).toBe(400);
  expect((await post(event(), liveSecret)).status).toBe(400);
  expect((await post(event("live"), liveSecret, true)).status).toBe(400);
  expect((await post({ ...event("live"), account: "acct_other" }, liveSecret)).status).toBe(400);
  expect(getIntent).not.toHaveBeenCalled();
  expect(getSession).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it.each([
  ["test", sandboxSecret],
  ["live", liveSecret],
] as const)(
  "records a capture before the first unpaid session delivery in %s",
  async (mode, secret) => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_" + mode + "_synthetic");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", secret);
    const delayed = event(mode, { payment_status: "unpaid" });
    const current = event(mode).data.object;
    getSession.mockResolvedValue(current);
    const success = {
      id: "evt_intent",
      object: "event",
      type: "payment_intent.succeeded",
      livemode: current.livemode,
      data: { object: { id: current.payment_intent, status: "succeeded", metadata: {} } },
    };
    const response = await post(delayed, secret);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, result: "applied" });
    expect(getIntent).toHaveBeenCalledExactlyOnceWith(current.payment_intent, {
      expand: ["latest_charge"],
    });
    expect(getSession).toHaveBeenCalledWith(current.id);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("apply_stripe_order_checkout_event", {
      p_event_id: delayed.id,
      p_event_type: delayed.type,
      p_mode: mode,
      p_account_id: "acct_example",
      p_order_id: order,
      p_session_id: current.id,
      p_payment_intent_id: current.payment_intent,
      p_amount_cents: current.amount_total,
      p_currency: current.currency,
    });
    expect(await (await post(success, secret)).json()).toEqual({ received: true, ignored: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    rpc.mockResolvedValueOnce({ data: "duplicate", error: null });
    expect(await (await post(delayed, secret)).json()).toEqual({
      received: true,
      result: "duplicate",
    });
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  },
);

it("retries a delayed completion after Stripe read and database failures with the same event ID", async () => {
  const delayed = event("live", { payment_status: "unpaid" });
  const current = event("live", { payment_intent: { id: "pi_paid" } }).data.object;
  getSession.mockRejectedValueOnce(new Error("timeout")).mockResolvedValue(current);
  rpc.mockResolvedValueOnce({ error: { code: "P0001" } });
  expect((await post(delayed, liveSecret)).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
  expect((await post(delayed, liveSecret)).status).toBe(503);
  expect(await (await post(delayed, liveSecret)).json()).toEqual({
    received: true,
    result: "applied",
  });
  expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
});

it.each([
  { status: "processing", amount_received: 0 },
  { id: "pi_other" },
  { amount_received: 100 },
  { amount: 100 },
  { currency: "eur" },
  { livemode: false },
])("does not settle a delayed completion for an unverified payment %o", async (patch) => {
  const intent = await getIntent();
  getIntent.mockResolvedValueOnce({ ...intent, ...patch });
  expect((await post(event("live", { payment_status: "unpaid" }), liveSecret)).status).toBe(503);
  expect(getSession).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it("ignores a released authorization without creating a sale", async () => {
  const intent = await getIntent();
  getIntent.mockResolvedValueOnce({
    ...intent,
    status: "canceled",
    amount_capturable: 0,
    amount_received: 0,
  });
  const response = await post(event("live", { payment_status: "unpaid" }), liveSecret);
  expect(await response.json()).toEqual({ received: true, ignored: true });
  expect(getSession).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it.each([
  { payment_status: "unpaid" },
  { status: "open" },
  { id: "cs_live_other" },
  { livemode: false },
  { mode: "subscription" },
  { client_reference_id: "another-order" },
  { payment_intent: "pi_other" },
  { amount_total: 20000 },
  { currency: "eur" },
  { metadata: {} },
])(
  "does not settle a delayed completion against a conflicting current session %o",
  async (patch) => {
    getSession.mockResolvedValue(event("live", patch).data.object);
    const response = await post(event("live", { payment_status: "unpaid" }), liveSecret);
    expect(response.status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
  },
);

it.each([100, 19900])(
  "does not grant intake for a late completion after a %i cent refund",
  async (amount) => {
    const original = await getIntent();
    getIntent.mockResolvedValue({
      ...original,
      latest_charge: {
        ...original.latest_charge,
        amount_refunded: amount,
        refunded: amount === original.amount,
      },
    });
    expect((await post(event("live"), liveSecret)).status).toBe(503);
    expect(receipt.match).toHaveBeenCalledWith({
      stripe_account_id: "acct_example",
      event_id: "evt_session",
      order_id: order,
      event_type: "checkout.session.completed",
    });
    receipt.maybeSingle.mockResolvedValueOnce({ data: { event_id: "evt_session" }, error: null });
    const replay = await post(event("live"), liveSecret);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ received: true, result: "duplicate" });
    expect(rpc).not.toHaveBeenCalled();
  },
);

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

it.each(["refund.created", "refund.updated", "refund.failed"])(
  "links %s to the existing Sandbox operation using the current Stripe response",
  async (type) => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", sandboxSecret);
    const operation = "7de187ac-048e-4a71-8f2f-6e7ce0bfb63d";
    const refund = {
      id: "re_automatic",
      amount: 15000,
      currency: "usd",
      status: type === "refund.failed" ? "failed" : "succeeded",
      payment_intent: "pi_paid",
      metadata: { flow: "legacyrx_order_checkout", order_id: order, operation_id: operation },
    };
    getRefund.mockResolvedValue(refund);
    const result = await post(
      {
        id: "evt_auto",
        object: "event",
        type,
        livemode: false,
        data: { object: { ...refund, status: "pending" } },
      },
      sandboxSecret,
    );
    expect(result.status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("save_referral_refund", {
      p_mode: "test",
      p_order_id: order,
      p_account_id: "acct_example",
      p_refund_id: refund.id,
      p_refund_status: refund.status,
      p_amount_cents: 15000,
      p_payment_intent_id: refund.payment_intent,
      p_currency: "usd",
      p_operation_id: operation,
    });
  },
);

it.each(["paid", "unpaid"])(
  "records only a hold when the signed session says %s but Stripe has not captured funds",
  async (payment_status) => {
    getIntent.mockResolvedValue({
      id: "pi_paid",
      amount: 19900,
      status: "requires_capture",
      currency: "usd",
      livemode: true,
      amount_received: 0,
      amount_capturable: 19900,
      latest_charge: {
        amount: 19900,
        payment_intent: "pi_paid",
        currency: "usd",
        status: "succeeded",
        livemode: true,
        captured: false,
        amount_captured: 0,
        amount_refunded: 0,
        disputed: false,
        refunded: false,
      },
    });
    expect((await post(event("live", { payment_status }), liveSecret)).status).toBe(200);
    expect(getSession).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("record_checkout_authorization", {
      p_mode: "live",
      p_account_id: "acct_example",
      p_order_id: order,
      p_amount: 19900,
      p_intent: "pi_paid",
      p_session_id: "cs_live_example",
      p_event_id: "evt_session",
    });
  },
);

it("does not record a payment when a signed session and the retrieved capture disagree", async () => {
  getIntent.mockResolvedValueOnce({ id: "pi_different", status: "succeeded", livemode: true });
  expect((await post(event("live"), liveSecret)).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
});

it("accepts an in-flight live refund receipt without enabling new live actions", async () => {
  const refund = {
    id: "re_live",
    amount: 15000,
    currency: "usd",
    payment_intent: "pi_paid",
    status: "succeeded",
    metadata: {
      flow: "legacyrx_order_checkout",
      order_id: order,
      operation_id: "7de187ac-048e-4a71-8f2f-6e7acec4a321",
    },
  };
  getRefund.mockResolvedValue(refund);
  const res = await post(
    { id: "evt_live", type: "refund.updated", livemode: true, data: { object: refund } },
    liveSecret,
  );
  expect(res.status).toBe(200);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    "save_referral_refund",
    expect.objectContaining({ p_mode: "live", p_refund_id: "re_live" }),
  );
});
