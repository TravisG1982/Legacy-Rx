import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { useVisibleOrderRefresh } from "@/features/orders/use-visible-order-refresh";
import type { OrderActionDialog } from "./OrderDialogContent";
import {
  defaultAdminOrderFilter,
  listAdminOrders,
  refreshAdminOrderProgress,
  type AdminOrderFilter,
  type AdminOrderPage,
} from "./admin-orders.functions";

// A successful operation can remove the order from the active filter. Keep
// the row mounted until the user dismisses the result, unless access was lost.
export function canKeepOrderDialog(
  dialog: OrderActionDialog,
  page: Pick<AdminOrderPage, "canManageNotes" | "sandboxAvailable" | "liveRefunds">,
  sandbox: boolean,
) {
  if (dialog === "notes") return !sandbox && page.canManageNotes;
  if (dialog === "payment") return sandbox ? page.sandboxAvailable : page.liveRefunds;
  return false;
}

export function useAdminOrders(initial: AdminOrderPage) {
  const listOrders = useServerFn(listAdminOrders);
  const refreshProgress = useServerFn(refreshAdminOrderProgress);
  const [view, setView] = useState({ filter: defaultAdminOrderFilter, page: initial });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const activeDialog = useRef<OrderActionDialog>(null);
  const request = useRef(0);

  async function load(filter: AdminOrderFilter) {
    const id = ++request.current;
    setBusy(true);
    try {
      const page = await listOrders({ data: filter });
      if (id !== request.current) return;
      setView({ filter, page });
      setError(false);
    } catch {
      if (id === request.current) setError(true);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }

  async function refresh() {
    if (busy || error) return;
    const id = ++request.current;
    try {
      const result = await refreshProgress({ data: view.filter });
      if (id !== request.current) return;
      if (result.forbidden) {
        activeDialog.current = null;
        setError(true);
        return;
      }
      const { page } = result;
      if (canKeepOrderDialog(activeDialog.current, page, Boolean(view.filter.sandbox))) return;
      activeDialog.current = null;
      setView({ filter: view.filter, page });
    } catch {
      // A transient network failure should not replace the last confirmed page.
    }
  }

  useVisibleOrderRefresh(refresh);

  function onDialogChange(dialog: OrderActionDialog) {
    activeDialog.current = dialog;
    if (!dialog) void refresh();
  }

  return { ...view, busy, error, load, onDialogChange };
}
