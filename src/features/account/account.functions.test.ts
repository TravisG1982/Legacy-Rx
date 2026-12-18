import { beforeEach, describe, expect, it, vi } from "vitest";
import { runWithStartContext } from "@tanstack/start-storage-context";

const mocks = vi.hoisted(() => ({
  tables: [] as string[],
  columns: "",
  rows: [] as Record<string, unknown>[],
  bookingIds: vi.fn(),
  bookingRows: vi.fn(),
  adminRole: null as "owner" | "staff" | null,
  adminRoleError: false,
  adminRoleFilter: vi.fn(),
  signedIn: true,
  accountFilter: vi.fn(),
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
vi.mock("@/features/checkout/stripe-checkout-config.server", () => ({
  activeStripeCheckout: mocks.stripeAccount,
}));
vi.mock("@/integrations/supabase/client.server", () => {
  const q: Record<string, unknown> = {};
  for (const m of ["eq", "ilike", "neq", "order"]) q[m] = () => q;
  q["or"] = (criteria: string) => {
    mocks.accountFilter(criteria);
    return q;
  };
  q["select"] = (cols: string) => {
    mocks.columns = cols;
    return q;
  };
  q["limit"] = async () => ({ data: mocks.rows, error: null });
  return {
    supabaseAdmin: {
      from: (t: string) => {
        mocks.tables.push(t);
        if (t === "beluga_visits") {
          const query = {
            select: () => query,
            in: (field: string, ids: string[]) => {
              if (field !== "order_id") return query;
              mocks.bookingIds(field, ids);
              return mocks.bookingRows();
            },
            eq: () => query,
          };
          return query;
        }
        if (t === "admin_roles") {
          return {
            select: () => ({
              eq: (column: string, value: string) => {
                mocks.adminRoleFilter(column, value);
                return {
                  maybeSingle: async () => ({
                    data: mocks.adminRole ? { role: mocks.adminRole } : null,
                    error: mocks.adminRoleError ? new Error("Role lookup failed") : null,
                  }),
                };
              },
            }),
          };
        }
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

function callAccountFunction(
  name: "getMyAccount" | "getMyAccountAccess" | "getMyOrders" = "getMyAccount",
) {
  return runWithStartContext(
    {
      contextAfterGlobalMiddlewares: { userId: "user-1" },
      request: new Request("http://localhost"),
    } as never,
    () => fns[`${name}_createServerFn_handler`]({ data: undefined, context: { userId: "user-1" } }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tables.length = 0;
  mocks.signedIn = true;
  mocks.bookingRows.mockResolvedValue({ data: [], error: null });
  mocks.adminRole = null;
  mocks.adminRoleError = false;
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

describe("account route data (synthetic)", () => {
  it("loads the header role without touching orders or claiming guest records", async () => {
    mocks.adminRole = "staff";
    const { result } = await callAccountFunction("getMyAccountAccess");
    expect(result).toEqual({ userId: "user-1", hasAdminRole: true });
    expect(mocks.tables).toEqual(["admin_roles"]);
    expect(mocks.verifiedAccountEmail).not.toHaveBeenCalled();
    expect(mocks.setResponseHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
  });

  it("loads verified orders without looking up the header role", async () => {
    const { result } = await callAccountFunction("getMyOrders");
    expect(result.userId).toBe("user-1");
    expect(result.orders.map((order: { order_number: string }) => order.order_number)).toEqual([
      "LRX-1",
      "LRX-3",
    ]);
    expect(mocks.tables).toEqual(["order_fulfillment_overviews", "beluga_visits"]);
    expect(mocks.verifiedAccountEmail).toHaveBeenCalledWith("user-1");
    expect(mocks.setResponseHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
  });
});

describe("account data (synthetic)", () => {
  it("returns only the verified email's orders and no subscription or billing data", async () => {
    const out = await callAccountFunction();
    expect(out.result).toEqual({
      email: "verified@example.com",
      hasAdminRole: false,
      orders: [
        {
          order_number: "LRX-1",
          status: "paid",
          payment_status: "paid",
          email: "Verified@Example.com",
          checkoutOrderId: orderId,
          receiptOrderId: orderId,
          intakeOrderId: orderId,
          bookingOrderId: null,
        },
        {
          order_number: "LRX-3",
          payment_status: null,
          email: "verified@example.com",
          checkoutOrderId: null,
          receiptOrderId: null,
          intakeOrderId: null,
          bookingOrderId: null,
        },
      ],
    });
    expect(mocks.tables).toEqual(["order_fulfillment_overviews", "beluga_visits", "admin_roles"]);
    expect(mocks.columns).toContain("consultation_completed");
    expect(mocks.columns).not.toMatch(/fuzerx|stripe|payload|master_id/);
  });

  it.each([
    ["pending_payment", "pending", false],
    ["authorized", "authorized", false],
    ["cancelled", "released", false],
    ["paid", "paid", true],
    ["refunded", "refunded", true],
  ])(
    "returns a verified checkout link for %s without reopening a completed form",
    async (status, payment_status, hasReceipt) => {
      mocks.rows[0] = { ...mocks.rows[0], status, payment_status, intake_submitted: true };
      const { result } = await callAccountFunction("getMyOrders");
      expect(mocks.accountFilter).toHaveBeenCalledWith(
        "status.neq.pending_payment,and(environment.eq.stripe_live,payment_status.eq.pending)",
      );
      expect(result.orders[0]).toMatchObject({
        checkoutOrderId: orderId,
        receiptOrderId: hasReceipt ? orderId : null,
        intakeOrderId: null,
      });
      expect(result.orders[1].checkoutOrderId).toBeNull();
    },
  );

  it("offers booking after intake only to the verified patient and never embeds the URL in orders", async () => {
    mocks.rows[0] = { ...mocks.rows[0], intake_submitted: true };
    mocks.rows.push({ ...mocks.rows[0], id: "unrelated", email: "other@example.com" });
    const master = "legacyrx_" + orderId;
    mocks.bookingRows.mockResolvedValue({
      data: [
        {
          order_id: orderId,
          master_id: master,
          environment: "live",
          booking_requirement: "required",
        },
      ],
      error: null,
    });
    const { result } = await callAccountFunction("getMyOrders");
    expect(mocks.bookingIds).toHaveBeenCalledWith("order_id", [orderId]);
    expect(result.orders[0]).toMatchObject({ bookingOrderId: orderId, intakeOrderId: null });
    expect(JSON.stringify(result)).not.toMatch(/booking_requirement|belugahealth|master_id/);
    expect(result.orders[1].bookingOrderId).toBeNull();
  });

  it("keeps a recovered consultation visible when the link is missing after submission", async () => {
    mocks.rows[0] = { ...mocks.rows[0], intake_submitted: true };
    mocks.bookingRows.mockResolvedValue({
      data: [
        {
          order_id: orderId,
          master_id: "legacyrx_" + orderId,
          environment: "live",
          booking_requirement: "check",
        },
      ],
      error: null,
    });
    const { result } = await callAccountFunction("getMyOrders");
    expect(result.orders[0]).toMatchObject({ bookingOrderId: orderId, intakeOrderId: null });
    expect(JSON.stringify(result)).not.toMatch(/booking_requirement|schedule_link|master_id/);
  });

  it.each([
    { consultation_completed: true },
    { prescription_written: true },
    { refund_status: "pending" },
    { full_refund_requested: true },
    { cancellation_requested: true },
  ])("withholds closed booking actions (%o)", async (change) => {
    mocks.rows[0] = { ...mocks.rows[0], ...change };
    const { result } = await callAccountFunction("getMyOrders");
    expect(result.orders[0]).toMatchObject({ bookingOrderId: null, intakeOrderId: null });
    expect(mocks.bookingIds).not.toHaveBeenCalled();
  });

  it.each(["owner", "staff"] as const)("returns the current %s role as a boolean", async (role) => {
    mocks.adminRole = role;
    expect((await callAccountFunction()).result.hasAdminRole).toBe(true);
    expect(mocks.adminRoleFilter).toHaveBeenCalledWith("user_id", "user-1");
  });

  it("keeps orders available and hides the admin link if the role lookup fails", async () => {
    mocks.adminRole = "owner";
    mocks.adminRoleError = true;
    const { result } = await callAccountFunction();
    expect(result.orders).toHaveLength(2);
    expect(result.hasAdminRole).toBe(false);
  });

  it("shows a cancellation request without taking away the payment receipt", async () => {
    mocks.rows[0] = { ...mocks.rows[0], cancellation_requested: true };
    const out = await callAccountFunction();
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
      const out = await callAccountFunction();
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
