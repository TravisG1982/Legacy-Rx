import { Link } from "@tanstack/react-router";
import { ArrowRight, Check } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMonthlyPrice } from "./branded-pricing";
import {
  availableRate,
  doseDisclosure,
  monthlyPlans,
  planContents,
  type MonthlyRate,
} from "./monthly-plans";
import { PlanIllustration } from "./PlanIllustration";
import { useMonthlyPlans } from "./use-monthly-plans";
import "./monthly-catalog.css";

export function MonthlyRates({
  rates,
  state,
  loading,
}: {
  rates?: MonthlyRate[];
  state?: string;
  loading: boolean;
}) {
  return (
    <div className="monthly-price">
      <div className="monthly-label">
        <span>Strength</span>
        <span>Per month</span>
      </div>
      {loading ? (
        <div role="status" aria-label="Loading monthly prices">
          <Skeleton className="my-1.5 h-5" />
        </div>
      ) : rates?.length ? (
        <dl className="monthly-rates">
          {rates.map((rate) => (
            <div key={rate.strength}>
              <dt>{rate.strength}</dt>
              <dd>
                {availableRate(rate, state) ? formatMonthlyPrice(rate.amountCents) : "Unavailable"}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p role="status">Prices unavailable</p>
      )}
    </div>
  );
}

export function PlanContents() {
  return (
    <div className="monthly-inclusions">
      <Check size={22} aria-hidden="true" />
      <div>
        <h3>What’s included</h3>
        <p>{planContents}</p>
      </div>
    </div>
  );
}

const unavailableLabels = {
  offline: "Offline",
  checking: "Checking…",
  failed: "Try again",
  ready: "Unavailable",
};

export function MonthlyCatalog({ page = false }: { page?: boolean }) {
  const { listings, status, retry } = useMonthlyPlans();
  const checking = status === "checking";
  const failed = status === "failed";
  const Heading = page ? "h1" : "h2";
  return (
    <section id="pricing" className="lx monthly-catalog" aria-labelledby="catalog-heading">
      <div className="container-lx">
        <header>
          <p className="eyebrow">Weight loss</p>
          <Heading id="catalog-heading">Monthly plans by medication</Heading>
          <p className="lead">Compare prices by form and strength. {doseDisclosure}</p>
        </header>
        <div className="monthly-grid" aria-busy={checking}>
          {monthlyPlans.map((plan) => {
            const rates = listings?.find((item) => item.id === plan.id)?.rates;
            const available = rates?.some((rate) => availableRate(rate));
            return (
              <article key={plan.id} className="monthly-card" data-plan={plan.id}>
                <PlanIllustration plan={plan} />
                <h3>
                  {plan.name} <span>{plan.form}</span>
                </h3>
                <p>{plan.description}</p>
                <MonthlyRates rates={rates} loading={checking} />
                {available ? (
                  <Link
                    className="btn btn-primary"
                    to="/qualify"
                    search={{ product: plan.id }}
                    aria-label={`Check availability for ${plan.name} ${plan.form}`}
                  >
                    Check availability <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    aria-label={failed ? `Try again for ${plan.name} ${plan.form}` : undefined}
                    disabled={!failed}
                    onClick={failed ? () => void retry() : undefined}
                  >
                    {unavailableLabels[status]}
                  </button>
                )}
              </article>
            );
          })}
        </div>
        <PlanContents />
      </div>
    </section>
  );
}
