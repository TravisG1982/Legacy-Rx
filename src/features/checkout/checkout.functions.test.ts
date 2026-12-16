import { runWithStartContext } from "@tanstack/start-storage-context";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  authorization: vi.fn<() => string | null>(),
  begin: vi.fn(),
  getPayment: vi.fn(),
  visit: vi.fn(),
  getProgress: vi.fn(),
  contact: vi.fn(),
  mode: vi.fn<() => "test" | "live">(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { auth: { getUser: mocks.getUser } },
}));
vi.mock("@tanstack/react-start/server", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start/server")>()),
  setResponseHeader: vi.fn(),
  getRequest: () => ({ headers: { get: mocks.authorization } }),
}));
vi.mock("./stripe-checkout-config.server", () => ({
  stripeCheckoutMode: mocks.mode,
  activeStripeCheckout: (mode: string) => ({ mode }),
}));
vi.mock("./stripe-order-checkout.server", () => ({
  startStripeOrderCheckout: mocks.begin,
  loadCheckoutForViewer: mocks.getPayment,
  loadStripeCheckoutProgress: mocks.getProgress,
}));
vi.mock("@/integrations/beluga/beluga-visits.server", () => ({ continueBelugaOrderVisit: mocks.visit }));
vi.mock("@/features/assessment/assessment.server", () => ({ completedBelugaContact: mocks.contact }));

// @ts-expect-error Vite's server-function module has no declaration.
import * as handlers from "./checkout.functions.ts?tss-serverfn-split";

const orderId = "08c023a5-852b-4f22-b42e-fa5f19f081ec";
const email = "sandbox@example.test";
const formLink = "https://forms.example.test/intake?id=one&key=two";
const request = (callback: () => unknown) =>
  runWithStartContext(
    { contextAfterGlobalMiddlewares: {}, request: new Request("http://localhost") } as never,
    callback,
  ) as Promise<{ result?: unknown; error?: unknown }>;
const start = () =>
  request(() =>
    handlers.startCheckout_createServerFn_handler({ data: { med: "sema", plan: "3", email } }),
  );
const intake = () =>
  request(() => handlers.openCheckoutIntake_createServerFn_handler({ data: { orderId } }));
const read = () =>
  request(() => handlers.readCheckout_createServerFn_handler({ data: { orderId } }));
const offer = {
  pharmacyId: "synthetic",
  patientPreference: [
    { name: "Synthetic", strength: "N/A", quantity: "1", refills: "0", medId: "synthetic" },
  ],
};
const catalog = (mode: "test" | "live") =>
  JSON.stringify({ mode, offers: { sema: { "3": offer } } });
const payment = {
  order_id: orderId,
  payment_status: "paid",
  medication: "sema",
  plan_id: "3",
  email,
};
const paidProgress = {
  payment_status: "paid",
  refund_status: null,
  refund_failed: false,
  refunded_amount_cents: 0,
  cancellation_requested: false,
};

beforeAll(async () => {
  await import("./beluga-checkout.server");
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorization.mockReturnValue("Bearer synthetic");
  mocks.mode.mockReturnValue("test");
  mocks.getUser.mockResolvedValue({
    data: { user: { id: "owner", email, email_confirmed_at: "2026-12-01" } },
  });
  mocks.getPayment.mockResolvedValue(payment);
  mocks.getProgress.mockResolvedValue(paidProgress);
  mocks.begin.mockResolvedValue("https://checkout.stripe.com/example");
  mocks.contact.mockResolvedValue({
    firstName: "Synthetic",
    lastName: "Tester",
    dateOfBirth: "1990-01-01",
    state: "Florida",
    phone: "2025550101",
    email,
  });
  vi.stubEnv("STRIPE_TEST_ALLOWED_EMAIL", email);
  vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic-test-key");
  vi.stubEnv("BELUGA_CHECKOUT_CATALOG", catalog("test"));
});
afterEach(() => vi.unstubAllEnvs());

it("requires a verified Sandbox account and validates the configured intake before payment", async () => {
  mocks.getUser.mockResolvedValueOnce({ data: { user: { id: "owner", email } } });
  expect((await start()).error).toBeTruthy();
  mocks.contact.mockRejectedValueOnce(new Error("expired assessment"));
  expect((await start()).error).toBeTruthy();
  expect(mocks.begin).not.toHaveBeenCalled();
  expect((await start()).result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenCalledWith(
    { mode: "test" },
    expect.objectContaining({ userId: "owner", email }),
  );
});

it("uses the same checkout in live mode only with a live catalog and receiver", async () => {
  mocks.mode.mockReturnValue("live");
  vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "synthetic-live-key");
  vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
  vi.stubEnv("BELUGA_WEBHOOK_SECRET", "synthetic-webhook-secret-for-tests");
  vi.stubEnv("STRIPE_TEST_ALLOWED_EMAIL", "other@example.test");
  expect((await start()).error).toBeTruthy();
  expect(mocks.begin).not.toHaveBeenCalled();
  vi.stubEnv("BELUGA_CHECKOUT_CATALOG", catalog("live"));
  expect((await start()).result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenCalledWith({ mode: "live" }, expect.any(Object));
  mocks.authorization.mockReturnValue(null);
  expect((await start()).result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenLastCalledWith(
    { mode: "live" },
    expect.objectContaining({ userId: null, email }),
  );
});

it("requires an owned paid order and returns the full form link", async () => {
  mocks.getPayment.mockRejectedValueOnce(new Error("not owned"));
  expect((await intake()).error).toBeTruthy();
  mocks.getPayment.mockResolvedValueOnce({ ...payment, payment_status: "pending" });
  expect((await intake()).error).toBeTruthy();
  mocks.getPayment.mockResolvedValueOnce({ ...payment, refund_requested_at: "now" });
  expect((await intake()).error).toBeTruthy();
  expect(mocks.visit).not.toHaveBeenCalled();
  expect(mocks.getProgress).not.toHaveBeenCalled();
  mocks.visit.mockImplementation(async (_order, _mode, loadContact) => {
    expect(await loadContact()).toMatchObject({ dateOfBirth: "1990-01-01", ...offer });
    return { status: "created", formLink };
  });
  expect((await intake()).result).toEqual({ state: "ready", url: formLink });
  expect(mocks.getPayment).toHaveBeenLastCalledWith(orderId, "test", { id: "owner", email });
  expect(mocks.visit).toHaveBeenCalledWith(orderId, "test", expect.any(Function));
});

it("keeps a paid order visible but withholds its intake link after a cancellation request", async () => {
  mocks.getProgress.mockResolvedValue({ ...paidProgress, cancellation_requested: true });
  expect((await read()).result).toMatchObject({
    status: "paid",
    cancellationRequested: true,
    canContinueIntake: false,
  });
  expect((await intake()).result).toEqual({ state: "cancellation_requested" });
  expect(mocks.getProgress).toHaveBeenCalledTimes(2);
  expect(mocks.getProgress).toHaveBeenLastCalledWith(orderId, "test");
  expect(mocks.visit).not.toHaveBeenCalled();
});

it("withholds the Sandbox refund shortcut while the staff cancellation requires review", async () => {
  mocks.getProgress.mockResolvedValue({
    ...paidProgress,
    cancellation_requested: true,
    cancellation_review_required: true,
  });
  expect((await read()).result).toMatchObject({
    status: "paid",
    cancellationRequested: true,
    sandboxFullRefundAvailable: false,
  });
});

it("reports a failed attempt alongside a confirmed partial refund and removes the full Sandbox refund action", async () => {
  expect((await read()).result).toMatchObject({ sandboxFullRefundAvailable: true });
  mocks.getProgress.mockResolvedValue({
    ...paidProgress,
    refund_status: "succeeded",
    refund_failed: true,
    refunded_amount_cents: 500,
  });
  expect((await read()).result).toMatchObject({
    status: "paid",
    refundStatus: "succeeded",
    refundFailed: true,
    refundedAmountCents: 500,
    sandboxFullRefundAvailable: false,
    canContinueIntake: true,
  });

  // A ledger update between the payment lookup and progress lookup should win.
  mocks.getProgress.mockResolvedValue({
    ...paidProgress,
    payment_status: "refunded",
    refund_status: "succeeded",
    refunded_amount_cents: 19900,
  });
  expect((await read()).result).toMatchObject({ status: "refunded", canContinueIntake: false });
});

it("blocks intake during an active staff refund and preserves the existing full refund retry", async () => {
  mocks.getProgress.mockResolvedValue({ ...paidProgress, refund_status: "pending" });
  expect((await read()).result).toMatchObject({
    refundStatus: "pending",
    sandboxFullRefundAvailable: false,
    canContinueIntake: false,
  });
  expect((await intake()).result).toEqual({ state: "review" });
  expect(mocks.visit).not.toHaveBeenCalled();

  mocks.getPayment.mockResolvedValue({ ...payment, refund_requested_at: "now" });
  expect((await read()).result).toMatchObject({ sandboxFullRefundAvailable: true });
  mocks.getPayment.mockResolvedValue({
    ...payment,
    refund_requested_at: "now",
    refund_status: "failed",
  });
  expect((await read()).result).toMatchObject({ sandboxFullRefundAvailable: false });
});

it("returns to the same intake after assessment expiry or an ambiguous Beluga reply", async () => {
  mocks.contact.mockRejectedValueOnce(new Error("expired assessment"));
  mocks.visit.mockImplementationOnce(async (_order, _mode, loadContact) => loadContact());
  expect((await intake()).result).toEqual({ state: "assessment_required", med: "sema" });
  mocks.visit.mockResolvedValueOnce({ status: "uncertain", formLink: null });
  expect((await intake()).result).toEqual({ state: "pending" });
  mocks.visit.mockResolvedValueOnce({ status: "created", formLink: null });
  expect((await intake()).result).toEqual({ state: "review" });
  expect(mocks.begin).not.toHaveBeenCalled();
});
