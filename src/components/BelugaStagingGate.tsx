import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type ReactNode } from "react";
import {
  getBelugaStagingVisits,
  refreshBelugaStagingVisit,
  startBelugaStagingVisit,
  type BelugaStagingAssessment,
  type BelugaStagingSlot,
  type BelugaStagingVisits,
} from "../lib/beluga-staging.functions";

export type BelugaStagingAssessmentActions = {
  slot: BelugaStagingSlot;
  submit: (assessment: BelugaStagingAssessment) => Promise<void>;
  back: () => void;
};

export function BelugaStagingGate({
  renderAssessment,
}: {
  renderAssessment: (actions: BelugaStagingAssessmentActions) => ReactNode;
}) {
  const load = useServerFn(getBelugaStagingVisits);
  const create = useServerFn(startBelugaStagingVisit);
  const refresh = useServerFn(refreshBelugaStagingVisit);
  const [visits, setVisits] = useState<BelugaStagingVisits | null>();
  const [slot, setSlot] = useState<BelugaStagingSlot | null>(null);
  const [checking, setChecking] = useState<BelugaStagingSlot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    load()
      .then((result) => {
        if (active) setVisits(result);
      })
      .catch(() => {
        if (active) setVisits(null);
      });
    return () => {
      active = false;
    };
  }, [load]);

  async function check(number: BelugaStagingSlot) {
    setChecking(number);
    setError(null);
    try {
      const visit = await refresh({ data: number });
      setVisits((current) => (current ? { ...current, [number]: visit } : current));
    } catch {
      setError("Beluga could not confirm the visit right now. Check this visit again later.");
    } finally {
      setChecking(null);
    }
  }

  return (
    <main className={slot === null ? "funnel" : undefined}>
      {visits && slot !== null ? (
        renderAssessment({
          slot,
          back: () => setSlot(null),
          submit: async (assessment) => {
            const visit = await create({ data: { ...assessment, slot } });
            setVisits((current) => (current ? { ...current, [slot]: visit } : current));
            setSlot(null);
          },
        })
      ) : (
        <div className="funnel-card wide">
          <h1 className="qcard-title">Beluga staging visits</h1>
          {visits === undefined && <p role="status">Checking access…</p>}
          {visits === null && (
            <p role="alert">
              Staging access is unavailable.{" "}
              <a href="/auth" target="_blank" rel="noreferrer">
                Sign in
              </a>{" "}
              with the approved QA account, then reload this page.
            </p>
          )}
          {visits && (
            <>
              <p className="qsub">
                Use synthetic patient details and an approved US mobile number.
              </p>
              {([1, 2] as const).map((number) => {
                const visit = visits[number];
                return (
                  <section
                    key={number}
                    aria-labelledby={`beluga-visit-${number}`}
                    className="field"
                  >
                    <h2 id={`beluga-visit-${number}`}>Visit {number}</h2>
                    {visit && (
                      <p>
                        Master ID <code>{visit.masterId}</code>
                      </p>
                    )}
                    {(!visit || visit.status === "pending") && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => setSlot(number)}
                      >
                        {visit ? "Resume assessment" : "Start assessment"}
                      </button>
                    )}
                    {visit?.status === "uncertain" && (
                      <>
                        <p>Waiting for Beluga to confirm creation.</p>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={checking !== null}
                          onClick={() => void check(number)}
                        >
                          {checking === number ? "Checking…" : "Check visit status"}
                        </button>
                      </>
                    )}
                    {visit?.status === "failed" && (
                      <p>
                        Beluga rejected this visit. Review the staging setup before starting another
                        batch.
                      </p>
                    )}
                    {visit?.status === "created" &&
                      (visit.formLink ? (
                        <a
                          className="btn btn-primary"
                          href={visit.formLink}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open Beluga form
                        </a>
                      ) : (
                        <>
                          <p>
                            Beluga confirmed the visit. If the form link is still missing, ask
                            Beluga for the link using this master ID.
                          </p>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={checking !== null}
                            onClick={() => void check(number)}
                          >
                            {checking === number ? "Checking…" : "Check for saved form link"}
                          </button>
                        </>
                      ))}
                  </section>
                );
              })}
              {error && <p role="alert">{error}</p>}
            </>
          )}
        </div>
      )}
    </main>
  );
}
