import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { checkoutProgress } from "./checkout-progress";
import { CheckoutProgress } from "./CheckoutProgress";
import type { CheckoutStatus } from "./use-checkout-status";

const paid: CheckoutStatus = { status: "paid", orderNumber: "sample", mode: "live" };
const submitted: CheckoutStatus = { ...paid, intakeSubmitted: true };
const labels = (order: CheckoutStatus) =>
  checkoutProgress(order).steps.map((step) => [step.label, step.state]);

describe("patient order progress", () => {
  it("keeps both visit actions available in either order", () => {
    const form = { ...paid, canContinueIntake: true };
    expect(labels({ ...form, bookingStatus: "available" })).toEqual([
      ["Payment", "done"],
      ["Medical form", "current"],
      ["Booking", "current"],
      ["Consultation", "next"],
    ]);
    expect(labels({ ...form, bookingStatus: "scheduled" })).toContainEqual([
      "Medical form",
      "current",
    ]);
    expect(labels({ ...submitted, bookingStatus: "available" })).toContainEqual([
      "Booking",
      "current",
    ]);
    expect(labels({ ...submitted, bookingStatus: "cancelled" })).toContainEqual([
      "Booking",
      "attention",
    ]);
  });

  it("distinguishes waiting, an appointment and a consultation outcome", () => {
    expect(checkoutProgress(submitted).title).toBe("Waiting for clinical review");
    expect(labels(submitted).map(([label]) => label)).not.toContain("Booking");
    expect(checkoutProgress({ ...submitted, bookingStatus: "scheduled" }).title).toBe(
      "Appointment booked",
    );
    expect(checkoutProgress({ ...paid, consultationCompleted: true }).title).toBe(
      "Consultation completed",
    );
    expect(labels({ ...paid, prescriptionWritten: true })).toEqual([
      ["Payment", "done"],
      ["Prescription", "done"],
    ]);
  });

  it.each(["unverified", "missing_link"] as const)(
    "never labels %s booking as confirmed",
    (bookingStatus) => {
      const state = { ...submitted, bookingStatus };
      expect(checkoutProgress(state).title).toBe("Check your appointment");
      expect(labels(state)).toContainEqual(["Booking", "attention"]);
    },
  );

  it("distinguishes a request from a pending or finalized refund", () => {
    const canceled = { ...submitted, cancellationRequested: true };
    expect(checkoutProgress(canceled).title).toBe("Cancellation requested");
    expect(checkoutProgress({ ...canceled, refundStatus: "pending" }).title).toBe(
      "Refund in progress",
    );
    const complete = { ...canceled, status: "refunded", refundStatus: "succeeded" as const };
    expect(checkoutProgress(complete).title).toBe("Payment refunded");
    expect(labels(complete)).toEqual([
      ["Payment", "done"],
      ["Cancellation request", "done"],
      ["Refund", "done"],
    ]);
    expect(labels({ ...complete, cancellationRequested: false })).toEqual([
      ["Payment", "done"],
      ["Refund", "done"],
    ]);
  });

  it("flags a failed refund without implying it is still being processed", () => {
    const failed = { ...submitted, cancellationRequested: true, refundFailed: true };
    expect(labels(failed)).toContainEqual(["Refund", "attention"]);
    expect(checkoutProgress(failed).title).toBe("Refund needs attention");
  });

  it("does not show a completed refund for a partial return or released hold", () => {
    expect(
      checkoutProgress({ ...submitted, refundedAmountCents: 1200, refundStatus: "succeeded" })
        .title,
    ).toBe("Waiting for clinical review");
    expect(checkoutProgress({ ...paid, status: "released" }).title).toBe("Card hold released");
    expect(checkoutProgress({ ...paid, status: "authorized" }).title).toMatch(/Waiting/);
  });

  it("distinguishes payment processing from leaving checkout", () => {
    const pending = { ...paid, status: "pending_payment" };
    expect(checkoutProgress(pending).title).toMatch(/Waiting/);
    expect(checkoutProgress(pending, true).title).toBe("Checkout paused");
    expect(checkoutProgress({ ...paid, intakeNeedsReview: true }).title).toMatch(/needs review/);
  });

  it("marks the last known state when refreshing fails", () => {
    const html = renderToStaticMarkup(<CheckoutProgress order={submitted} stale />);
    expect(html).toContain("last known order status");
    expect(html).toContain('aria-label="Order progress"');
    expect(html).toContain('role="status"');
    expect(html).not.toMatch(/masterId|trackerId|bookingstaging|href=/);
  });
});
