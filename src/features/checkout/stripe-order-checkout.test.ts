import * as catalog from "@/features/catalog/tph-monthly.server";
import { refundPolicyVersion, type CheckoutReview } from "./refund-policy";
import type Stripe from "stripe";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  checkoutOfferKey,
  brandedProviderOffer,
  belugaCheckoutOffer,
} from "./beluga-checkout.server";
import {
  loadCheckoutForViewer,
  openStripeOrderCheckout,
  readBrandedCheckoutQuote,
  startStripeOrderCheckout,
} from "./stripe-order-checkout.server";
import {
  closeReviewedRefund,
  loadAdminRefundPayment,
  refundOrderManually,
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
  readIntent: vi.fn(),
  listRefunds: vi.fn(),
  assessmentKey: vi.fn(),
  contact: vi.fn(),
}));
vi.mock("@/features/assessment/assessment.server", () => ({
  assessmentCheckoutKey: mock.assessmentKey,
  completedBelugaContact: mock.contact,
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: mock.rpc, from: mock.from },
}));

const orderId = "15b9913e-81f3-4d41-ac84-58b79a9bef30";
const userId = "6448ea18-6e47-4777-8e1b-a90c1042f927";
const accountId = "acct_example";
const origin = "https://example.test";
const total = 506.7; // Historical payment fixture, independent of today’s catalog.
const stripe = {
  checkout: { sessions: { create: mock.create, retrieve: mock.retrieve } },
  paymentIntents: { retrieve: mock.readIntent },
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
const reviewFor = (quotedAmount: number): CheckoutReview => ({
  accepted: true,
  version: refundPolicyVersion,
  quotedAmount,
});
const row = {
  refund_policy_accepted_at: "2026-12-17T12:00:00Z",
  refund_policy_version: refundPolicyVersion,
  consultation_fee_cents: 4900,
  order_id: orderId,
  checkout_key: "assessment-stable-key",
  checkout_offer: null,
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
const noReceipt = {
  refund_policy_accepted_at: null,
  refund_policy_version: null,
  consultation_fee_cents: null,
};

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
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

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

it("rejects a retired medication before reserving or recording consent", async () => {
  const { input } = monthlyCheckout();
  await expect(
    startStripeOrderCheckout(account, { ...input, med: "sema", plan: "3" }),
  ).rejects.toThrow();
  expect(mock.rpc).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
});

it("uses the same server price and private payment description in both modes", async () => {
  const { input } = monthlyCheckout();
  for (const mode of ["test", "live"] as const) {
    vi.stubEnv("BELUGA_WEBHOOK_MODE", mode);
    vi.stubEnv("STRIPE_LIVE_CHECKOUT_ENABLED", "true");
    vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
    vi.stubEnv("BELUGA_WEBHOOK_SECRET", "synthetic-webhook-secret-for-tests");
    vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "synthetic-live-key");
    mock.create.mockResolvedValueOnce({
      ...session,
      amount_total: 29900,
      livemode: mode === "live",
      id: "cs_" + mode + "_example",
    });
    expect(await startStripeOrderCheckout({ ...account, mode }, input)).toBe(session.url);
    expect(mock.rpc).toHaveBeenCalledWith(
      "reserve_branded_stripe_checkout",
      expect.objectContaining({
        p_mode: mode,
        p_account_id: accountId,
        p_checkout_key: "assessment-stable-key",
        p_expected_amount_cents: 29900,
      }),
    );
    const [payload, options] = mock.create.mock.calls.at(-1)!;
    expect(payload.line_items).toEqual([
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: 29900,
          product_data: { name: "LegacyRX order" },
        },
      },
    ]);
    expect(payload.payment_intent_data.capture_method).toBe("automatic");
    expect(JSON.stringify(payload)).not.toMatch(
      /@|medId|offerId|patientPreference|foundayo|sema|tirz/i,
    );
    expect(options).toEqual({ idempotencyKey: "legacyrx-order-checkout:" + orderId });
  }
});

function monthlyCheckout() {
  const { offerId } = catalog.initialOffers.find((o) => o.product === "foundayo-tablet")!;
  const med = "branded" as const;
  const email = "verified@example.test";
  vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "test");
  const offer = brandedProviderOffer.parse(belugaCheckoutOffer("test", med, "1", offerId));
  const expectedAmount = 29900;
  const reserved = {
    ...row,
    checkout_offer: offer,
    amount_cents: expectedAmount,
    orders: { ...row.orders, medication: med },
  };
  mockOrderPayment(reserved);
  mock.contact.mockResolvedValue({
    firstName: "Sample",
    lastName: "Person",
    phone: "2025550101",
    email,
    state: "District of Columbia",
    dateOfBirth: "1990-01-01",
  });
  mock.create.mockResolvedValue({ ...session, amount_total: expectedAmount });
  mock.retrieve.mockResolvedValue({ ...session, amount_total: expectedAmount });
  return {
    input: {
      userId,
      email,
      med,
      plan: "1",
      resultPath: "/checkout/result",
      review: reviewFor(expectedAmount),
      branded: offer,
    },
    reserved: { ...reserved, ...reserved.orders },
  };
}

it("saves the disclosed fee before creating a branded session without adding it to the charge", async () => {
  const { input, reserved } = monthlyCheckout();
  mockOrderPayment({ ...reserved, ...noReceipt });
  mock.rpc.mockResolvedValueOnce({ data: orderId }).mockResolvedValueOnce({ data: true });
  await expect(startStripeOrderCheckout(account, input)).resolves.toBe(session.url);
  expect(mock.rpc).toHaveBeenNthCalledWith(2, "accept_checkout_refund_policy", {
    p_order_id: orderId,
    p_mode: "test",
    p_account_id: accountId,
    p_amount_cents: 29900,
    p_version: refundPolicyVersion,
    p_consultation_fee_cents: 4900,
  });
  expect(mock.rpc.mock.invocationCallOrder[1]).toBeLessThan(
    mock.create.mock.invocationCallOrder[0]!,
  );
  expect(mock.create.mock.calls[0]![0].line_items).toEqual([
    expect.objectContaining({
      quantity: 1,
      price_data: expect.objectContaining({ unit_amount: 29900 }),
    }),
  ]);
});

it.each([{ data: false }, { data: null }, { data: true, error: new Error("database") }])(
  "keeps payment closed if the acknowledgement could not be saved (%j)",
  async (response) => {
    const { input, reserved } = monthlyCheckout();
    mockOrderPayment({ ...reserved, ...noReceipt });
    mock.rpc.mockResolvedValueOnce({ data: orderId }).mockResolvedValueOnce(response);
    await expect(startStripeOrderCheckout(account, input)).rejects.toThrow(/policy/);
    expect(mock.create).not.toHaveBeenCalled();
  },
);

it("never uses resume to bypass a missing, partial or outdated receipt", async () => {
  const { reserved, input } = monthlyCheckout();
  for (const receipt of [
    noReceipt,
    { refund_policy_accepted_at: null },
    { refund_policy_version: "old" },
    { consultation_fee_cents: 5000 },
  ]) {
    for (const stripe_session_id of [null, session.id]) {
      const pending = { ...reserved, ...receipt, stripe_session_id };
      await expect(openStripeOrderCheckout(account, pending)).rejects.toThrow();
      await expect(
        openStripeOrderCheckout(account, pending, input.email, reviewFor(34900)),
      ).rejects.toThrow();
    }
  }
  expect(mock.rpc).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.retrieve).not.toHaveBeenCalled();
});

it("requires a valid review on retry after a reservation was saved without a Session", async () => {
  const { reserved, input } = monthlyCheckout();
  const pending = { ...reserved, ...noReceipt };
  const review = reviewFor(reserved.amount_cents);
  for (const invalid of [
    { ...review, accepted: false },
    { ...review, version: "old" },
  ]) {
    await expect(
      openStripeOrderCheckout(account, pending, input.email, invalid as CheckoutReview),
    ).rejects.toThrow();
  }
  expect(mock.rpc).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
  mock.rpc.mockResolvedValueOnce({ data: true });
  await expect(openStripeOrderCheckout(account, pending, input.email, review)).resolves.toBe(
    session.url,
  );
  expect(mock.rpc).toHaveBeenNthCalledWith(
    1,
    "accept_checkout_refund_policy",
    expect.objectContaining({
      p_order_id: orderId,
      p_amount_cents: reserved.amount_cents,
      p_consultation_fee_cents: 4900,
    }),
  );
  expect(mock.create).toHaveBeenCalledTimes(1);
});

it("only records an explicit review for an open, matching pre-policy session", async () => {
  const { reserved, input } = monthlyCheckout();
  const pending = { ...reserved, ...noReceipt, stripe_session_id: session.id };
  const resume = () =>
    openStripeOrderCheckout(account, pending, input.email, reviewFor(reserved.amount_cents));
  mock.retrieve.mockResolvedValueOnce({
    ...session,
    amount_total: reserved.amount_cents,
    status: "complete",
  });
  await expect(resume()).resolves.toContain("/checkout/result");
  mock.retrieve.mockResolvedValueOnce({ ...session, amount_total: 1 });
  await expect(resume()).rejects.toThrow(/match/);
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.rpc.mockResolvedValueOnce({ data: false });
  await expect(resume()).rejects.toThrow(/policy/);
  mock.rpc.mockResolvedValueOnce({ data: true });
  await expect(resume()).resolves.toBe(session.url);
  expect(mock.rpc).toHaveBeenLastCalledWith(
    "accept_checkout_refund_policy",
    expect.objectContaining({
      p_order_id: orderId,
      p_amount_cents: reserved.amount_cents,
    }),
  );
  expect(mock.create).not.toHaveBeenCalled();
});

it("reuses the original receipt on resume and never stamps older paid orders", async () => {
  const { reserved } = monthlyCheckout();
  await expect(
    openStripeOrderCheckout(account, { ...reserved, stripe_session_id: session.id }),
  ).resolves.toBe(session.url);
  await expect(
    openStripeOrderCheckout(account, { ...payment, ...noReceipt, payment_status: "paid" }),
  ).resolves.toContain("/checkout/result");
  expect(mock.rpc).not.toHaveBeenCalled();
  expect(mock.retrieve).toHaveBeenCalledTimes(1);
});

it("quotes the editable monthly price until reservation and then uses the accepted amount", async () => {
  const { input, reserved } = monthlyCheckout();
  const offer = input.branded;
  const quote = () =>
    readBrandedCheckoutQuote({
      med: input.med,
      email: input.email,
      mode: account.mode,
      userId,
      offer,
    });
  const productName = "Foundayo tablet 0.8 mg";
  const offerKey = checkoutOfferKey(offer);
  const current = { product: "Foundayo tablet", strength: "0.8 mg", amount_cents: 29900 };
  const single = vi.fn(async () => ({ data: current, error: null }));
  const prices = { select: () => prices, eq: () => prices, single };
  let existing = false;
  const reservations = {
    select: () => reservations,
    eq: () => reservations,
    maybeSingle: async () => ({
      data: existing
        ? { ...reserved, orders: { ...reserved.orders, product_name: productName } }
        : null,
      error: null,
    }),
  };
  mock.from.mockImplementation((table) =>
    table === "stripe_order_checkout" ? reservations : prices,
  );
  await expect(quote()).resolves.toEqual({ amountCents: 29900, productName, offerKey });
  current.amount_cents = 30900;
  await expect(quote()).resolves.toEqual({ amountCents: 30900, productName, offerKey });
  existing = true;
  await expect(quote()).resolves.toEqual({ amountCents: 29900, productName, offerKey });
  expect(single).toHaveBeenCalledTimes(2);
  reserved.orders.user_id = "another-user";
  await expect(quote()).rejects.toThrow(/selected plan or account/);
});

it("creates a monthly Checkout Session without a legacy plan and sends Stripe only the accepted amount", async () => {
  const { input } = monthlyCheckout();
  await expect(startStripeOrderCheckout(account, input)).resolves.toBe(session.url);
  expect(mock.rpc).toHaveBeenCalledWith(
    "reserve_branded_stripe_checkout",
    expect.objectContaining({
      p_med: "branded",
      p_price_id: "foundayo-tablet-0.8",
      p_expected_amount_cents: 29900,
      p_offer: input.branded,
    }),
  );
  expect(mock.contact).toHaveBeenCalledWith("branded", input.email, {
    mode: "test",
    offerId: input.branded.offerId,
  });
  expect(input.branded.states).toContain("DC");
  expect(input.branded.pharmacyId).toBe("271328");
  const [payload] = mock.create.mock.calls[0];
  expect(payload.line_items[0].price_data.unit_amount).toBe(29900);
  expect(JSON.stringify(payload)).not.toMatch(
    /foundayo|sample|@|branded|synthetic|district of columbia|"states"|"DC"/i,
  );
});

it("rejects a mismatch between the branded quote and reservation before sending anything to Stripe", async () => {
  const { input } = monthlyCheckout();
  await expect(startStripeOrderCheckout(account, { ...input, plan: "3" })).rejects.toThrow();
  expect(mock.rpc).not.toHaveBeenCalled();
  await expect(
    startStripeOrderCheckout(account, {
      ...input,
      review: reviewFor(34900),
    }),
  ).rejects.toThrow();
  await expect(
    startStripeOrderCheckout(account, {
      ...input,
      branded: { ...input.branded, pharmacyId: "other" },
    }),
  ).rejects.toThrow();
  expect(mock.create).not.toHaveBeenCalled();
});

it("revalidates the original assessment and coverage on resume before creating a missing Session", async () => {
  const foundayo = catalog.initialOffers.find((o) => o.product === "foundayo-tablet")!;
  vi.spyOn(catalog, "initialOffer").mockReturnValue({ ...foundayo, states: ["DC"] });
  const { reserved, input } = monthlyCheckout();
  const resume = () => openStripeOrderCheckout(account, reserved, input.email);
  mock.assessmentKey.mockResolvedValueOnce("another assessment");
  await expect(resume()).rejects.toThrow(/assessment/);
  mock.contact.mockResolvedValueOnce({
    firstName: "Sample",
    lastName: "Person",
    phone: "2025550101",
    email: input.email,
    state: "Florida",
    dateOfBirth: "1990-01-01",
  });
  await expect(resume()).rejects.toThrow(/unavailable in your state/);
  await expect(
    openStripeOrderCheckout(account, { ...reserved, checkout_offer: null }, input.email),
  ).rejects.toThrow();
  expect(mock.create).not.toHaveBeenCalled();
  await expect(resume()).resolves.toBe(session.url);
  vi.stubEnv("BELUGA_STAGING_API_KEY", "");
  await expect(resume()).rejects.toThrow();
  expect(mock.create).toHaveBeenCalledTimes(1);
});

it.each([null, session.id])(
  "blocks retired and missing offers on pending orders (session %s)",
  async (stripe_session_id) => {
    const { reserved, input } = monthlyCheckout();
    for (const pending of [
      payment,
      { ...reserved, checkout_offer: null },
      { ...reserved, checkout_offer: { ...input.branded, pharmacyId: "other" } },
    ]) {
      await expect(
        openStripeOrderCheckout(account, { ...pending, stripe_session_id }, input.email),
      ).rejects.toThrow();
    }
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.retrieve).not.toHaveBeenCalled();
  },
);

it("does not start a fresh payment for a retired treatment with restricted coverage", async () => {
  const old = {
    states: ["FL"],
    pharmacyId: "synthetic",
    patientPreference: [
      { name: "Legacy", quantity: "1", strength: "1", medId: "older", refills: "0" },
    ],
  };
  await expect(
    openStripeOrderCheckout(account, { ...payment, checkout_offer: old }, "test@example.test"),
  ).rejects.toThrow();
  expect(mock.create).not.toHaveBeenCalled();
});

it("retries uncertain creates with identical parameters and never replaces a known Checkout Session", async () => {
  const { reserved, input } = monthlyCheckout();
  mock.create.mockRejectedValueOnce(new Error("timeout"));
  await expect(openStripeOrderCheckout(account, reserved, input.email)).rejects.toThrow("timeout");
  await openStripeOrderCheckout(account, reserved, input.email);
  expect(mock.create.mock.calls[0]).toEqual(mock.create.mock.calls[1]);
  const bound = { ...reserved, stripe_session_id: session.id };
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

function manualPayment(livemode = false) {
  mockOrderPayment({
    ...row,
    payment_status: "paid",
    orders: { ...row.orders, stripe_payment_intent_id: "pi_captured" },
  });
  const intent = {
    id: "pi_captured",
    livemode,
    amount: session.amount_total,
    amount_received: session.amount_total,
    currency: "usd",
    status: "succeeded",
    latest_charge: {
      livemode,
      currency: "usd",
      status: "succeeded",
      captured: true,
      disputed: false,
      amount_refunded: 0,
      refunded: false,
      amount_captured: session.amount_total,
      payment_intent: "pi_captured",
    },
  };
  mock.readIntent.mockResolvedValue(intent);
  return intent;
}

it.each([true, false])(
  "reconciles a timed-out Sandbox refund when a receipt exists: %s",
  async (found) => {
    manualPayment();
    mock.rpc.mockResolvedValueOnce({
      data: { createdAt: new Date().toISOString(), paymentIntent: "pi_captured", refundId: null },
    });
    mock.refund.mockRejectedValueOnce(new Error("timeout"));
    mock.listRefunds.mockReturnValue(found ? [sandboxReceipt] : []);

    const refund = refundOrderManually(account, sandboxRequest);
    if (found) {
      await expect(refund).resolves.toBe("succeeded");
      expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
        "claim_admin_refund",
        "save_admin_refund",
      ]);
    } else {
      await expect(refund).rejects.toThrow("Stripe has not confirmed this request");
      expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual(["claim_admin_refund"]);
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
  await expect(loadAdminRefundPayment(orderId, accountId, "test")).resolves.toMatchObject({
    canResumeEarlierFullRefund: false,
  });

  const requested = {
    ...paid,
    refund_requested_at: new Date().toISOString(),
    refund_status: "pending",
  };
  mockOrderPayment(requested);
  await expect(loadAdminRefundPayment(orderId, accountId, "test")).resolves.toMatchObject({
    canResumeEarlierFullRefund: true,
  });
  for (const order of [
    { ...requested, stripe_account_id: "acct_other" },
    { ...requested, refund_status: "failed" },
  ]) {
    mockOrderPayment(order);
    await expect(loadAdminRefundPayment(orderId, accountId, "test")).resolves.toMatchObject({
      canResumeEarlierFullRefund: false,
    });
  }
});

it("closes a reviewed Sandbox request only after checking for its matching Stripe refund", async () => {
  useReviewedSandboxRequest();
  mock.listRefunds.mockReturnValue([
    { ...sandboxReceipt, metadata: { ...sandboxReceipt.metadata, refund_request_id: "other" } },
  ]);

  await expect(closeReviewedRefund(account, sandboxRequest)).resolves.toBe("closed");
  expect(mock.listRefunds).toHaveBeenCalledExactlyOnceWith({ payment_intent: "pi_captured" });
  expect(mock.rpc).toHaveBeenLastCalledWith("close_admin_refund", {
    p_mode: "test",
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

  await expect(closeReviewedRefund(account, sandboxRequest)).resolves.toBe("succeeded");
  expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
    "admin_refund_payment",
    "save_admin_refund",
  ]);
  expect(mock.rpc).toHaveBeenLastCalledWith(
    "save_admin_refund",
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
  await expect(closeReviewedRefund(account, sandboxRequest)).rejects.toThrow("eligible");
  expect(mock.listRefunds).not.toHaveBeenCalled();

  useReviewedSandboxRequest();
  mock.listRefunds.mockImplementation(() => {
    throw new Error("lookup unavailable");
  });
  await expect(closeReviewedRefund(account, sandboxRequest)).rejects.toThrow("lookup unavailable");
  expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
    "admin_refund_payment",
    "admin_refund_payment",
  ]);
  expect(mock.refund).not.toHaveBeenCalled();
});

it("rejects manual refunds on a mismatched mode, uncollected funds or a lower provider balance", async () => {
  const intent = manualPayment();
  mock.readIntent
    .mockResolvedValueOnce({ ...intent, livemode: true })
    .mockResolvedValueOnce({ ...intent, status: "requires_capture", amount_received: 0 })
    .mockResolvedValueOnce({
      ...intent,
      latest_charge: { ...intent.latest_charge, amount_refunded: 1 },
    });
  mock.listRefunds.mockReturnValue([]);
  for (let i = 0; i < 3; i++)
    await expect(refundOrderManually(account, sandboxRequest)).rejects.toThrow();
  expect(mock.rpc).not.toHaveBeenCalled();
  expect(mock.refund).not.toHaveBeenCalled();
});

it.each([500, session.amount_total])(
  "uses the activated live account for a manual %i cent refund",
  async (amountCents) => {
    vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
    vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "synthetic");
    vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
    vi.stubEnv("BELUGA_WEBHOOK_SECRET", "x".repeat(32));
    const live = { ...account, mode: "live" as const };
    manualPayment(true);
    mock.rpc.mockResolvedValueOnce({ data: false });
    await expect(refundOrderManually(live, sandboxRequest)).rejects.toThrow("unavailable");
    expect(mock.readIntent).not.toHaveBeenCalled();
    mock.rpc.mockImplementation(async (name: string) => ({
      data:
        name === "refund_actions_enabled"
          ? true
          : name === "claim_admin_refund"
            ? { createdAt: new Date().toISOString(), paymentIntent: "pi_captured", refundId: null }
            : null,
    }));
    mock.refund.mockResolvedValue({ ...sandboxReceipt, amount: amountCents });
    expect(await refundOrderManually(live, { ...sandboxRequest, amountCents })).toBe("succeeded");
    expect(mock.refund).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ amount: amountCents, payment_intent: "pi_captured" }),
      { idempotencyKey: "legacyrx-admin-refund:" + sandboxRequest.requestId },
    );
    expect(mock.rpc).toHaveBeenLastCalledWith(
      "save_admin_refund",
      expect.objectContaining({
        p_mode: "live",
        p_account_id: accountId,
        p_amount_cents: amountCents,
      }),
    );
  },
);

it("recovers a manual refund when the Stripe balance changed before the response was recorded", async () => {
  const intent = manualPayment();
  mock.readIntent.mockResolvedValue({
    ...intent,
    latest_charge: { ...intent.latest_charge, amount_refunded: 500 },
  });
  mock.listRefunds.mockReturnValue([sandboxReceipt]);
  expect(await refundOrderManually(account, sandboxRequest)).toBe("succeeded");
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
    "save_admin_refund",
    expect.objectContaining({ p_mode: "test", p_request_id: sandboxRequest.requestId }),
  );
  expect(mock.refund).not.toHaveBeenCalled();
});
