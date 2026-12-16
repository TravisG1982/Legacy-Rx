import type Stripe from "stripe";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MEDS } from "@/features/catalog/legacyrx-data";
import {
  loadCheckoutForViewer,
  openStripeOrderCheckout,
  startStripeOrderCheckout,
} from "./stripe-order-checkout.server";
import {
  closeReviewedSandboxRefund,
  loadAdminSandboxRefundPayment,
  refundSandboxOrder,
  refundStripeOrder,
} from "./stripe-order-refunds.server";
import { activeStripeCheckout } from "./stripe-checkout-config.server";

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  create: vi.fn(),
  retrieve: vi.fn(),
  refund: vi.fn(),
  retrieveRefund: vi.fn(),
  listRefunds: vi.fn(),
  assessmentKey: vi.fn(),
}));
vi.mock("@/features/assessment/assessment.server", () => ({ assessmentCheckoutKey: mock.assessmentKey }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: mock.rpc, from: mock.from },
}));

const orderId = "15b9913e-81f3-4d41-ac84-58b79a9bef30";
const userId = "6448ea18-6e47-4777-8e1b-a90c1042f927";
const accountId = "acct_example";
const origin = "https://example.test";
const total = MEDS.sema.plans[0]!.total;
const stripe = {
  checkout: { sessions: { create: mock.create, retrieve: mock.retrieve } },
  refunds: { create: mock.refund, list: mock.listRefunds, retrieve: mock.retrieveRefund },
} as unknown as Stripe;
const account = { stripe, accountId, origin, mode: "test" as const };
const session = {
  id: "cs_test_example",
  mode: "payment",
  status: "open",
  livemode: false,
  client_reference_id: orderId,
  metadata: { flow: "legacyrx_order_checkout" },
  amount_total: Math.round(total * 100),
  currency: "usd",
  url: "https://checkout.stripe.com/example",
};
const row = {
  order_id: orderId,
  checkout_key: "assessment-stable-key",
  stripe_account_id: accountId,
  payment_status: "pending" as const,
  amount_cents: session.amount_total,
  result_url: origin + "/checkout/result",
  refund_id: null,
  refund_status: null,
  refund_requested_at: null,
  orders: {
    order_number: "QA-1",
    user_id: userId,
    email: "synthetic@example.test",
    medication: "sema",
    plan_id: "1",
    total,
    created_at: new Date().toISOString(),
    stripe_session_id: null,
    stripe_payment_intent_id: null,
  },
};
const payment = { ...row, ...row.orders };

function mockOrderPayment(data: unknown) {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data, error: null }),
  };
  mock.from.mockReturnValue(query);
}

beforeEach(() => {
  vi.resetAllMocks();
  mockOrderPayment(row);
  mock.rpc.mockResolvedValue({ data: orderId, error: null });
  mock.create.mockResolvedValue(session);
  mock.retrieve.mockResolvedValue(session);
  mock.assessmentKey.mockResolvedValue("assessment-stable-key");
});
afterEach(() => vi.unstubAllEnvs());

it("binds a live guest order to the assessment and allows recovery by its verified email", async () => {
  mockOrderPayment({ ...row, orders: { ...row.orders, user_id: null } });
  const viewer = { id: userId, email: row.orders.email };
  await expect(loadCheckoutForViewer(orderId, "live", null)).resolves.toMatchObject({
    order_id: orderId,
  });
  mock.assessmentKey.mockRejectedValue(new Error("expired"));
  await expect(loadCheckoutForViewer(orderId, "live", null)).rejects.toThrow("unavailable");
  await expect(loadCheckoutForViewer(orderId, "live", viewer)).resolves.toMatchObject({
    order_id: orderId,
  });
  await expect(
    loadCheckoutForViewer(orderId, "live", { ...viewer, email: "other@example.test" }),
  ).rejects.toThrow("unavailable");
  await expect(loadCheckoutForViewer(orderId, "test", viewer)).rejects.toThrow("unavailable");
});

it("rejects a live key at the test checkout entry", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_synthetic");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_live_synthetic");
  await expect(activeStripeCheckout("test")).rejects.toThrow("Stripe Checkout is unavailable.");
  expect(mock.rpc).not.toHaveBeenCalled();
});

it("uses one payment path in both modes with a server price and no patient or medication details in Stripe", async () => {
  const input = {
    userId,
    email: "qa@example.test",
    med: "sema" as const,
    plan: "3",
    resultPath: "/checkout/result",
  };
  expect(await startStripeOrderCheckout(account, input)).toBe(session.url);
  expect(mock.rpc).toHaveBeenCalledWith(
    "reserve_stripe_order_checkout",
    expect.objectContaining({
      p_mode: "test",
      p_account_id: accountId,
      p_checkout_key: "assessment-stable-key",
      p_amount_cents: session.amount_total,
    }),
  );
  const [payload, options] = mock.create.mock.calls[0]!;
  expect(payload.line_items).toEqual([
    {
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: session.amount_total,
        product_data: { name: "LegacyRX order" },
      },
    },
  ]);
  expect(payload.payment_intent_data.capture_method).toBe("automatic");
  expect(JSON.stringify(payload)).not.toMatch(/qa@example|sema/i);
  expect(options).toEqual({ idempotencyKey: "legacyrx-order-checkout:" + orderId });
  mock.create.mockResolvedValueOnce({ ...session, livemode: true, id: "cs_live_example" });
  await startStripeOrderCheckout({ ...account, mode: "live" }, input);
  expect(mock.rpc).toHaveBeenCalledWith(
    "reserve_stripe_order_checkout",
    expect.objectContaining({ p_mode: "live" }),
  );
});

it("retries uncertain creates with identical parameters and never replaces a known Checkout Session", async () => {
  mock.create.mockRejectedValueOnce(new Error("timeout"));
  await expect(openStripeOrderCheckout(account, payment)).rejects.toThrow("timeout");
  await openStripeOrderCheckout(account, payment);
  expect(mock.create.mock.calls[0]).toEqual(mock.create.mock.calls[1]);
  const bound = { ...payment, stripe_session_id: session.id };
  expect(await openStripeOrderCheckout(account, bound)).toBe(session.url);
  mock.retrieve.mockRejectedValueOnce(new Error("timeout"));
  await expect(openStripeOrderCheckout(account, bound)).rejects.toThrow("timeout");
  expect(mock.create).toHaveBeenCalledTimes(2);
  await expect(
    openStripeOrderCheckout({ ...account, accountId: "acct_foreign" }, bound),
  ).rejects.toThrow();
});

it("replays a full refund with the same idempotency key and records its provider outcome", async () => {
  const data = {
    ...row,
    payment_status: "paid",
    refund_requested_at: new Date().toISOString(),
    orders: { ...row.orders, stripe_payment_intent_id: "pi_captured" },
  };
  mockOrderPayment(data);
  const refund = {
    id: "re_example",
    amount: session.amount_total,
    currency: "usd",
    status: "succeeded",
    payment_intent: "pi_captured",
    metadata: { order_id: orderId, flow: "legacyrx_order_checkout" },
  };
  mock.refund.mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce(refund);
  await expect(refundStripeOrder(account, orderId)).rejects.toThrow("timeout");
  await refundStripeOrder(account, orderId);
  expect(mock.refund.mock.calls[0]).toEqual(mock.refund.mock.calls[1]);
  expect(mock.rpc).toHaveBeenLastCalledWith(
    "save_stripe_order_refund",
    expect.objectContaining({
      p_order_id: orderId,
      p_refund_id: "re_example",
      p_refund_status: "succeeded",
    }),
  );
  mockOrderPayment({ ...data, refund_requested_at: "2020-01-01T00:00:00Z" });
  mock.listRefunds.mockReturnValue([refund]);
  await refundStripeOrder(account, orderId);
  expect(mock.listRefunds).toHaveBeenCalledExactlyOnceWith({ payment_intent: "pi_captured" });
  expect(mock.refund).toHaveBeenCalledTimes(2);
});

const sandboxRequest = {
  orderId,
  actorId: userId,
  requestId: "3059babd-5b98-4d03-bc76-52363c3ff4c2",
  amountCents: 500,
  expectedAvailableCents: session.amount_total,
};
const sandboxReceipt = {
  id: "re_sandbox",
  amount: sandboxRequest.amountCents,
  currency: "usd",
  status: "succeeded",
  payment_intent: "pi_captured",
  metadata: {
    order_id: orderId,
    flow: "legacyrx_order_checkout",
    refund_request_id: sandboxRequest.requestId,
  },
};

it.each([true, false])(
  "reconciles a timed-out Sandbox refund when a receipt exists: %s",
  async (found) => {
    mock.rpc.mockResolvedValueOnce({
      data: { createdAt: new Date().toISOString(), paymentIntent: "pi_captured", refundId: null },
    });
    mock.refund.mockRejectedValueOnce(new Error("timeout"));
    mock.listRefunds.mockReturnValue(found ? [sandboxReceipt] : []);

    const refund = refundSandboxOrder(account, sandboxRequest);
    if (found) {
      await expect(refund).resolves.toBe("succeeded");
      expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
        "claim_admin_sandbox_refund",
        "save_admin_sandbox_refund",
      ]);
    } else {
      await expect(refund).rejects.toThrow("Stripe has not confirmed this request");
      expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual(["claim_admin_sandbox_refund"]);
    }
    expect(mock.refund).toHaveBeenCalledTimes(1);
    expect(mock.listRefunds).toHaveBeenCalledExactlyOnceWith({ payment_intent: "pi_captured" });
  },
);

function useReviewedSandboxRequest(canClose = true) {
  mock.rpc.mockResolvedValueOnce({
    data: {
      paymentIntent: "pi_captured",
      availableCents: session.amount_total,
      active: { id: sandboxRequest.requestId, amountCents: sandboxRequest.amountCents, canClose },
      cancellation: "unavailable",
      canResumeCancellationRefund: false,
    },
  });
}

it("offers Sandbox admin recovery only for an already-started full refund on the same account", async () => {
  const panel = {
    paymentIntent: "pi_captured",
    availableCents: 0,
    active: null,
    cancellation: "unavailable",
    canResumeCancellationRefund: false,
  };
  mock.rpc.mockResolvedValue({ data: panel, error: null });
  const paid = {
    ...row,
    payment_status: "paid",
    orders: { ...row.orders, stripe_payment_intent_id: panel.paymentIntent },
  };
  mockOrderPayment(paid);
  await expect(loadAdminSandboxRefundPayment(orderId, accountId)).resolves.toMatchObject({
    canResumeEarlierFullRefund: false,
  });

  const requested = {
    ...paid,
    refund_requested_at: new Date().toISOString(),
    refund_status: "pending",
  };
  mockOrderPayment(requested);
  await expect(loadAdminSandboxRefundPayment(orderId, accountId)).resolves.toMatchObject({
    canResumeEarlierFullRefund: true,
  });
  for (const order of [
    { ...requested, stripe_account_id: "acct_other" },
    { ...requested, refund_status: "failed" },
  ]) {
    mockOrderPayment(order);
    await expect(loadAdminSandboxRefundPayment(orderId, accountId)).resolves.toMatchObject({
      canResumeEarlierFullRefund: false,
    });
  }
});

it("closes a reviewed Sandbox request only after checking for its matching Stripe refund", async () => {
  useReviewedSandboxRequest();
  mock.listRefunds.mockReturnValue([
    { ...sandboxReceipt, metadata: { ...sandboxReceipt.metadata, refund_request_id: "other" } },
  ]);

  await expect(closeReviewedSandboxRefund(account, sandboxRequest)).resolves.toBe("closed");
  expect(mock.listRefunds).toHaveBeenCalledExactlyOnceWith({ payment_intent: "pi_captured" });
  expect(mock.rpc).toHaveBeenLastCalledWith("close_admin_sandbox_refund", {
    p_actor_id: userId,
    p_order_id: orderId,
    p_account_id: accountId,
    p_request_id: sandboxRequest.requestId,
  });
  expect(mock.refund).not.toHaveBeenCalled();
});

it("saves a matching Stripe receipt instead of closing the reviewed request", async () => {
  useReviewedSandboxRequest();
  mock.listRefunds.mockReturnValue([sandboxReceipt]);

  await expect(closeReviewedSandboxRefund(account, sandboxRequest)).resolves.toBe("succeeded");
  expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
    "admin_sandbox_refund_payment",
    "save_admin_sandbox_refund",
  ]);
  expect(mock.rpc).toHaveBeenLastCalledWith(
    "save_admin_sandbox_refund",
    expect.objectContaining({
      p_request_id: sandboxRequest.requestId,
      p_refund_id: sandboxReceipt.id,
      p_refund_status: "succeeded",
    }),
  );
  expect(mock.refund).not.toHaveBeenCalled();
});

it("keeps the request reserved when the provider lookup fails or the request is too recent", async () => {
  useReviewedSandboxRequest(false);
  await expect(closeReviewedSandboxRefund(account, sandboxRequest)).rejects.toThrow("eligible");
  expect(mock.listRefunds).not.toHaveBeenCalled();

  useReviewedSandboxRequest();
  mock.listRefunds.mockImplementation(() => {
    throw new Error("lookup unavailable");
  });
  await expect(closeReviewedSandboxRefund(account, sandboxRequest)).rejects.toThrow(
    "lookup unavailable",
  );
  expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
    "admin_sandbox_refund_payment",
    "admin_sandbox_refund_payment",
  ]);
  expect(mock.refund).not.toHaveBeenCalled();
});
