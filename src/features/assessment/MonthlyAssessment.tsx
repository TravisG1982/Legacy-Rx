import { Link } from "@tanstack/react-router";
import { FunnelShell } from "@/components/layout/FunnelShell";
import { belugaStateCodes } from "@/features/catalog/beluga-states";
import {
  doseDisclosure,
  type MonthlyPlan,
  type PlanListing,
} from "@/features/catalog/monthly-plans";
import type { useMonthlyPlans } from "@/features/catalog/use-monthly-plans";
import { availabilityMessage } from "./plan-preference";

export type MonthlySelection = {
  plan: MonthlyPlan;
  state: string;
  listing?: PlanListing;
  canStart: boolean;
  restart: () => void;
  onStateChange: (value: string) => void;
  catalog: ReturnType<typeof useMonthlyPlans>;
};

export function AvailabilityStatus({
  listing,
  state,
  catalog,
}: Pick<MonthlySelection, "listing" | "state" | "catalog">) {
  const { status, retry } = catalog;
  return (
    <div className="min-h-16 text-sm text-ink" role="status">
      {status === "offline" && "You’re offline. Reconnect to check availability."}
      {status === "checking" && "Checking current prices and state coverage…"}
      {status === "failed" && (
        <>
          We couldn’t check plan availability.{" "}
          <button className="underline" type="button" onClick={() => void retry()}>
            Try again
          </button>
        </>
      )}
      {status === "ready" &&
        (listing
          ? availabilityMessage(listing, belugaStateCodes[state])
          : "Select a medication and form to check coverage.")}
    </div>
  );
}

export function MonthlyAssessmentHeader({ plan }: { plan: MonthlyPlan }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-sm">
      <strong>
        {plan.name} {plan.form}
      </strong>
      <Link className="underline" to="/qualify" search={{}}>
        Change plan
      </Link>
    </div>
  );
}

export function MonthlyAssessmentComplete({
  plan,
  checkout,
  onRetake,
  busy,
}: {
  plan: MonthlyPlan;
  checkout: { offerId: string; mode: "test" | "live" } | null;
  onRetake: () => void;
  busy: boolean;
}) {
  return (
    <FunnelShell pct={100} title="Assessment complete">
      <p className="mt-3">
        Your preference is{" "}
        <strong>
          {plan.name} {plan.form}
        </strong>
        .
      </p>
      <p className="my-3">
        {doseDisclosure} Your preliminary assessment does not confirm a prescription.
      </p>
      <p>
        {!checkout &&
          "Online ordering for this plan isn’t open yet. No order has been placed and you haven’t been charged."}
        {checkout?.mode === "test" &&
          "Sandbox only. Use test details and a test card. No real payment or prescription will be made."}
        {checkout?.mode === "live" && "Review the price and cancellation policy before paying."}
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        {checkout && (
          <Link
            className="btn btn-primary"
            to="/checkout/$med"
            params={{ med: "branded" }}
            search={{ offer: checkout.offerId }}
          >
            Continue to checkout →
          </Link>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={onRetake}
          className={checkout ? "btn btn-ghost" : "btn btn-primary"}
        >
          {busy ? "Restarting…" : "Retake assessment"}
        </button>
        <Link to="/qualify" search={{}} className="btn btn-ghost">
          Change plan
        </Link>
      </div>
    </FunnelShell>
  );
}
