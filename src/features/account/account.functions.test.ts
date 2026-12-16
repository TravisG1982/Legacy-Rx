import { beforeEach, describe, expect, it, vi } from "vitest";
import { runWithStartContext } from "@tanstack/start-storage-context";

const mocks = vi.hoisted(() => ({
  tables: [] as string[],
  columns: "",
  rows: [] as Record<string, unknown>[],
  signedIn: true,
  verifiedAccountEmail: vi.fn(),
  loadStripeOrderPayment: vi.fn(),
  stripeAccount: vi.fn(),
  retrieveIntent: vi.fn(),
  setResponseHeader: vi.fn(),
}));

vi.mock("@tanstack/react-start/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start/server")>()),
  setResponseHeader: mocks.setResponseHeader,
}));

vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: {
    options: {
      server: async ({ next }: { next: (o: unknown) => unknown }) => {
        if (!mocks.signedIn) throw new Error("Unauthorized");
        return next({ context: { userId: "user-1" } });
      },
    },
  },
}));
vi.mock("./account-access.server", () => ({
  verifiedAccountEmail: mocks.verifiedAccountEmail,
  sameVerifiedEmail: (stored: string, verified: string) => stored.trim().toLowerCase() === verified,
}));
vi.mock("@/features/checkout/stripe-order-checkout.server", () => ({
  loadStripeOrderPayment: mocks.loadStripeOrderPayment,
}));
vi.mock("@/features/checkout/stripe-checkout-config.server", () => ({ activeStripeCheckout: mocks.stripeAccount }));
vi.mock("@/integrations/supabase/client.server", () => {
  const q: Record<string, unknown> = {};
  for (const m of ["eq", "ilike", "neq", "order"]) q[m] = () => q;
  q["select"] = (cols: string) => {
    mocks.columns = cols;
    return q;
  };
  q["limit"] = async () => ({ data: mocks.rows, error: null });
  return {
    supabaseAdmin: {
      from: (t: string) => {
        mocks.tables.push(t);
        return q;
      },
    },
  };
});

// @ts-expect-error Vite virtual server-function module has no declaration.
import * as fns from "./account.functions.ts?tss-serverfn-split";

const orderId = "69eb9d3b-f1ad-403a-bd98-16a802ad2592";
const payment = {
  email: "Verified@Example.com",
  payment_status: "paid",
  stripe_account_id: "acct_legacyrx",
  stripe_payment_intent_id: "pi_example",
  amount_cents: 15900,
};
const receiptUrl = "https://pay.stripe.com/receipts/payment/fixture";
const intent = {
  livemode: true,
  status: "succeeded",
  amount_received: 15900,
  currency: "usd",
  latest_charge: { receipt_url: receiptUrl },
};

function callReceipt() {
  return runWithStartContext(
    { contextAfterGlobalMiddlewares: {}, request: new Request("http://localhost") } as never,
    () => fns.getMyOrderReceipt_createServerFn_handler({ data: { orderId } }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tables.length = 0;
  mocks.signedIn = true;
  mocks.verifiedAccountEmail.mockResolvedValue("verified@example.com");
  mocks.loadStripeOrderPayment.mockResolvedValue(payment);
  mocks.stripeAccount.mockResolvedValue({
    accountId: "acct_legacyrx",
    stripe: { paymentIntents: { retrieve: mocks.retrieveIntent } },
  });
  mocks.retrieveIntent.mockResolvedValue(intent);
  mocks.rows = [
    {
      id: orderId,
      environment: "stripe_live",
      order_number: "LRX-1",
      status: "paid",
      payment_status: "paid",
      email: "Verified@Example.com",
    },
    { order_number: "LRX-2", status: "paid", email: "other@example.com" },
    {
      id: "fuse-id",
      environment: "fuse_live",
      order_number: "LRX-3",
      payment_status: null,
      email: "verified@example.com",
    },
  ];
});

describe("account data (synthetic)", () => {
  it("returns only the verified email's orders and no subscription or billing data", async () => {
    const out = await runWithStartContext(
      {
        contextAfterGlobalMiddlewares: { userId: "user-1" },
        request: new Request("http://localhost"),
      } as never,
      () =>
        fns.getMyAccount_createServerFn_handler({ data: undefined, context: { userId: "user-1" } }),
    );
    expect(out.result).toEqual({
      email: "verified@example.com",
      orders: [
        {
          order_number: "LRX-1",
          status: "paid",
          payment_status: "paid",
          email: "Verified@Example.com",
          receiptOrderId: orderId,
          intakeOrderId: orderId,
        },
        {
          order_number: "LRX-3",
          payment_status: null,
          email: "verified@example.com",
          receiptOrderId: null,
          intakeOrderId: null,
        },
      ],
    });
    expect(mocks.tables).toEqual(["order_overviews"]);
    expect(mocks.columns).toContain("consultation_completed");
    expect(mocks.columns).not.toMatch(/fuzerx|stripe|payload|master_id/);
  });

  it("shows a cancellation request without taking away the payment receipt", async () => {
    mocks.rows[0] = { ...mocks.rows[0], cancellation_requested: true };
    const out = await runWithStartContext(
      {
        contextAfterGlobalMiddlewares: { userId: "user-1" },
        request: new Request("http://localhost"),
      } as never,
      () =>
        fns.getMyAccount_createServerFn_handler({ data: undefined, context: { userId: "user-1" } }),
    );
    expect(out.result.orders[0]).toMatchObject({
      payment_status: "paid",
      cancellation_requested: true,
      receiptOrderId: orderId,
      intakeOrderId: null,
    });
  });

  it.each([
    { fullRefundRequested: true, refundStatus: "failed", intakeOrderId: null },
    { fullRefundRequested: false, refundStatus: "succeeded", intakeOrderId: orderId },
  ])(
    "respects the full-refund intake lock when requested is $fullRefundRequested",
    async ({ fullRefundRequested, refundStatus, intakeOrderId }) => {
      mocks.rows[0] = {
        ...mocks.rows[0],
        full_refund_requested: fullRefundRequested,
        refund_status: refundStatus,
        refund_failed: true,
      };
      const out = await runWithStartContext(
        {
          contextAfterGlobalMiddlewares: { userId: "user-1" },
          request: new Request("http://localhost"),
        } as never,
        () =>
          fns.getMyAccount_createServerFn_handler({
            data: undefined,
            context: { userId: "user-1" },
          }),
      );
      expect(out.result.orders[0]).toMatchObject({
        refund_failed: true,
        receiptOrderId: orderId,
        intakeOrderId,
      });
      expect(out.result.orders[0]).not.toHaveProperty("full_refund_requested");
    },
  );

  it("no longer exposes a billing portal function", () => {
    expect(fns.createPortalSession_createServerFn_handler).toBeUndefined();
  });

  it.each(["paid", "refunded"])(
    "returns only the receipt URL for a verified %s order",
    async (status) => {
      mocks.loadStripeOrderPayment.mockResolvedValueOnce({ ...payment, payment_status: status });
      const result = await callReceipt();
      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({ url: receiptUrl });
      expect(mocks.setResponseHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
      expect(mocks.verifiedAccountEmail).toHaveBeenCalledWith("user-1");
      expect(mocks.loadStripeOrderPayment).toHaveBeenCalledWith(orderId, "live", "user-1");
      expect(mocks.retrieveIntent).toHaveBeenCalledWith("pi_example", {
        expand: ["latest_charge"],
      });
    },
  );

  it("rejects a signed-out request before looking up the order or contacting Stripe", async () => {
    mocks.signedIn = false;
    expect((await callReceipt()).error).toBeTruthy();
    expect(mocks.loadStripeOrderPayment).not.toHaveBeenCalled();
    expect(mocks.retrieveIntent).not.toHaveBeenCalled();
  });

  it.each([
    { email: "other@example.com" },
    { payment_status: "pending" },
    { stripe_payment_intent_id: null },
    { stripe_account_id: "acct_other" },
  ])("does not fetch a Stripe payment intent when order eligibility fails", async (fields) => {
    mocks.loadStripeOrderPayment.mockResolvedValueOnce({ ...payment, ...fields });
    expect((await callReceipt()).error).toBeTruthy();
    expect(mocks.retrieveIntent).not.toHaveBeenCalled();
  });

  it.each([
    { livemode: false },
    { amount_received: 14900 },
    { latest_charge: { receipt_url: null } },
    { latest_charge: { receipt_url: "https://pay.stripe.com.example.test/receipt" } },
  ])("rejects an invalid Stripe receipt response", async (fields) => {
    mocks.retrieveIntent.mockResolvedValueOnce({ ...intent, ...fields });
    expect((await callReceipt()).error).toBeTruthy();
  });
});
