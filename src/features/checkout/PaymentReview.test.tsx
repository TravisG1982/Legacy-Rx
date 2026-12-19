import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { PaymentReview } from "./PaymentReview";

function render(amountCents?: number, busy = false, label?: string, startingDose = false) {
  return renderToStaticMarkup(
    <PaymentReview
      amountCents={amountCents}
      busy={busy}
      label={label}
      startingDose={startingDose}
      onConfirm={vi.fn()}
    />,
  );
}

it("explains the upfront price and the clinician’s decision before the payment action", () => {
  const disclosure = render(34900, false, undefined, true).split("<details")[0];
  expect(disclosure).toContain("starting-dose price when you complete checkout");
  expect(disclosure).toContain("$49 consultation fee");
  expect(disclosure).toContain("clinician determines your final medication and dose");
  expect(disclosure).toContain("final price may change");
  expect(render(34900, false, "Resume checkout")).not.toContain("starting-dose price");
});

it.each(["Continue to payment", "Resume checkout"])(
  "discloses the fee outside the expanded policy and requires an unchecked opt-in for %s",
  (label) => {
    const html = render(34900, false, label);
    const input = html.match(/<input[^>]+>/)?.[0];
    expect(html.split("<details")[0]).toContain("$49 consultation fee");
    expect(html).toContain("when you complete checkout");
    expect(html).toMatch(/<details[^>]*open=/);
    expect(html).toMatch(/<label[^>]*><input.*I have read and acknowledge/);
    expect(input).toContain('type="checkbox"');
    expect(input).toContain("required");
    expect(input).not.toMatch(/checked=|disabled=/);
    expect(html).toContain(`>${label}</button>`);
    expect(html).toMatch(/<button[^>]*disabled=/);
  },
);

it("explains refund outcomes and the 14-calendar-day deadline before the checkbox", () => {
  const terms = render(29900).split("<label")[0];
  expect(terms).toContain(
    "before a billable consultation and before your prescription is sent to the pharmacy",
  );
  expect(terms).toContain("Once your prescription is sent to the pharmacy");
  expect(terms).not.toContain("hasn’t filled");
  expect(terms).toContain("14 calendar days after payment");
  expect(terms).toContain("automatically cancel your order, issue a full refund");
  expect(terms).toContain("deduct the $49 consultation fee");
  expect(terms).toContain("medically ineligible");
  expect(terms).toContain("refund the medication and any services you didn’t receive");
  expect(terms).toContain("reviews cancellation requests individually");
});

it("does not allow acceptance before the quote arrives or during submission", () => {
  for (const html of [render(), render(34900, true)]) {
    expect(html).toMatch(/<input[^>]*disabled=/);
    expect(html).toMatch(/<button[^>]*disabled=/);
  }
});
