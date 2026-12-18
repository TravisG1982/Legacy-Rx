import { recentReportPeriod } from "@/features/admin/orders/report-period";
import { createFileRoute } from "@tanstack/react-router";
import { canViewAdminSection } from "@/features/admin/admin-navigation";
import { adminSectionPending } from "@/features/admin/admin-pending-options";
import { OrdersPage } from "@/features/admin/orders/OrdersPage";
import {
  defaultAdminOrderFilter,
  listAdminOrders,
} from "@/features/admin/orders/admin-orders.functions";
import { getAdminOrderSummary } from "@/features/admin/orders/admin-order-summary.functions";

export const Route = createFileRoute("/admin/orders")({
  ...adminSectionPending,
  loader: async ({ parentMatchPromise }) => {
    const admin = (await parentMatchPromise).loaderData;
    if (!canViewAdminSection(admin, "/admin/orders")) return null;
    const period = recentReportPeriod(1, "ET");
    const [orders, summary] = await Promise.all([
      listAdminOrders({ data: defaultAdminOrderFilter }),
      getAdminOrderSummary({ data: period }).catch(() => null),
    ]);
    return { orders, period, summary };
  },
  component: OrdersPage,
  errorComponent: () => <p role="alert">Could not load orders. Please reload the page.</p>,
});
