import { expect, it, vi } from "vitest";
import { runWithStartContext } from "@tanstack/start-storage-context";
import { hashToken } from "./stripe-test.server";

const maybeSingle = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }) },
}));

// @ts-expect-error Vite's generated server-function module has no TypeScript declaration.
import { getStripeTestOrderStatus_createServerFn_handler as handler } from "./stripe-test-checkout.functions.ts?tss-serverfn-split";

it("keeps historical test receipts readable by their original token", async () => {
  const orderId = "00000000-0000-0000-0000-000000000001";
  const token = "a".repeat(64);
  maybeSingle.mockResolvedValue({
    data: {
      order_number: "LRXT-1",
      status: "paid",
      amount_cents: 100,
      access_token_hash: hashToken(token),
    },
    error: null,
  });
  const call = (value: string) =>
    runWithStartContext(
      { contextAfterGlobalMiddlewares: {}, request: new Request("http://localhost") } as never,
      () => handler({ data: { orderId, token: value } }),
    );
  expect((await call(token)).result).toEqual({
    orderNumber: "LRXT-1",
    status: "paid",
    amountCents: 100,
  });
  expect((await call("b".repeat(64))).error?.message).toBe("This order is not available.");
});
