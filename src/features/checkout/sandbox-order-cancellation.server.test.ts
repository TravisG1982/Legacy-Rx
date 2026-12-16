import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cancelSandboxOrder } from "./sandbox-order-cancellation.server";
import type { StripePaymentAccount } from "./stripe-order-checkout.server";

const { rpc, fetch, refund } = vi.hoisted(() => ({
  rpc: vi.fn(),
  fetch: vi.fn(),
  refund: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc } }));
vi.mock("./stripe-order-refunds.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./stripe-order-refunds.server")>()),
  refundStripeOrder: refund,
}));

const account = {
  stripe: {} as StripePaymentAccount["stripe"],
  accountId: "acct_sandbox",
  mode: "test",
} as const;
const input = { orderId: "sandbox-order", actorId: "sandbox-owner" };
const success = { status: 200, outcome: "canceled" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic-staging-key");
  vi.stubGlobal("fetch", fetch);
  rpc.mockResolvedValueOnce({
    data: { state: "claimed", masterId: "synthetic_visit" },
    error: null,
  });
  rpc.mockResolvedValueOnce({ error: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("stores a fresh confirmed cancellation before attempting the refund and resumes it without a second Beluga request", async () => {
  fetch.mockResolvedValueOnce(Response.json(success));
  refund.mockRejectedValueOnce(new Error("Stripe response lost"));
  await expect(cancelSandboxOrder(account, input)).rejects.toThrow("Stripe response lost");
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "https://api-staging.belugahealth.com/external/cancelVisit",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ masterId: "synthetic_visit" }),
    }),
  );
  expect(rpc).toHaveBeenNthCalledWith(
    2,
    "save_sandbox_beluga_cancellation",
    expect.objectContaining({ p_outcome: "canceled" }),
  );
  expect(rpc.mock.invocationCallOrder[1]).toBeLessThan(refund.mock.invocationCallOrder[0]!);
  vi.stubEnv("BELUGA_STAGING_API_KEY", "");
  rpc.mockResolvedValueOnce({ data: { state: "canceled" }, error: null });
  refund.mockResolvedValueOnce("succeeded");
  await expect(cancelSandboxOrder(account, input)).resolves.toEqual({
    outcome: "canceled",
    refund: "succeeded",
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenLastCalledWith(
    "claim_sandbox_beluga_cancellation",
    expect.objectContaining({ p_can_start: false }),
  );
  expect(refund).toHaveBeenLastCalledWith(account, input.orderId);
});

it.each([
  { body: { status: 200, outcome: "resolved" }, http: 200, expected: "resolved" },
  { body: { ...success, alreadyProcessed: true }, http: 200, expected: "uncertain" },
  { body: { ...success, status: 400 }, http: 200, expected: "uncertain" },
  { body: success, http: 503, expected: "uncertain" },
])(
  "does not refund when Beluga's response requires review ($expected, HTTP $http)",
  async ({ body, http, expected }) => {
    fetch.mockResolvedValueOnce(Response.json(body, { status: http }));
    await expect(cancelSandboxOrder(account, input)).resolves.toEqual({ outcome: expected });
    expect(refund).not.toHaveBeenCalled();
  },
);

it("stops after a Beluga timeout and only reads the existing attempt when retried", async () => {
  fetch.mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));
  await expect(cancelSandboxOrder(account, input)).resolves.toEqual({ outcome: "uncertain" });
  rpc.mockResolvedValueOnce({ data: { state: "uncertain" }, error: null });
  await expect(cancelSandboxOrder(account, input)).resolves.toEqual({ outcome: "uncertain" });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(refund).not.toHaveBeenCalled();
});

it("rejects a live account before touching the database or either provider", async () => {
  await expect(cancelSandboxOrder({ ...account, mode: "live" }, input)).rejects.toThrow(
    /unavailable/,
  );
  expect(rpc).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(refund).not.toHaveBeenCalled();
});
