import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { openCheckoutBooking } from "./checkout.functions";
import { useCheckoutStatus, type BookingStatus } from "./use-checkout-status";

export function AccountConsultationBooking({ orderId }: { orderId: string }) {
  const { state, unavailable, updateBooking } = useCheckoutStatus({
    order: orderId,
    retryInitialRead: true,
  });
  if (!state?.bookingStatus && !unavailable) return null;
  return (
    <ConsultationBooking
      orderId={orderId}
      compact
      bookingStatus={state?.bookingStatus ?? "unverified"}
      onStatus={updateBooking}
    />
  );
}

const messages = {
  scheduled: "Your consultation is scheduled. Check your confirmation email for details.",
  cancelled: "Your appointment was canceled. Please contact support to arrange another time.",
  missing_link:
    "We couldn’t confirm your consultation link. Please contact support with your order number.",
  unverified: "We can’t verify your appointment right now. Please check again shortly.",
};

export function ConsultationBooking({
  orderId,
  compact = false,
  disabled = false,
  bookingStatus,
  onStatus,
}: {
  orderId: string;
  compact?: boolean;
  disabled?: boolean;
  bookingStatus: BookingStatus;
  onStatus: (status: BookingStatus) => void;
}) {
  const open = useServerFn(openCheckoutBooking);
  const [checking, setChecking] = useState(false);

  async function schedule() {
    setChecking(true);
    try {
      const result = await open({ data: { orderId } });
      if (result?.state === "ready") window.location.assign(result.url);
      else onStatus(result?.state ?? "unverified");
    } catch {
      onStatus("unverified");
    } finally {
      setChecking(false);
    }
  }

  if (bookingStatus !== "available") {
    return (
      <p role="status" className="mt-2 text-sm">
        {messages[bookingStatus]}
      </p>
    );
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        className={compact ? "text-sm underline" : "btn btn-ghost"}
        disabled={disabled || checking}
        onClick={() => void schedule()}
      >
        {checking ? "Checking appointment…" : "Schedule consultation"}
      </button>
    </div>
  );
}
