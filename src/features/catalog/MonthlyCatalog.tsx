import { Link } from "@tanstack/react-router";
import { ArrowRight, Check } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMonthlyPrice } from "./branded-pricing";
import {
  availableRate,
  doseDisclosure,
  hasStartingRate,
  monthlyPlans,
  planContents,
  type MonthlyRate,
} from "./monthly-plans";
import { PlanIllustration } from "./PlanIllustration";
import { useMonthlyPlans } from "./use-monthly-plans";
import "./monthly-catalog.css";

const catalogPriceRows = 6;

function MonthlyRatesSkeleton({ rows }: { rows: number }) {
  return (
    <div role="status" aria-label="Loading monthly prices" className="monthly-rates">
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className={
            index === 0
              ? "monthly-placeholder-row monthly-starting-rate"
              : "monthly-placeholder-row"
          }
        >
          <div className="flex items-center gap-1.5">
            <Skeleton className="h-3 w-11" />
            {index === 0 && <Skeleton className="h-3 w-16" />}
          </div>
          <Skeleton className="h-3 w-9" />
        </div>
      ))}
    </div>
  );
}

export function MonthlyRates({
  rates,
  state,
  loading,
  minimumRows = 1,
}: {
  rates?: MonthlyRate[];
  state?: string;
  loading: boolean;
  minimumRows?: number;
}) {
  return (
    <div
      className="monthly-price"
      style={{ minBlockSize: `calc(${minimumRows + 1} * var(--monthly-price-row-height) + 1px)` }}
    >
      <div className="monthly-label">
        <span>Strength</span>
        <span>Per month</span>
      </div>
      {loading ? (
        <MonthlyRatesSkeleton rows={minimumRows} />
      ) : rates?.length ? (
        <dl className="monthly-rates">
          {rates.map((rate) => (
            <div
              key={rate.strength}
              className={rate.starting ? "monthly-starting-rate" : undefined}
            >
              <dt>
                {rate.strength} {rate.starting && <span>Starting dose</span>}
              </dt>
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
            const listing = listings?.find((item) => item.id === plan.id);
            const available = hasStartingRate(listing);
            return (
              <article key={plan.id} className="monthly-card" data-plan={plan.id}>
                <PlanIllustration plan={plan} />
                <h3>
                  {plan.name} <span>{plan.form}</span>
                </h3>
                <p>{plan.description}</p>
                <MonthlyRates
                  rates={listing?.rates}
                  loading={checking}
                  minimumRows={catalogPriceRows}
                />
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
