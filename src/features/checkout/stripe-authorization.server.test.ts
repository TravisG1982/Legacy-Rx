import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reconcileAuthorization } from "./stripe-authorization.server";
import type { StripePaymentAccount } from "./stripe-order-checkout.server";

const { rpc, load, lookup } = vi.hoisted(() => ({ rpc: vi.fn(), load: vi.fn(), lookup: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc } }));
vi.mock("./stripe-order-checkout.server", () => ({ loadStripeOrderPayment: load }));
vi.mock("@/integrations/beluga/beluga-api.server", () => ({
  belugaApiConfigured: () => true,
  belugaVisitClient: () => ({ refundVisitStatus: lookup }),
}));

const retrieve = vi.fn(),
  cancel = vi.fn(),
  refund = vi.fn();
const orderId = "54599fb0-9229-476d-80bf-1f77607fb4c4";
const actor = "f2d888b8-b8ec-4b40-b106-a219db57b06b";
const account = {
  mode: "test",
  accountId: "acct_hold",
  stripe: { paymentIntents: { retrieve, cancel }, refunds: { create: refund } },
} as unknown as StripePaymentAccount;
const hold = {
  id: "pi_hold",
  currency: "usd",
  amount: 19900,
  amount_received: 0,
  amount_capturable: 19900,
  status: "requires_capture",
  livemode: false,
  latest_charge: {
    payment_intent: "pi_hold",
    currency: "usd",
    amount: 19900,
    disputed: false,
    captured: false,
    refunded: false,
    amount_captured: 0,
    amount_refunded: 0,
    status: "succeeded",
    livemode: false,
  },
};
const row = {
  order_id: orderId,
  stripe_account_id: account.accountId,
  stripe_session_id: "cs_test_hold",
  stripe_payment_intent_id: hold.id,
  amount_cents: hold.amount,
  payment_status: "authorized",
};
const released = { ...hold, amount_capturable: 0, status: "canceled" };
const captured = {
  ...hold,
  amount_capturable: 0,
  amount_received: 19900,
  status: "succeeded",
  latest_charge: { ...hold.latest_charge, captured: true, amount_captured: 19900 },
};
const release = () => reconcileAuthorization(account, orderId, actor);
beforeEach(() => {
  vi.resetAllMocks();
  load.mockResolvedValue(row);
  retrieve.mockResolvedValue(hold);
  cancel.mockResolvedValue(released);
  rpc.mockImplementation(async (_, p) => ({
    data: p.p_result === "authorized" ? "release" : p.p_result,
  }));
});
afterEach(() => {
  expect(refund).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
});

it("requires a locked claim, uses a stable release key and records the confirmed state", async () => {
  expect(await release()).toBe("released");
  expect(cancel).toHaveBeenCalledExactlyOnceWith(
    hold.id,
    {},
    { idempotencyKey: "legacyrx-release:" + orderId },
  );
  expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(cancel.mock.invocationCallOrder[0]!);
  expect(rpc).toHaveBeenLastCalledWith("reconcile_checkout_authorization", {
    p_mode: "test",
    p_order_id: orderId,
    p_account_id: account.accountId,
    p_session_id: row.stripe_session_id,
    p_intent: hold.id,
    p_amount: 19900,
    p_actor_id: actor,
    p_unopened: false,
    p_result: "released",
  });
  retrieve.mockResolvedValue(released);
  expect(await release()).toBe("released");
  expect(cancel).toHaveBeenCalledTimes(1);
});
it.each([
  [released, "released"],
  [captured, "paid"],
  [hold, "processing"],
] as const)(
  "reads Stripe after an uncertain cancellation and respects the latest result %#",
  async (latest, outcome) => {
    cancel.mockRejectedValue(new Error("timeout"));
    retrieve.mockResolvedValueOnce(hold).mockResolvedValueOnce(latest);
    expect(await release()).toBe(outcome);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(retrieve).toHaveBeenCalledTimes(2);
  },
);
it.each([
  { amount: 1 },
  { id: "pi_other" },
  { currency: "eur" },
  { amount_capturable: 1 },
  { amount_received: 99 },
  { livemode: true },
  { latest_charge: null },
  { status: "processing" },
  { latest_charge: { ...hold.latest_charge, disputed: true } },
  { latest_charge: { ...hold.latest_charge, payment_intent: "pi_foreign" } },
])("stops on a mismatched, disputed or partially captured intent %#", async (patch) => {
  retrieve.mockResolvedValue({ ...hold, ...patch });
  expect(await release()).toBe("unavailable");
  expect(cancel).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
it.each([
  { payment_status: "paid" },
  { refund_requested_at: "already" },
  { order_id: "foreign" },
  { stripe_account_id: "another" },
  { stripe_payment_intent_id: null },
  { stripe_session_id: null },
])("rejects an invalid order before contacting Stripe %#", async (patch) => {
  load.mockResolvedValue({ ...row, ...patch });
  expect(await release()).toBe("unavailable");
  expect(retrieve).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
});
it("does not release a captured payment or one with another worker already in flight", async () => {
  retrieve.mockResolvedValueOnce(captured);
  expect(await release()).toBe("paid");
  rpc.mockResolvedValueOnce({ data: "processing" });
  expect(await release()).toBe("processing");
  rpc.mockResolvedValueOnce({ error: {} });
  await expect(release()).rejects.toThrow();
  expect(cancel).not.toHaveBeenCalled();
});
it("does not grant intake when the captured amount was already partly refunded", async () => {
  retrieve.mockResolvedValue({
    ...captured,
    latest_charge: { ...captured.latest_charge, amount_refunded: 1000 },
  });
  expect(await release()).toBe("unavailable");
  expect(cancel).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
it("waits for day 14 and checks for a missing visit before initiating automatic release", async () => {
  rpc
    .mockResolvedValueOnce({ data: "authorized" })
    .mockResolvedValueOnce({ data: "verify_intake" })
    .mockResolvedValueOnce({ data: "verify_intake" });
  expect(await reconcileAuthorization(account, orderId)).toBe("authorized");
  expect(lookup).not.toHaveBeenCalled();
  lookup.mockResolvedValueOnce("unverified").mockResolvedValueOnce("missing");
  expect(await reconcileAuthorization(account, orderId)).toBe("unavailable");
  expect(cancel).not.toHaveBeenCalled();
  expect(await reconcileAuthorization(account, orderId)).toBe("released");
  expect(lookup).toHaveBeenCalledWith("legacyrx_" + orderId, "expiry");
  expect(rpc).toHaveBeenCalledWith(
    "reconcile_checkout_authorization",
    expect.objectContaining({ p_actor_id: null, p_unopened: true }),
  );
});
it("stops a live release if activation is withdrawn after the claim", async () => {
  vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
  vi.stubEnv("BELUGA_WEBHOOK_SECRET", "x".repeat(32));
  retrieve.mockResolvedValue({
    ...hold,
    livemode: true,
    latest_charge: { ...hold.latest_charge, livemode: true },
  });
  rpc
    .mockResolvedValueOnce({ data: true })
    .mockResolvedValueOnce({ data: "release" })
    .mockResolvedValueOnce({ data: false });
  await expect(
    reconcileAuthorization({ ...account, mode: "live" }, orderId, actor),
  ).rejects.toThrow("unavailable");
  expect(rpc).toHaveBeenCalledTimes(3);
  expect(cancel).not.toHaveBeenCalled();
});
