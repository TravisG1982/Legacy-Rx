import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { FunnelShell } from "@/components/layout/FunnelShell";
import { AssessmentLoading, QualifyPage } from "./QualifyPage";
import { StateSelect } from "./StateSelect";
import { AvailabilityStatus } from "./MonthlyAssessment";
import { useSessionUserId } from "@/features/auth/use-session-user-id";
import { belugaStates, belugaStateCodes } from "@/features/catalog/beluga-states";
import {
  coversState,
  doseDisclosure,
  planContents,
  monthlyPlans,
  startingRate,
  type PlanId,
} from "@/features/catalog/monthly-plans";
import { MonthlyRates } from "@/features/catalog/MonthlyCatalog";
import { useMonthlyPlans } from "@/features/catalog/use-monthly-plans";
import { rememberPreference, savedPreference } from "./plan-preference";

export function WeightLossPreference({
  product,
  assessing,
}: {
  product?: PlanId;
  assessing: boolean;
}) {
  const navigate = useNavigate({ from: "/qualify" });
  const [chosen, setChosen] = useState<PlanId | undefined>(product);
  const [state, setState] = useState("");
  const [attempt, setAttempt] = useState(0);
  const userId = useSessionUserId();
  const catalog = useMonthlyPlans();

  // Consume inbound card URLs once. Subsequent Back/Forward entries contain
  // no medication, so a signed-out user cannot restore it from history.
  useEffect(() => {
    if (product) {
      rememberPreference(product);
      setChosen(product);
      void navigate({ search: {}, replace: true, resetScroll: false });
      return;
    }
    if (chosen) return;
    const saved = savedPreference();
    if (saved) setChosen(saved);
    else if (assessing) void navigate({ search: {}, replace: true });
  }, [product, assessing, navigate, chosen]);

  const plan = monthlyPlans.find((item) => item.id === chosen);
  const listing = catalog.listings?.find((item) => item.id === chosen);
  const starting = startingRate(listing);
  const stateCode = belugaStateCodes[state];
  const canStart = coversState(listing, stateCode);
  if (assessing) {
    if (!plan) return <AssessmentLoading />;
    return (
      <QualifyPage
        key={plan.id + attempt}
        monthly={{
          plan,
          state,
          onStateChange: setState,
          catalog,
          listing,
          canStart,
          restart: () => setAttempt((previous) => previous + 1),
        }}
      />
    );
  }

  return (
    <FunnelShell title="Choose a weight loss plan">
      <p className="qsub">{doseDisclosure} Check coverage and complete a preliminary assessment.</p>
      <div className="my-4 grid grid-cols-2 gap-2" role="group" aria-label="Medication and form">
        {monthlyPlans.map((plan) => (
          <button
            key={plan.id}
            type="button"
            onClick={() => {
              rememberPreference(plan.id);
              setChosen(plan.id);
            }}
            aria-pressed={chosen === plan.id}
            className={`rounded-xl border p-3 text-center text-sm ${chosen === plan.id ? "border-primary bg-primary text-white" : "border-border text-ink hover:border-primary"}`}
          >
            <strong className="block">{plan.name}</strong> {plan.form}
          </button>
        ))}
      </div>
      <StateSelect
        id="plan-state"
        label="Where do you live?"
        states={belugaStates}
        value={state}
        onChange={setState}
      />
      <AvailabilityStatus listing={listing} state={state} catalog={catalog} />
      <div className="rounded-xl border border-border px-4 py-3">
        {chosen ? (
          <MonthlyRates
            rates={starting ? [starting] : undefined}
            state={stateCode}
            loading={catalog.status === "checking"}
          />
        ) : (
          <div className="monthly-price flex flex-col justify-center gap-2 text-sm text-ink">
            <h2 className="text-lg">What’s included</h2>
            <p>{planContents}</p>
          </div>
        )}
      </div>
      <button
        type="button"
        className="btn btn-primary btn-block mt-4"
        disabled={!canStart}
        onClick={() => void navigate({ search: { program: "monthly" } })}
      >
        Start assessment →
      </button>
      <div className="mt-4 flex min-h-6 flex-wrap justify-between gap-2 text-sm underline-offset-2">
        <Link className="underline" to="/medications">
          Compare all plans
        </Link>
        {userId === null && (
          <a href="/auth?next=%2Fqualify" className="underline">
            Sign in
          </a>
        )}
      </div>
    </FunnelShell>
  );
}
