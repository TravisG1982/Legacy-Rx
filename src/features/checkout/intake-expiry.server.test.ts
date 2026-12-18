import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { belugaVisitClient } from "@/integrations/beluga/beluga-api.server";
import { expireIntake } from "./intake-expiry.server";
import type { StripePaymentAccount } from "./stripe-order-checkout.server";

const { rpc, load, check, reconcile } = vi.hoisted(() => ({
  rpc: vi.fn(),
  load: vi.fn(),
  check: vi.fn(),
  reconcile: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc } }));
vi.mock("./stripe-order-checkout.server", () => ({ loadStripeOrderPayment: load }));
vi.mock("./refund-verification.server", () => ({ checkRefundPayment: check }));
vi.mock("./cancellation-reconciliation.server", () => ({
  reconcileCancellation: reconcile,
}));

const fetch = vi.fn();
const account: StripePaymentAccount = {
  mode: "test",
  accountId: "acct_sandbox",
  stripe: {} as StripePaymentAccount["stripe"],
};
const order = "59a84c31-e804-4c87-8375-5e3c6c13366e";
const masterId = "legacyrx_" + order;
const paid = {
  order_id: order,
  payment_status: "paid",
  stripe_account_id: account.accountId,
  stripe_payment_intent_id: "pi_test",
  amount_cents: 29900,
};
const open = {
  status: 200,
  masterId,
  visitStatus: "holding",
  resolvedStatus: "open",
  data: { rxHistory: [], formObj: { intakeResults: [] } },
};
const submitted = {
  ...open,
  data: {
    formObj: { intakeResults: [{ question: "private-question", answer: "private-answer" }] },
  },
};
const missing = { status: 400, error: "Visit not found" };
const run = () => expireIntake(account, order);
const claim = "claim_intake_expiry";
const save = "save_beluga_cancellation";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("BELUGA_STAGING_API_KEY", "fake");
  load.mockResolvedValue(paid);
  check.mockResolvedValue("verified");
  fetch.mockImplementation(async (_: string, init: RequestInit) =>
    Response.json(init.method === "POST" ? { status: 200, outcome: "canceled" } : open),
  );
  rpc.mockImplementation(async (name, args) => {
    if (name !== claim) return { error: null };
    if (args.p_payment !== "verified") return { data: "payment" };
    if (args.p_visit === "missing") return { data: "unopened" };
    return { data: args.p_visit === "incomplete" ? "cancel" : "unverified" };
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("checks the captured payment then requests fresh evidence from Staging before a single cancellation", async () => {
  await run();
  expect(check.mock.invocationCallOrder[0]).toBeLessThan(fetch.mock.invocationCallOrder[0]!);
  expect(fetch).toHaveBeenNthCalledWith(
    1,
    "https://api-staging.belugahealth.com/visit/externalFetch/" + masterId,
    expect.objectContaining({ cache: "no-store" }),
  );
  expect(rpc).toHaveBeenNthCalledWith(1, claim, {
    p_mode: "test",
    p_order_id: order,
    p_account_id: account.accountId,
    p_intent: "pi_test",
    p_master_id: masterId,
    p_amount: 29900,
    p_visit: "incomplete",
    p_payment: "verified",
  });
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    "https://api-staging.belugahealth.com/external/cancelVisit",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ masterId }) }),
  );
  expect(rpc).toHaveBeenNthCalledWith(2, save, {
    p_account_id: account.accountId,
    p_mode: "test",
    p_actor_id: null,
    p_order_id: order,
    p_master_id: masterId,
    p_outcome: "canceled",
    p_already_processed: false,
  });
  expect(reconcile).toHaveBeenCalledExactlyOnceWith(account, order);
  expect(rpc.mock.invocationCallOrder[1]).toBeLessThan(reconcile.mock.invocationCallOrder[0]!);
});

it("never posts a cancellation for a verified unopened order", async () => {
  fetch.mockResolvedValueOnce(Response.json(missing, { status: 400 }));
  await run();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    claim,
    expect.objectContaining({ p_visit: "missing" }),
  );
  expect(reconcile).toHaveBeenCalledExactlyOnceWith(account, order);
});

it.each([
  [submitted, "submitted"],
  [{ ...open, masterId: "other" }, "unverified"],
  [{ ...open, data: { rxHistory: [] } }, "unverified"],
  [{ ...open, data: { rxHistory: [], formObj: { intakeResults: [{}] } } }, "unverified"],
  [{ ...open, pharmacyOrders: null }, "unverified"],
  [{ ...open, pharmacyOrders: [{ orderId: "one" }] }, "pharmacy"],
  [{ ...open, data: { ...open.data, rxHistory: [{}] } }, "pharmacy"],
  [{ ...open, visitStatus: "admin" }, "conflict"],
  [{ ...open, resolvedStatus: "closed" }, "conflict"],
  [{ ...open, visitStatus: "resolved", resolvedStatus: "closed" }, "conflict"],
  [{ ...open, visitOutcome: "prescribed" }, "conflict"],
  [{ ...open, visitStatus: "canceled" }, "canceled"],
] as const)("uses only the projected intake evidence for case %#", async (body, expected) => {
  fetch.mockResolvedValueOnce(Response.json(body));
  await run();
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    claim,
    expect.objectContaining({ p_visit: expected }),
  );
  expect(JSON.stringify(rpc.mock.calls)).not.toContain("private-");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(reconcile).not.toHaveBeenCalled();
});

it("checks for a submission even after cancelVisit and distinguishes it from a normal cancellation", async () => {
  const client = belugaVisitClient("test");
  fetch.mockResolvedValueOnce(Response.json({ ...submitted, visitStatus: "canceled" }));
  expect(await client.refundVisitStatus(masterId, "expiry")).toBe("submitted");
  fetch.mockResolvedValueOnce(Response.json({ ...open, visitStatus: "canceled" }));
  expect(await client.refundVisitStatus(masterId, "expiry")).toBe("canceled");
});

it.each(["submitted", "superseded", "conflict", "unavailable"])(
  "does not override a %s decision that arrived during the lookup",
  async (state) => {
    rpc.mockResolvedValueOnce({ data: state });
    await run();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(reconcile).not.toHaveBeenCalled();
  },
);

it("refuses a cancellation when a provider check fails, even with a stale claim", async () => {
  rpc.mockResolvedValue({ data: "cancel" });
  check.mockRejectedValueOnce(new Error("Stripe timeout"));
  await run();
  fetch.mockRejectedValueOnce(new Error("Beluga timeout"));
  await run();
  expect(rpc).toHaveBeenNthCalledWith(
    1,
    claim,
    expect.objectContaining({ p_payment: "unverified" }),
  );
  expect(rpc).toHaveBeenNthCalledWith(2, claim, expect.objectContaining({ p_visit: "unverified" }));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(reconcile).not.toHaveBeenCalled();
});

it("records a lost POST response and switches to reconciliation only", async () => {
  fetch.mockResolvedValueOnce(Response.json(open)).mockRejectedValueOnce(new Error("timeout"));
  await run();
  expect(rpc).toHaveBeenLastCalledWith(save, expect.objectContaining({ p_outcome: "uncertain" }));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(reconcile).toHaveBeenCalledExactlyOnceWith(account, order);
});

it("never refunds an already resolved consultation", async () => {
  fetch
    .mockResolvedValueOnce(Response.json(open))
    .mockResolvedValueOnce(Response.json({ status: 200, outcome: "resolved" }));
  await run();
  expect(rpc).toHaveBeenLastCalledWith(save, expect.objectContaining({ p_outcome: "resolved" }));
  expect(reconcile).toHaveBeenCalledExactlyOnceWith(account, order);
});

it("isolates live, wrong-account and unpaid orders before provider calls", async () => {
  await expect(expireIntake({ ...account, mode: "live" }, order)).rejects.toThrow(/unavailable/);
  load
    .mockResolvedValueOnce({ ...paid, stripe_account_id: "acct_other" })
    .mockResolvedValueOnce({ ...paid, payment_status: "pending" });
  await run();
  await run();
  expect(fetch).not.toHaveBeenCalled();
  expect(check).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
