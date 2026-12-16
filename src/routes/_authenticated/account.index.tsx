import { createFileRoute } from "@tanstack/react-router";
import { AccountPage } from "@/features/account/AccountPage";
import { AccountOrdersPending } from "@/features/account/AccountOrdersPanel";
import { getMyOrders } from "@/features/account/account.functions";

export const Route = createFileRoute("/_authenticated/account/")({
  gcTime: 0,
  pendingMs: 120,
  pendingMinMs: 0,
  pendingComponent: AccountOrdersPending,
  loader: {
    staleReloadMode: "blocking",
    handler: async ({ parentMatchPromise }) => {
      const parent = await parentMatchPromise;
      const userId = parent.loaderData?.verifiedUserId;
      if (!userId) return null;
      const result = await getMyOrders().catch(() => null);
      return result?.userId === userId ? result.orders : null;
    },
  },
  component: AccountPage,
});
