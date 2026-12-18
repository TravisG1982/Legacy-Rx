import { reconcileReferral } from "./beluga-referred-refund.server";
import { expireIntake } from "./intake-expiry.server";
vi.mock("./intake-expiry.server", () => ({ expireIntake: vi.fn() }));
vi.mock("./beluga-referred-refund.server", () => ({ reconcileReferral: vi.fn() }));
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkCheckoutRefunds } from "./refund-cron.server";

const { rpc, connection, reconcile } = vi.hoisted(() => ({
  rpc: vi.fn(),
  connection: vi.fn(),
  reconcile: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc } }));
vi.mock("./stripe-checkout-config.server", () => ({ stripeWebhookConnection: connection }));
vi.mock("./cancellation-reconciliation.server", () => ({
  reconcileCancellation: reconcile,
}));

const request = (secret = "cron-secret") =>
  new Request("https://example.test/api/cron/checkout-refunds", {
    headers: { authorization: "Bearer " + secret },
  });
const accountId = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "cron-secret");
  vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "test");
  vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic");
  vi.stubEnv("BELUGA_WEBHOOK_SECRET", "x".repeat(32));
  accountId.mockResolvedValue("acct_sandbox");
  connection.mockReturnValue({ mode: "test", stripe: {}, accountId });
  rpc.mockResolvedValue({ data: [] });
});
afterEach(() => vi.unstubAllEnvs());

it("rejects an incorrect or missing cron secret before accessing the queue", async () => {
  expect((await checkCheckoutRefunds(request("wrong"))).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "");
  expect((await checkCheckoutRefunds(request(""))).status).toBe(401);
  expect(connection).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it("skips all external checks and payments outside the Sandbox and Staging pair", async () => {
  connection.mockReturnValueOnce({ mode: "live", accountId });
  await checkCheckoutRefunds(request());
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
  await checkCheckoutRefunds(request());
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "test");
  vi.stubEnv("BELUGA_STAGING_API_KEY", "");
  await checkCheckoutRefunds(request());
  expect(accountId).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
  expect(reconcile).not.toHaveBeenCalled();
});

it("leases only the connected account and tolerates an empty queue", async () => {
  const result = await checkCheckoutRefunds(request());
  expect(result.status).toBe(200);
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  expect(await result.json()).toEqual({ checked: 0, failed: 0 });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("due_checkout_refunds", {
    p_mode: "test",
    p_account_id: "acct_sandbox",
  });
  expect(reconcile).not.toHaveBeenCalled();
});

it("isolates failures within one run and hides order and provider details", async () => {
  rpc.mockResolvedValueOnce({
    data: [
      { order_id: "first", kind: "cancellation" },
      { order_id: "second", kind: "cancellation" },
      { order_id: "third", kind: "referral" },
      { order_id: "fourth", kind: "expiry" },
    ],
  });
  reconcile
    .mockRejectedValueOnce(new Error("sensitive"))
    .mockResolvedValueOnce({ outcome: "pharmacy" });
  const result = await checkCheckoutRefunds(request());
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({ checked: 4, failed: 1 });
  expect(expireIntake).toHaveBeenCalledExactlyOnceWith(
    { mode: "test", stripe: {}, accountId: "acct_sandbox" },
    "fourth",
  );
  expect(reconcileReferral).toHaveBeenCalledExactlyOnceWith(
    { mode: "test", stripe: {}, accountId: "acct_sandbox" },
    "third",
  );
  expect(reconcile).toHaveBeenLastCalledWith(
    { mode: "test", stripe: {}, accountId: "acct_sandbox" },
    "second",
  );
  rpc.mockResolvedValueOnce({ error: "sensitive" });
  const failed = await checkCheckoutRefunds(request());
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toContain("sensitive");
});

it("requires explicit live activation for the connected account even with all live credentials", async () => {
  connection.mockReturnValue({ mode: "live", stripe: {}, accountId });
  accountId.mockResolvedValue("acct_live");
  vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "local-mock-only");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
  rpc.mockResolvedValueOnce({ data: false });
  expect(await (await checkCheckoutRefunds(request())).json()).toEqual({ checked: 0 });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("refund_actions_enabled", {
    p_mode: "live",
    p_account_id: "acct_live",
  });
  rpc.mockResolvedValueOnce({ error: {} });
  expect((await checkCheckoutRefunds(request())).status).toBe(503);
  expect(reconcile).not.toHaveBeenCalled();
  rpc
    .mockResolvedValueOnce({ data: true })
    .mockResolvedValueOnce({ data: [{ kind: "cancellation", order_id: "oid" }] });
  expect(await (await checkCheckoutRefunds(request())).json()).toEqual({ checked: 1, failed: 0 });
  expect(rpc).toHaveBeenLastCalledWith("due_checkout_refunds", {
    p_mode: "live",
    p_account_id: "acct_live",
  });
  expect(reconcile).toHaveBeenCalledExactlyOnceWith(
    { mode: "live", stripe: {}, accountId: "acct_live" },
    "oid",
  );
});
