import { expect, it } from "vitest";
import { checkoutRefreshInterval, mergeCheckoutStatus } from "./use-checkout-status";

const paid = { status: "paid", orderNumber: "order-1" };

it("checks a pending payment or refund quickly before falling back to minute checks", () => {
  for (const state of [
    { ...paid, status: "pending_payment" },
    { ...paid, refundStatus: "pending" as const },
  ]) {
    expect(checkoutRefreshInterval(state, 1)).toBe(2000);
    expect(checkoutRefreshInterval(state, 14)).toBe(2000);
    expect(checkoutRefreshInterval(state, 15)).toBe(60_000);
  }
});

it("retries an unavailable first read for known account bookings only", () => {
  expect(checkoutRefreshInterval(null, 0, true)).toBe(60_000);
  expect(checkoutRefreshInterval(null, 0, false)).toBeNull();
  expect(checkoutRefreshInterval({ ...paid, status: "refunded" }, 0, true)).toBeNull();
});

it("keeps checking an active intake or appointment after payment and form submission", () => {
  expect(checkoutRefreshInterval({ ...paid, canContinueIntake: true }, 0)).toBe(60_000);
  for (const bookingStatus of [
    "available",
    "unverified",
    "missing_link",
    "scheduled",
    "cancelled",
  ] as const) {
    expect(checkoutRefreshInterval({ ...paid, intakeSubmitted: true, bookingStatus }, 0)).toBe(
      60_000,
    );
  }
});

it("refreshes paid orders after a regular submission or a cancellation until refunded", () => {
  const order = { ...paid, mode: "test" as const, intakeSubmitted: true };
  expect(checkoutRefreshInterval(order, 0)).toBe(60_000);
  expect(checkoutRefreshInterval({ ...order, cancellationRequested: true }, 0)).toBe(60_000);
  expect(checkoutRefreshInterval({ ...order, status: "refunded" }, 0)).toBeNull();
});

it("leaves historical receipts and unavailable orders idle", () => {
  expect(checkoutRefreshInterval(null, 0)).toBeNull();
  expect(checkoutRefreshInterval(paid, 0)).toBeNull();
  expect(checkoutRefreshInterval({ ...paid, status: "refunded" }, 0)).toBeNull();
});

it.each(["available", "scheduled", "cancelled"] as const)(
  "replaces %s with the latest unverified state and recovers on the next check",
  (bookingStatus) => {
    const previous = { ...paid, bookingStatus };
    const uncertain = { ...paid, bookingStatus: "unverified" as const, intakeSubmitted: true };
    expect(mergeCheckoutStatus(previous, uncertain)).toEqual(uncertain);
    expect(mergeCheckoutStatus(uncertain, previous)).toEqual(previous);
    const closed = { ...paid, bookingStatus: null, cancellationRequested: true };
    expect(mergeCheckoutStatus(uncertain, closed)).toEqual(closed);
  },
);

it("withholds stale actions and confirmations when the entire request fails", () => {
  for (const bookingStatus of ["available", "scheduled", "cancelled"] as const) {
    const current = { ...paid, intakeSubmitted: true, bookingStatus };
    const failed = mergeCheckoutStatus(current, null);
    expect(failed).toEqual({ ...current, bookingStatus: "unverified" });
    expect(checkoutRefreshInterval(failed, 0)).toBe(60_000);
  }
  expect(mergeCheckoutStatus(null, null)).toBeNull();
  expect(mergeCheckoutStatus(paid, null)).toEqual(paid);
});
