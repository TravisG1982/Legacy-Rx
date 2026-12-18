import { FulfillmentProgress } from "@/features/orders/FulfillmentProgress";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OrderRows } from "./OrderRows";
import type { ComponentProps } from "react";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("./admin-order-refunds.functions", () => ({
  getAdminOrderRefund: vi.fn(),
  submitAdminOrderRefund: vi.fn(),
  closeAdminOrderRefund: vi.fn(),
  cancelAdminOrder: vi.fn(),
  releaseAdminAuthorization: vi.fn(),
  resumeAdminSandboxFullRefund: vi.fn(),
}));
vi.mock("./admin-order-notes.functions", () => ({
  listAdminOrderNotes: vi.fn(),
  addAdminOrderNote: vi.fn(),
}));

type Row = ComponentProps<typeof OrderRows>["orders"][number];
function table(
  environment: string,
  sandbox: boolean,
  liveRefunds: boolean,
  payment_status = "paid",
  hasNotes = false,
  overrides: Partial<Row> = {},
) {
  const order = {
    id: "fixture",
    hasNotes,
    email: "long+sample_address@example.test",
    product_name: "Test plan",
    order_number: "QA-long-number",
    created_at: "2026-12-18T12:00:00Z",
    status: "paid",
    total: 349,
    environment,
    payment_status,
    ...overrides,
  } as Row;
  return renderToStaticMarkup(
    <OrderRows
      orders={[order]}
      sandbox={sandbox}
      notes={!sandbox}
      liveRefunds={liveRefunds}
      disabled={false}
      onDialogChange={vi.fn()}
    />,
  );
}
describe("admin order actions", () => {
  it.each([
    ["stripe_test", true, false, true],
    ["stripe_test", false, true, false],
    ["stripe_live", false, false, false],
    ["stripe_live", false, true, true],
    ["stripe_live", true, false, false],
    ["fuse_live", false, true, false],
  ] as const)(
    "guards %s in sandbox=%s with live actions=%s",
    (environment, sandbox, liveRefunds, allowed) => {
      const html = table(environment, sandbox, liveRefunds);
      expect(html.includes("Payment actions for order")).toBe(allowed);
      expect(html.includes("Notes for order")).toBe(!sandbox);
      expect(html).toContain('title="long+sample_address@example.test"');
      expect(html).not.toMatch(/Refund amount|Review refund|Cancel intake|<form/);
    },
  );
  it("marks orders with notes without rendering the note contents in the table", () => {
    const html = table("stripe_live", false, true, "paid", true);
    expect(html).toContain("notes available");
    expect(html).toContain("Payment actions for order");
    expect(html).not.toContain("Add a note");
    expect(table("stripe_live", false, true)).not.toContain("notes available");
    expect(table("stripe_test", true, false, "paid", true)).not.toContain("notes available");
  });

  it("never offers a payment action for an unpaid order", () => {
    expect(table("stripe_test", true, false, "pending")).not.toContain("Payment actions for order");
  });
});

describe("compact admin status cells", () => {
  const order = {
    fulfillment_status: "delivered",
    pharmacy_orders: ["parcel-one", "parcel-two"].map((id) => ({
      orderId: id,
      status: "delivered",
      carrier: null,
      packages: [{ trackerId: id, carrier: "QA carrier", status: "delivered" }],
    })),
    intake_submitted: true,
    consultation_completed: true,
    prescription_written: true,
  };
  it("keeps multiple packages and clinical history out of the collapsed row", () => {
    const html = table("stripe_live", false, false, "paid", false, order);
    expect(html).toContain("Fulfillment details: Delivered");
    expect(html).toContain("Clinical updates: Prescription recorded");
    expect(html).not.toMatch(/parcel-one|parcel-two|QA carrier|Intake submitted/);
  });
  it("still displays all trackers in the patient account", () => {
    const html = renderToStaticMarkup(<FulfillmentProgress order={order} />);
    expect(html).toContain("parcel-one");
    expect(html).toContain("parcel-two");
    expect(html).toContain("QA carrier");
    expect(html).not.toContain("<button");
  });
  it("does not offer an empty overlay for a status without detail", () => {
    const html = renderToStaticMarkup(
      <FulfillmentProgress
        compact
        order={{ fulfillment_status: "delivery_failed", pharmacy_orders: [] }}
      />,
    );
    expect(html).toContain("Delivery issue");
    expect(html).not.toContain("<button");
  });
});
