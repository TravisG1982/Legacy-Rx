import { useServerFn } from "@tanstack/react-start";
import { Skeleton } from "@/components/ui/skeleton";
import { useState } from "react";
import { openCheckoutBooking } from "./checkout.functions";
import { useCheckoutRedirect } from "./use-checkout-redirect";
import { useCheckoutStatus, type BookingStatus } from "./use-checkout-status";

export function AccountConsultationBooking({ orderId }: { orderId: string }) {
  const { state, unavailable, updateBooking, pause } = useCheckoutStatus({
    order: orderId,
    retryInitialRead: true,
  });
  if (!state && !unavailable) {
    return (
      <div role="status" className="mt-2 flex h-6 items-center sm:justify-end">
        <span className="sr-only">Checking appointment…</span>
        <Skeleton className="h-4 w-40 max-w-full" />
      </div>
    );
  }
  if (!state?.bookingStatus && !unavailable) return null;
  return (
    <div className="mt-2">
      <ConsultationBooking
        orderId={orderId}
        compact
        bookingStatus={state?.bookingStatus ?? "unverified"}
        onStatus={updateBooking}
        onPendingChange={pause}
      />
    </div>
  );
}

const messages = {
  scheduled: "Your consultation is scheduled. Check your email for details.",
  missing_link: "We couldn’t confirm your booking link. Please contact support.",
  unverified: "We can’t verify your appointment. Please check again shortly.",
};

export function ConsultationBooking({
  orderId,
  compact = false,
  disabled = false,
  bookingStatus,
  onStatus,
  onPendingChange,
}: {
  orderId: string;
  compact?: boolean;
  disabled?: boolean;
  bookingStatus: BookingStatus;
  onStatus: (status: BookingStatus) => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const open = useServerFn(openCheckoutBooking);
  const redirect = useCheckoutRedirect();
  const [checking, setChecking] = useState(false);

  async function schedule() {
    if (checking || disabled) return;
    onPendingChange(true);
    setChecking(true);
    try {
      const result = await open({ data: { orderId } });
      if (result?.state === "ready") redirect(result.url);
      else onStatus(result?.state ?? "unverified");
    } catch {
      onStatus("unverified");
    } finally {
      onPendingChange(false);
      setChecking(false);
    }
  }

  const messageClass = compact ? "m-0 text-sm" : "checkout-guidance";
  if (bookingStatus !== "available" && bookingStatus !== "cancelled") {
    return (
      <p role="status" className={messageClass}>
        {messages[bookingStatus]}
      </p>
    );
  }

  return (
    <>
      {bookingStatus === "cancelled" && (
        <p role="status" className={messageClass}>
          Your appointment was canceled.
        </p>
      )}
      <button
        type="button"
        className={compact ? "min-h-6 text-sm underline" : "btn btn-ghost"}
        disabled={disabled || checking}
        aria-busy={checking}
        onClick={() => void schedule()}
      >
        {checking
          ? "Checking…"
          : bookingStatus === "cancelled"
            ? "Schedule again"
            : "Schedule consultation"}
      </button>
    </>
  );
}
