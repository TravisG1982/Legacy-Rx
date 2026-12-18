import { describe, expect, it } from "vitest";
import { cancellationNotice, refundAmountCents } from "./order-payment";

describe("refund review", () => {
  it.each([
    ["0.01", 1],
    ["0.29", 29],
    ["29", 2900],
    ["506.7", 50670],
    ["506.70", 50670],
  ] as const)("converts %s without rounding the amount", (input, expected) => {
    expect(refundAmountCents(input, 50670)).toBe(expected);
  });

  it.each(["", "-1", "0", "0.00", "0.009", "1e2", "5,00", "506.71"])(
    "rejects an invalid or excessive refund of %s",
    (input) => expect(refundAmountCents(input, 50670)).toBeNull(),
  );

  it("distinguishes a confirmed cancellation from a completed refund", () => {
    expect(cancellationNotice({ outcome: "canceled", refund: "pending" }).message).toContain(
      "processing",
    );
    expect(cancellationNotice({ outcome: "canceled", refund: "failed" }).error).toBe(true);
    expect(cancellationNotice({ outcome: "canceled", refund: "succeeded" })).toEqual({
      message: "Refund confirmed.",
      error: false,
    });
  });

  it.each(["resolved", "unverified", "unavailable", "conflict", "pharmacy", "payment"] as const)(
    "never reports a refund as successful for %s",
    (outcome) => {
      const notice = cancellationNotice({ outcome });
      expect(notice.error).toBe(true);
      expect(notice.message).not.toContain("Refund confirmed");
    },
  );
});
