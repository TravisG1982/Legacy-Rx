import { Skeleton } from "@/components/ui/skeleton";
import { ChevronDown } from "lucide-react";
import type { ReportPeriod } from "./report-period";
import { ReportDates } from "./ReportDates";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { getAdminOrderSummary } from "@/features/admin/orders/admin-order-summary.functions";
import { orderMoney } from "@/features/orders/order-progress";

type Summary = Awaited<ReturnType<typeof getAdminOrderSummary>>;
const money = (cents: number) => orderMoney.format(cents / 100);
export function AdminOrderSummary({
  initial,
  initialPeriod,
}: {
  initial?: Summary | null;
  initialPeriod: ReportPeriod;
}) {
  const getSummary = useServerFn(getAdminOrderSummary);
  const [period, setPeriod] = useState(initialPeriod);
  const [result, setResult] = useState({ period: initialPeriod, summary: initial });
  const [busy, setBusy] = useState(false);

  async function load(next: ReportPeriod) {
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
  const pending = initial === undefined;
  return (
    <section
      aria-labelledby="order-summary"
      aria-busy={busy || pending}
      className="mb-5 rounded-2xl border border-ink/15 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="w-52 max-w-full">
          <h2 id="order-summary" className="m-0 text-lg font-semibold">
            Customer overview
          </h2>
          <div className="mt-1 text-xs font-medium text-ink/75" role="status">
            {pending ? (
              <Skeleton className="h-4 w-32" />
            ) : busy ? (
              "Updating…"
            ) : result.period.from === result.period.through ? (
              result.period.from + " (ET)"
            ) : (
              result.period.from + " – " + result.period.through + " (ET)"
            )}
          </div>
        </div>
        <form className="flex min-w-0 flex-wrap items-end gap-3" onSubmit={submit}>
          <ReportDates
            period={period}
            zone="ET"
            disabled={busy || pending}
            onChange={setPeriod}
            onPreset={load}
          />
          <button type="submit" className="btn btn-ghost" disabled={busy || pending}>
            Apply
          </button>
        </form>
      </div>
      <SummaryMetrics summary={summary} />
    </section>
  );
}

function SummaryMetrics({ summary }: { summary?: Summary | null }) {
  const primary = [
    ["Orders", summary?.orders],
    ["Awaiting fulfillment", summary?.awaitingFulfillment],
    ["Net after refunds", summary && money(summary.netCents)],
    ["Refund total", summary && money(summary.refundedCents)],
  ] as const;
  return (
    <>
      <dl className="my-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {primary.map(([label, value]) => (
          <div
            key={label}
            className="min-w-0 rounded-xl border border-ink/20 bg-white px-2 py-3 min-[380px]:px-3 sm:px-4"
          >
            <dt className="text-sm font-medium text-ink/80">{label}</dt>
            <dd className="mt-1 flex min-h-[1lh] items-center text-[clamp(1rem,4.4vw,1.25rem)] font-semibold wrap-anywhere text-ink tabular-nums sm:text-2xl">
              {summary === null ? "—" : (value ?? <Skeleton className="h-[1em] w-3/5" />)}
            </dd>
          </div>
        ))}
      </dl>
      {summary === null ? (
        <p role="alert" className="m-0 text-sm">
          Could not load the summary. Try again.
        </p>
      ) : summary ? (
        <AdditionalMetrics summary={summary} />
      ) : (
        <Skeleton className="h-5 w-24" />
      )}
    </>
  );
}

function AdditionalMetrics({ summary }: { summary: Summary }) {
  const details = [
    ["Stripe paid", summary.stripePaid],
    ["Stripe unpaid", summary.stripeUnpaid],
    ["Awaiting payment", summary.stripeAwaitingPayment],
    ["Canceled", summary.canceled],
    ["Intake unconfirmed", summary.intakeUnconfirmed],
    ["Awaiting consultation outcome", summary.intakesAwaitingOutcome],
    ["Approved", summary.approved],
    ["Referred", summary.referred],
    ["In fulfillment", summary.inFulfillment],
    ["Shipped", summary.shipped],
    ["Delivered", summary.delivered],
    ["Delivery issues", summary.deliveryFailed],
    ["Gross sales", money(summary.grossCents)],
    ["Refunds", summary.refunds],
  ] as const;
  return (
    <details className="group text-sm">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded font-medium">
        <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
        All metrics
      </summary>
      <dl className="mt-3 grid gap-x-8 text-ink/80 sm:grid-cols-2 lg:grid-cols-3">
        {details.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 border-t border-line py-2">
            <dt>{label}</dt>
            <dd className="font-semibold text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="m-0 mt-2 text-xs text-muted-foreground">
        Live Stripe sales and refunds count on the day they’re confirmed. Sandbox activity is
        excluded.
      </p>
    </details>
  );
}
