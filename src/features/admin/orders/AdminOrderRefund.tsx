import { CreditCard } from "lucide-react";
import { AutoHeight } from "@/components/ui/AutoHeight";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { OrderPaymentControls } from "./OrderPaymentControls";
import { OrderDialogContent, type OrderActionProps } from "./OrderDialogContent";
import { referralNotices, resolvedCancellation } from "./order-payment";
import { useOrderPayment } from "./use-order-payment";

export function AdminOrderRefund({
  orderId,
  orderNumber,
  disabled,
  onDialogChange,
}: OrderActionProps) {
  const actions = useOrderPayment(orderId, onDialogChange);
  const {
    open,
    changeOpen,
    payment,
    busy,
    notice,
    confirmation,
    confirm,
    processCancellation,
    reload,
  } = actions;
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <button
          className="order-action"
          disabled={disabled}
          type="button"
          aria-label={`Payment actions for order #${orderNumber}`}
          title="Payment actions"
        >
          <CreditCard className="size-[18px]" aria-hidden="true" />
        </button>
      </DialogTrigger>
      <OrderDialogContent title="Payment actions" orderNumber={orderNumber} variant="adaptive">
        <AutoHeight>
          <div className="relative grid min-w-0 gap-4 [&_p]:m-0">
            {busy && payment && (
              <div
                role="status"
                className="absolute inset-0 z-10 grid place-items-center bg-white/90 font-medium"
              >
                Checking payment…
              </div>
            )}
            {payment && (
              <p className="rounded-lg border border-burgundy/20 bg-burgundy/5 px-3 py-2 font-semibold text-burgundy-deep">
                {payment.mode === "live" ? "Live payment · Real funds" : "Sandbox · Test payment"}
              </p>
            )}
            {busy && !payment ? (
              <div role="status" className="grid gap-4">
                <span className="sr-only">Checking payment…</span>
                <Skeleton className="h-[38px] w-full rounded-lg" />
                <Skeleton className="h-7 w-full" />
                <div className="grid gap-1.5">
                  <Skeleton className="h-5 w-40 max-w-full" />
                  <Skeleton className="h-[42px] w-full rounded-lg" />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Skeleton className="h-[42px] w-36 rounded-full" />
                  <Skeleton className="h-[42px] w-36 rounded-full" />
                </div>
              </div>
            ) : !payment ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void reload()}
                disabled={busy}
              >
                Reload payment
              </button>
            ) : (
              <OrderPaymentControls payment={payment} actions={actions} />
            )}
            {payment?.referralStatus && <p>{referralNotices[payment.referralStatus]}</p>}
            {payment?.expiryReview && !payment.intakeExpiry && (
              <p>Day 14 intake review required. {referralNotices[payment.expiryReview]}</p>
            )}
            {payment?.cancellation === "ready" && !confirmation && (
              <button
                type="button"
                className="min-h-10 border-t border-line pt-3 text-left text-sm font-semibold text-burgundy underline underline-offset-4"
                disabled={busy}
                onClick={() => confirm({ action: "cancel" })}
              >
                Cancel intake
              </button>
            )}
            {payment?.reviewReason === "pharmacy" &&
              payment.referralStatus !== "pharmacy" &&
              payment.expiryReview !== "pharmacy" && (
                <p>
                  Prescription or pharmacy activity found. Customer support must review this
                  cancellation.
                </p>
              )}
            {payment?.reviewReason === "conflict" && (
              <p>
                {payment.intakeExpiry
                  ? "Day 14 cancellation needs review. Check the submission and cancellation times with Beluga before refunding."
                  : "Visit records conflict. Review the consultation with Beluga before refunding."}
              </p>
            )}
            {payment?.reviewReason === "payment" && (
              <p>Review this payment and previous refunds in Stripe. Automatic refund stopped.</p>
            )}
            {(payment?.reviewReason === "unverified" ||
              (payment?.cancellation === "uncertain" && !payment.reviewReason)) && (
              <>
                <p>
                  Cancellation or payment unconfirmed. Rechecking can issue a full refund if
                  verified.
                </p>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => void processCancellation()}
                >
                  Recheck cancellation
                </button>
              </>
            )}
            {payment?.cancellation === "resolved" && !notice && <p>{resolvedCancellation}</p>}
            {payment?.cancellation === "canceled" && !payment.reviewReason && (
              <>
                <p>
                  {payment.intakeExpiry
                    ? "Order canceled after 14 days without a completed intake."
                    : "Beluga confirmed cancellation before provider review."}
                </p>
                {payment.canResumeCancellationRefund && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() => void processCancellation()}
                  >
                    Check full refund
                  </button>
                )}
              </>
            )}
            {notice && (
              <p className="font-medium text-burgundy" role={notice.error ? "alert" : "status"}>
                {notice.message}
              </p>
            )}
          </div>
        </AutoHeight>
      </OrderDialogContent>
    </Dialog>
  );
}
