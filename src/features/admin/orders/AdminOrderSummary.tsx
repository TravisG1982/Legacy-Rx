import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import {
  getAdminOrderSummary,
  recentSummaryPeriod,
  type SummaryPeriod,
} from "@/features/admin/orders/admin-order-summary.functions";
import { orderMoney } from "@/features/orders/order-progress";

type Summary = Awaited<ReturnType<typeof getAdminOrderSummary>>;
export function AdminOrderSummary({
  initial,
  initialPeriod,
}: {
  initial: Summary | null;
  initialPeriod: SummaryPeriod;
}) {
  const getSummary = useServerFn(getAdminOrderSummary);
  const [period, setPeriod] = useState(initialPeriod);
  const [result, setResult] = useState({ period: initialPeriod, summary: initial });
  const [busy, setBusy] = useState(false);

  async function load(next: SummaryPeriod) {
    setPeriod(next);
    setBusy(true);
    try {
      setResult({ period: next, summary: await getSummary({ data: next }) });
    } catch {
      setResult({ period: next, summary: null });
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) void load(period);
  }

  const { summary } = result;
  const counts = summary
    ? ([
        ["Orders", summary.orders],
        ["Stripe paid orders", summary.stripePaid],
        ["Stripe unpaid orders", summary.stripeUnpaid],
        ["Stripe awaiting payment", summary.stripeAwaitingPayment],
        ["Paid, intake unconfirmed", summary.intakeUnconfirmed],
        ["Submitted, consultation outcome unconfirmed", summary.intakesAwaitingOutcome],
        ["Approved consultations", summary.approved],
        ["Referred consultations", summary.referred],
        ["Canceled orders", summary.canceled],
        ["Awaiting fulfillment", summary.awaitingFulfillment],
        ["In fulfillment", summary.inFulfillment],
        ["Shipped", summary.shipped],
        ["Delivered", summary.delivered],
        ["Delivery issue", summary.deliveryFailed],
      ] as const)
    : [];
  const financials = summary
    ? ([
        ["Gross sales", orderMoney.format(summary.grossCents / 100)],
        ["Net after refunds", orderMoney.format(summary.netCents / 100)],
        ["Refunds", summary.refunds],
        ["Refund total", orderMoney.format(summary.refundedCents / 100)],
      ] as const)
    : [];

  return (
    <section
      className="mb-5 rounded-lg border border-line bg-white p-4"
      aria-labelledby="order-summary"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="order-summary" className="m-0 text-lg font-semibold">
          Order summary
        </h2>
        {busy && (
          <span role="status" className="lx-muted text-sm">
            Updating…
          </span>
        )}
      </div>
      <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
        {(
          [
            [1, "Today"],
            [7, "Last 7 days"],
            [30, "Last 30 days"],
          ] as const
        ).map(([days, label]) => (
          <button
            key={days}
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => void load(recentSummaryPeriod(days))}
          >
            {label}
          </button>
        ))}
        <label className="grid gap-1.5 text-sm">
          From (ET)
          <input
            className="rounded-md border border-line px-3 py-2"
            type="date"
            required
            value={period.from}
            max={period.through || undefined}
            onChange={(event) => setPeriod({ ...period, from: event.target.value })}
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Through (ET)
          <input
            className="rounded-md border border-line px-3 py-2"
            type="date"
            required
            value={period.through}
            min={period.from || undefined}
            onChange={(event) => setPeriod({ ...period, through: event.target.value })}
          />
        </label>
        <button type="submit" className="btn btn-ghost" disabled={busy}>
          Apply dates
        </button>
      </form>
      {!busy && !summary && (
        <p role="alert" className="mt-3 text-sm">
          Could not load the summary. Please try again.
        </p>
      )}
      {summary && (
        <>
          <p className="mt-4 text-sm lx-muted">
            {result.period.from} to {result.period.through} (ET)
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {counts.map(([label, value]) => (
              <div key={label} className="rounded-md border border-line px-3 py-2">
                <dt className="text-sm lx-muted">{label}</dt>
                <dd className="text-lg font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <h3 className="mt-4 font-semibold">Stripe live activity</h3>
          <p className="text-sm lx-muted">
            Sales and refunds are counted on the day confirmation is recorded.
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {financials.map(([label, value]) => (
              <div key={label} className="rounded-md border border-line px-3 py-2">
                <dt className="text-sm lx-muted">{label}</dt>
                <dd className="text-lg font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
}
