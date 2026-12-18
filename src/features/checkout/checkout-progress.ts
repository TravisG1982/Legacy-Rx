import type { CheckoutStatus } from "./use-checkout-status";

type StepState = "done" | "current" | "next" | "attention";
export type ProgressStep = { label: string; state: StepState };

export function checkoutProgress(order: CheckoutStatus, leftCheckout = false) {
  const steps: ProgressStep[] = [];
  function step(label: string, state: StepState) {
    steps.push({ label, state });
  }
  function result(title: string, detail: string) {
    return { steps, title, detail };
  }

  if (order.status === "refunded") {
    step("Payment", "done");
    if (order.cancellationRequested) step("Cancellation request", "done");
    step("Refund", "done");
    return result(
      "Payment refunded",
      "Your refund was issued to the original payment method. Your bank may take time to show it. No action is needed.",
    );
  }
  if (order.status === "released") {
    step("Authorization released", "done");
    return result("Card hold released", "No funds were collected. No further action is needed.");
  }
  if (order.status === "abandoned" || order.status === "payment_failed") {
    step("Payment", "attention");
    return result(
      "Payment incomplete",
      "If you need help completing this order, contact support with your order number.",
    );
  }
  if (order.status === "authorized") {
    step("Card authorized", "done");
    step("Payment", "current");
    return result(
      "Waiting for payment confirmation",
      "Your card has a temporary hold. Please wait for confirmation before trying again.",
    );
  }
  if (order.status === "pending_payment") {
    step("Payment", "current");
    step("Medical form", "next");
    step("Consultation", "next");
    return leftCheckout
      ? result("Checkout paused", "Resume this order to finish payment if you haven’t paid yet.")
      : result(
          "Waiting for payment confirmation",
          "If you just paid, please wait. This page will update automatically. Otherwise, resume checkout below.",
        );
  }
  if (order.status !== "paid") {
    step("Order", "attention");
    return result("We need to check your order", "Please contact support with your order number.");
  }

  step("Payment", "done");
  if (order.cancellationRequested) step("Cancellation request", "done");
  if (order.refundStatus === "pending") {
    step("Refund", "current");
    return result(
      "Refund in progress",
      "We’re waiting for Stripe to confirm the refund. You don’t need to submit another request.",
    );
  }
  if (order.cancellationRequested) {
    if (order.refundFailed) {
      step("Refund", "attention");
      return result("Refund needs attention", "Your cancellation request is on file.");
    }
    step("Review", "current");
    return result(
      "Cancellation requested",
      "We’ve received your request. We’ll update the payment status here when we have confirmation.",
    );
  }
  if (order.consultationCompleted || order.prescriptionWritten) {
    if (order.intakeSubmitted) step("Medical form", "done");
    if (order.consultationCompleted) step("Consultation", "done");
    if (order.prescriptionWritten) step("Prescription", "done");
    return result(
      order.prescriptionWritten ? "Prescription recorded" : "Consultation completed",
      "Check your order for the latest updates. No further form or booking is needed here.",
    );
  }
  if (order.intakeNeedsReview || (!order.intakeSubmitted && !order.canContinueIntake)) {
    step("Review", "attention");
    return result(
      "Your order needs review",
      "Please contact support with your order number before trying again.",
    );
  }
  step("Medical form", order.intakeSubmitted ? "done" : "current");
  const booking = order.bookingStatus;
  if (booking)
    step(
      "Booking",
      booking === "scheduled" ? "done" : booking === "available" ? "current" : "attention",
    );
  step(
    "Consultation",
    order.intakeSubmitted && (!booking || booking === "scheduled") ? "current" : "next",
  );
  if (!order.intakeSubmitted) {
    return result(
      "Complete your medical form",
      booking === "available" || booking === "cancelled"
        ? "Submit the form and book your consultation. You can do these steps in either order."
        : "Complete the secure form so a clinician can review your information.",
    );
  }
  if (booking === "available" || booking === "cancelled")
    return result(
      "Book your consultation",
      "Your medical form is in. Choose an appointment to continue.",
    );
  if (booking === "unverified" || booking === "missing_link")
    return result(
      "Check your appointment",
      "Your medical form was submitted. You don’t need to submit it again.",
    );
  if (booking === "scheduled")
    return result(
      "Appointment booked",
      "Your medical form is in. Check your confirmation email for appointment details.",
    );
  return result(
    "Waiting for clinical review",
    "Your medical form was submitted. This page updates automatically when a clinician completes the review.",
  );
}
