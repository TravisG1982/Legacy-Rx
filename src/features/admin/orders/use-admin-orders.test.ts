import { describe, expect, it } from "vitest";
import { canKeepOrderDialog } from "./use-admin-orders";

describe("order polling during a dialog", () => {
  const customer = { canManageNotes: true, liveRefunds: true, sandboxAvailable: false };
  const sandbox = { canManageNotes: false, liveRefunds: false, sandboxAvailable: true };

  it("retains the payment result while the filtered order disappears, then accepts new rows on close", () => {
    expect(canKeepOrderDialog("payment", customer, false)).toBe(true);
    expect(canKeepOrderDialog("payment", sandbox, true)).toBe(true);
    expect(canKeepOrderDialog(null, sandbox, true)).toBe(false);
  });

  it("does not preserve payment controls across changes of mode or permission", () => {
    expect(canKeepOrderDialog("payment", customer, true)).toBe(false);
    expect(canKeepOrderDialog("payment", sandbox, false)).toBe(false);
    expect(canKeepOrderDialog("payment", { ...customer, liveRefunds: false }, false)).toBe(false);
  });

  it("drops the notes dialog on loss of notes access even if order access remains", () => {
    expect(canKeepOrderDialog("notes", customer, false)).toBe(true);
    expect(canKeepOrderDialog("notes", { ...customer, canManageNotes: false }, false)).toBe(false);
    expect(canKeepOrderDialog("notes", sandbox, true)).toBe(false);
  });
});
