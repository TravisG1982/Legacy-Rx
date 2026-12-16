import { createFileRoute } from "@tanstack/react-router";
import { OrdersPage } from "@/features/admin/orders/OrdersPage";
import { defaultAdminOrderFilter, listAdminOrders } from "@/features/admin/orders/admin-orders.functions";
import { getAdminOrderSummary, recentSummaryPeriod } from "@/features/admin/orders/admin-order-summary.functions";

export const Route = createFileRoute("/admin/orders")({
  loader: async ({ context: { admin } }) => {
    if (admin.state !== "ready" || !admin.permissions?.view_orders) return null;
    const period = recentSummaryPeriod(1);
    const [orders, summary] = await Promise.all([
      listAdminOrders({ data: defaultAdminOrderFilter }),
      getAdminOrderSummary({ data: period }).catch(() => null),
    ]);
    return { orders, period, summary };
  },
  component: OrdersPage,
  errorComponent: () => <p role="alert">Could not load orders. Please reload the page.</p>,
});
