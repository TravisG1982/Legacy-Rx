import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const privateAccountResponse = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const { setResponseHeader } = await import("@tanstack/react-start/server");
  setResponseHeader("Cache-Control", "no-store");
  return next();
});

const accountMiddleware = [requireSupabaseAuth, privateAccountResponse] as const;

// Preserve the RPC contract for account pages opened before Orders got its own route.
export const getMyAccount = createServerFn({ method: "GET" })
  .middleware(accountMiddleware)
  .handler(async ({ context }) => {
    const { loadAccountOrders } = await import("./account-orders.server");
    const account = await loadAccountOrders(context.userId);
    return { ...account, hasAdminRole: await hasAdminRole(context.userId) };
  });

export const getMyOrders = createServerFn({ method: "GET" })
  .middleware(accountMiddleware)
  .handler(async ({ context }) => {
    const { loadAccountOrders } = await import("./account-orders.server");
    const { orders } = await loadAccountOrders(context.userId);
    return { userId: context.userId, orders };
  });

export const getMyAccountAccess = createServerFn({ method: "GET" })
  .middleware(accountMiddleware)
  .handler(async ({ context }) => ({
    userId: context.userId,
    hasAdminRole: await hasAdminRole(context.userId),
  }));

async function hasAdminRole(userId: string): Promise<boolean> {
  const { readAdminAssignment } = await import("@/features/admin/admin-access.server");
  return readAdminAssignment(userId).then(Boolean, () => false);
}

export const getMyOrderReceipt = createServerFn({ method: "POST" })
  .middleware(accountMiddleware)
  .validator(z.object({ orderId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { loadVerifiedOrderReceipt } = await import("./account-order-receipt.server");
    try {
      return { url: await loadVerifiedOrderReceipt(context.userId, data.orderId) };
    } catch {
      throw new Error("Could not open your receipt.");
    }
  });

/** Each status request independently verifies the account email and order ownership. */
export const getMyOrderStatus = createServerFn({ method: "POST" })
  .middleware(accountMiddleware)
  .validator(z.object({ orderNumber: z.string().trim().min(1).max(64) }))
  .handler(async ({ data, context }) => {
    const { loadVerifiedOrderStatus } = await import("./account-order-status.server");
    return loadVerifiedOrderStatus(context.userId, data.orderNumber);
  });
