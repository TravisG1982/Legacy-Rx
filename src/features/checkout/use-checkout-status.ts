import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ORDER_REFRESH_INTERVAL_MS,
  useVisibleOrderRefresh,
} from "@/features/orders/use-visible-order-refresh";
import { readCheckout } from "./checkout.functions";
import { getStripeTestOrderStatus } from "./stripe-test-checkout.functions";

type Checkout = Awaited<ReturnType<typeof readCheckout>>;
// Historical Stripe receipts have only the order number and payment status.
type Receipt = Awaited<ReturnType<typeof getStripeTestOrderStatus>>;
export type CheckoutStatus = Pick<Receipt, "orderNumber" | "status"> &
  Partial<Omit<Checkout, "status">>;
export type BookingStatus = NonNullable<Checkout["bookingStatus"]>;
const FAST_POLL_LIMIT = 15;

function pending(state: CheckoutStatus) {
  return state.status === "pending_payment" || state.refundStatus === "pending";
}

export function checkoutRefreshInterval(
  state: CheckoutStatus | null,
  attempts: number,
  retryInitialRead = false,
) {
  if (!state) return retryInitialRead ? ORDER_REFRESH_INTERVAL_MS : null;
  // Stripe can redirect before its webhook arrives. Check quickly at first,
  // then use the normal visible-tab interval while there is outstanding work.
  if (pending(state)) return attempts < FAST_POLL_LIMIT ? 2000 : ORDER_REFRESH_INTERVAL_MS;
  // Submitted forms can still be followed by a cancellation or a refund.
  // Historical test receipts have no checkout mode or further order updates.
  if (state.status === "authorized" && state.mode) return ORDER_REFRESH_INTERVAL_MS;
  if (state.status === "paid" && (state.mode || state.canContinueIntake || state.bookingStatus))
    return ORDER_REFRESH_INTERVAL_MS;
  return null;
}

export function mergeCheckoutStatus(
  current: CheckoutStatus | null,
  next: CheckoutStatus | null,
): CheckoutStatus | null {
  // A failed read preserves payment details but cannot confirm an appointment.
  if (next) return next;
  return current?.bookingStatus ? { ...current, bookingStatus: "unverified" } : current;
}

type CheckoutStatusOptions = {
  order?: string;
  o?: string;
  t?: string;
  // Only the account has already confirmed ownership before the first read.
  retryInitialRead?: boolean;
};

// Each instance is keyed by order. Only status reads run in the background.
export function useCheckoutStatus({
  order,
  o,
  t,
  retryInitialRead = false,
}: CheckoutStatusOptions) {
  const readOrder = useServerFn(readCheckout);
  const readReceipt = useServerFn(getStripeTestOrderStatus);
  const [state, setState] = useState<CheckoutStatus | null>(null);
  const [error, setError] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const request = useRef<symbol | null>(null);
  const paused = useRef(false);

  const refresh = useCallback(async () => {
    if (paused.current) return;
    const id = Symbol();
    request.current = id;
    let next: CheckoutStatus | null;
    try {
      next = order
        ? await readOrder({ data: { orderId: order } })
        : o && t
          ? await readReceipt({ data: { orderId: o, token: t } })
          : null;
    } catch {
      next = null;
    }
    if (id !== request.current) return;
    if (next) setAttempts((count) => (pending(next) ? count + 1 : 0));
    setError(!next);
    setState((current) => mergeCheckoutStatus(current, next));
  }, [order, o, t, readOrder, readReceipt]);

  useEffect(() => {
    void refresh();
    return () => {
      request.current = null;
    };
  }, [refresh]);

  useVisibleOrderRefresh(
    refresh,
    checkoutRefreshInterval(state, error ? FAST_POLL_LIMIT : attempts, error && retryInitialRead),
  );

  function pause(value: boolean) {
    paused.current = value;
    // Discard any status read that began before the patient's action.
    if (value) request.current = null;
  }

  function updateBooking(bookingStatus: BookingStatus) {
    // Discard a stale background read without pinning the action result over future polls.
    request.current = null;
    setState((current) => (current?.bookingStatus ? { ...current, bookingStatus } : current));
  }

  return {
    state,
    setState,
    refresh,
    pause,
    updateBooking,
    unavailable: error && !state,
    stale: error && Boolean(state),
  };
}
