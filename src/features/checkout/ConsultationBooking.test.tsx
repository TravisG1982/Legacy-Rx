import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ConsultationBooking } from "./ConsultationBooking";
import type { BookingStatus } from "./use-checkout-status";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("./checkout.functions", () => ({ openCheckoutBooking: vi.fn() }));
vi.mock("./use-checkout-status", () => ({ useCheckoutStatus: vi.fn() }));

function render(bookingStatus: BookingStatus, compact: boolean) {
  return renderToStaticMarkup(
    <ConsultationBooking
      orderId="test-order"
      compact={compact}
      bookingStatus={bookingStatus}
      onStatus={vi.fn()}
    />,
  );
}

it.each([false, true])(
  "offers a server-checked action without embedding the calendar URL (compact %s)",
  (compact) => {
    const html = render("available", compact);
    expect(html).toContain("Schedule consultation");
    expect(html).not.toMatch(/href=|belugahealth|uuid=|test-order/);
  },
);

it.each([
  ["scheduled", "consultation is scheduled"],
  ["cancelled", "appointment was canceled"],
  ["missing_link", "contact support"],
  ["unverified", "check again shortly"],
] as const)("shows %s without allowing another booking", (status, message) => {
  for (const compact of [false, true]) {
    const html = render(status, compact);
    expect(html).toContain(message);
    expect(html).not.toMatch(/<button|href=|Schedule consultation/);
  }
});
