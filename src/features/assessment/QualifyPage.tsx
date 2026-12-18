import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { FunnelShell } from "@/components/layout/FunnelShell";
import { LoadingState } from "@/components/PageLoading";
import { Skeleton } from "@/components/ui/skeleton";
import { CONTRAINDICATIONS } from "@/features/catalog/legacyrx-data";
import { rememberCheckoutEmail } from "./plan-preference";
import type { FunnelStep } from "./funnel-store";
import { StateSelect } from "./StateSelect";
import { focusFirstStep1Error, validateStep1Fields, type Step1Errors } from "./qualify-step1";
import {
  getAssessmentProgress,
  invalidateAssessment,
  submitAssessmentStep1,
  submitAssessmentStep2,
} from "./assessment.functions";
import { dateOfBirthStatus } from "./date-of-birth";
import { assessmentStart } from "./assessment-search";
import {
  AvailabilityStatus,
  MonthlyAssessmentHeader,
  MonthlyAssessmentComplete,
  type MonthlySelection,
} from "./MonthlyAssessment";
import { belugaStates } from "@/features/catalog/beluga-states";

const route = getRouteApi("/qualify");

export function AssessmentLoading() {
  return (
    <FunnelShell pct={25}>
      <LoadingState label="Checking your assessment" className="space-y-3">
        <Skeleton className="h-7 w-48 max-w-full" />
        <div className="space-y-2">
          <Skeleton className="h-4 w-56 max-w-full" />
          <Skeleton className="h-12" />
        </div>
        <Skeleton className="h-14 rounded-full" />
      </LoadingState>
    </FunnelShell>
  );
}

export function QualifyPage({ monthly }: { monthly?: MonthlySelection }) {
  const product = monthly?.plan.id;
  const navigate = useNavigate({ from: "/qualify" });
  const search = route.useSearch();
  const getProgress = useServerFn(getAssessmentProgress);
  const submitStep1 = useServerFn(submitAssessmentStep1);
  const submitStep2 = useServerFn(submitAssessmentStep2);
  const clearProgress = useServerFn(invalidateAssessment);
  const [verifiedStep, setVerifiedStep] = useState<FunnelStep | null>(null);
  const [checkout, setCheckout] =
    useState<Awaited<ReturnType<typeof getProgress>>["checkout"]>(null);
  const [progressError, setProgressError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const step: FunnelStep =
    verifiedStep === null ? 1 : (Math.min(search.step ?? 1, verifiedStep) as FunnelStep);
  const [recoveryState, setRecoveryState] = useState("");
  const state = monthly?.state ?? recoveryState;
  const setState = monthly?.onStateChange ?? setRecoveryState;
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [onGlp1, setOnGlp1] = useState<string | null>(null);
  const [emailConsent, setEmailConsent] = useState(false);
  const [emailMarketingConsent, setEmailMarketingConsent] = useState(false);
  const [smsConsent, setSmsConsent] = useState(false);
  const [smsMarketing, setSmsMarketing] = useState(false);
  const [errors1, setErrors1] = useState<Step1Errors>({});
  // Step 2 state
  const firstCondition = useRef<HTMLInputElement>(null);
  const [none, setNone] = useState(false);
  const [conds, setConds] = useState<Set<number>>(new Set());
  const [step2Error, setStep2Error] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setVerifiedStep(null);
    setProgressError(false);
    setCheckout(null);
    getProgress({ data: { track: "glp1", product, offerId: search.offer } })
      .then(({ step: allowed, checkout, restart }) => {
        if (!active) return;
        if (restart) {
          void navigate({ search: { product: restart }, replace: true });
          return;
        }
        setCheckout(checkout);
        if (checkout?.email) setEmail(checkout.email);
        setVerifiedStep(allowed);
      })
      .catch(() => {
        if (active) setProgressError(true);
      });
    return () => {
      active = false;
    };
  }, [product, getProgress, search.offer, navigate]);

  useEffect(() => {
    if (verifiedStep !== null && (search.step ?? 1) > verifiedStep) {
      navigate({
        search: (prev) => ({ ...prev, step: verifiedStep === 1 ? undefined : verifiedStep }),
        replace: true,
      });
    }
  }, [search.step, verifiedStep, navigate]);

  function toggleCond(i: number) {
    setNone(false);
    setStep2Error(null);
    setConds((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  }

  async function resetAssessment(action: "decline" | "retake") {
    if (submitting) return;
    setSubmitting(true);
    try {
      await clearProgress({ data: product ? "monthly" : undefined });
      const start = assessmentStart(search);
      if (action === "retake" && monthly) {
        await navigate({ search: start, replace: true });
        monthly.restart();
        return;
      }
      await navigate({ to: "/not-eligible", search: start });
    } catch {
      toast.error("Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function validateStep1() {
    if (submitting || verifiedStep === null) return;
    const dobStatus = dateOfBirthStatus(dateOfBirth);
    if (dobStatus === "underage") return resetAssessment("decline");
    if (monthly && !monthly.canStart) return;
    const values = {
      state,
      firstName,
      lastName,
      email,
      phone,
      onGlp1,
      emailConsent,
      emailMarketingConsent,
      smsConsent,
      smsMarketing,
      dateOfBirth,
    };
    const e = validateStep1Fields(values);
    setErrors1(e);
    if (Object.keys(e).length > 0) {
      focusFirstStep1Error(e);
      return;
    }
    if (!emailConsent || (onGlp1 !== "yes" && onGlp1 !== "no")) return;
    setSubmitting(true);
    try {
      await submitStep1({
        data: { ...values, track: "glp1", product, age18: "yes", onGlp1, emailConsent },
      });
      if (checkout?.mode === "live" && !checkout.email) rememberCheckoutEmail(email.trim());
      setVerifiedStep(2);
      navigate({ search: { ...assessmentStart(search), step: 2 } });
    } catch {
      if (monthly) void monthly.catalog.retry();
      toast.error("We couldn't save your assessment. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  // On a reload the state stays in the encrypted session. The server also
  // rechecks coverage before accepting the screening.
  const checkCoverage = monthly && (monthly.state ? !monthly.canStart : !monthly.catalog.listings);
  async function validateStep2() {
    if (submitting || verifiedStep === null || verifiedStep < 2) return;
    if (none) {
      if (checkCoverage) return;
      setStep2Error(null);
      setSubmitting(true);
      try {
        const completed = await submitStep2({
          data: { track: "glp1", product, none: true, conditions: [...conds] },
        });
        setCheckout(completed.checkout);
        setVerifiedStep(3);
        if (search.order) {
          await navigate({ to: "/checkout/result", search: { order: search.order } });
        } else {
          await navigate({ search: (prev) => ({ ...prev, step: 3 }) });
        }
      } catch {
        if (monthly) void monthly.catalog.retry();
        setStep2Error("We couldn't save your screening. Please try again.");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    // User selected one or more contraindications, or selected nothing.
    if (conds.size > 0) return resetAssessment("decline");
    setStep2Error('Please select "None of these apply to me" to continue.');
    toast.error("Please select an option to continue.");
    firstCondition.current?.focus();
  }

  if (progressError)
    return (
      <FunnelShell title="Assessment unavailable">
        <p role="alert">We couldn’t verify your assessment. Reload the page to try again.</p>
        <Link to="/qualify" search={{}} className="btn btn-ghost mt-4">
          Back to plans
        </Link>
      </FunnelShell>
    );
  if (verifiedStep === null || search.offer) return <AssessmentLoading />;

  if (step === 3 && search.order)
    return (
      <FunnelShell pct={100} title="Assessment complete">
        <Link className="btn btn-primary" to="/checkout/result" search={{ order: search.order }}>
          Return to order
        </Link>
      </FunnelShell>
    );

  if (step === 3 && monthly)
    return (
      <MonthlyAssessmentComplete
        plan={monthly.plan}
        checkout={checkout}
        onRetake={() => void resetAssessment("retake")}
        busy={submitting}
      />
    );

  return (
    <FunnelShell pct={step * 33} wide={false}>
      {monthly && <MonthlyAssessmentHeader plan={monthly.plan} />}
      {step === 1 && (
        <div>
          <h2 className="qcard-title">Which state do you live in?</h2>
          <p className="qsub">This helps us connect you with a licensed provider in your state.</p>
          <StateSelect
            id="qualify-state"
            label="State"
            states={belugaStates}
            value={state}
            error={errors1.state}
            onChange={(value) => {
              setState(value);
              setErrors1((errors) => ({ ...errors, state: undefined }));
            }}
          />
          {monthly && <AvailabilityStatus {...monthly} />}
          <div className="lx-grid grid-2">
            <div className="field" data-field="firstName">
              <label htmlFor="qualify-first-name">First Name</label>
              <input
                id="qualify-first-name"
                autoComplete="given-name"
                placeholder="John"
                value={firstName}
                onChange={(e) => {
                  setFirstName(e.target.value);
                  setErrors1((p) => ({ ...p, firstName: undefined }));
                }}
                className={errors1.firstName ? "invalid" : undefined}
              />
              {errors1.firstName && <div className="field-error">{errors1.firstName}</div>}
            </div>
            <div className="field" data-field="lastName">
              <label htmlFor="qualify-last-name">Last Name</label>
              <input
                id="qualify-last-name"
                autoComplete="family-name"
                placeholder="Smith"
                value={lastName}
                onChange={(e) => {
                  setLastName(e.target.value);
                  setErrors1((p) => ({ ...p, lastName: undefined }));
                }}
                className={errors1.lastName ? "invalid" : undefined}
              />
              {errors1.lastName && <div className="field-error">{errors1.lastName}</div>}
            </div>
          </div>
          <div className="field" data-field="email">
            <label htmlFor="qualify-email">Email</label>
            <input
              id="qualify-email"
              readOnly={!!checkout?.email}
              type="email"
              autoComplete="email"
              placeholder="john@example.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setErrors1((p) => ({ ...p, email: undefined }));
              }}
              className={errors1.email ? "invalid" : undefined}
            />
            {errors1.email && <div className="field-error">{errors1.email}</div>}
          </div>
          <label className="check-row" data-field="emailConsent" style={{ margin: "4px 0 16px" }}>
            <input
              type="checkbox"
              checked={emailConsent}
              onChange={(e) => {
                setEmailConsent(e.target.checked);
                setErrors1((p) => ({ ...p, emailConsent: undefined }));
              }}
            />
            <span>
              I understand that LegacyRX will email me about my assessment, clinician
              correspondence, account, and order at the address above. These emails are needed to
              complete my request.
            </span>
          </label>
          {errors1.emailConsent && <div className="field-error">{errors1.emailConsent}</div>}

          <label className="check-row" style={{ margin: "4px 0 16px" }}>
            <input
              type="checkbox"
              checked={emailMarketingConsent}
              onChange={(e) => setEmailMarketingConsent(e.target.checked)}
            />
            <span>
              I would also like to receive optional marketing emails from LegacyRX. This is not
              required to continue.
            </span>
          </label>

          <div className="field" data-field="phone">
            <label htmlFor="qualify-phone">Phone Number</label>
            <input
              id="qualify-phone"
              type="tel"
              autoComplete="tel"
              placeholder="(555) 123-4567"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setErrors1((p) => ({ ...p, phone: undefined }));
              }}
              className={errors1.phone ? "invalid" : undefined}
            />
            {errors1.phone && <div className="field-error">{errors1.phone}</div>}
          </div>

          <div className="field" data-field="dateOfBirth">
            <label htmlFor="qualify-dob">Date of birth</label>
            <input
              id="qualify-dob"
              type="date"
              autoComplete="bday"
              required
              value={dateOfBirth}
              onChange={(e) => {
                setDateOfBirth(e.target.value);
                setErrors1((previous) => ({ ...previous, dateOfBirth: undefined }));
              }}
              className={errors1.dateOfBirth ? "invalid" : undefined}
              aria-invalid={Boolean(errors1.dateOfBirth)}
              aria-describedby={errors1.dateOfBirth ? "qualify-dob-error" : undefined}
            />
            {errors1.dateOfBirth && (
              <div id="qualify-dob-error" className="field-error">
                {errors1.dateOfBirth}
              </div>
            )}
          </div>
          <p id="qualify-medication-question" style={{ fontWeight: 600, margin: "18px 0 6px" }}>
            Are you currently taking a GLP-1 medication?
          </p>
          <div
            className="yesno"
            data-field="onGlp1"
            role="group"
            aria-labelledby="qualify-medication-question"
          >
            <button
              type="button"
              aria-pressed={onGlp1 === "yes"}
              className={`opt ${onGlp1 === "yes" ? "selected" : ""}`}
              onClick={() => {
                setOnGlp1("yes");
                setErrors1((p) => ({ ...p, onGlp1: undefined }));
              }}
            >
              Yes
              <span className="optcheck" aria-hidden="true">
                ✓
              </span>
            </button>
            <button
              type="button"
              aria-pressed={onGlp1 === "no"}
              className={`opt ${onGlp1 === "no" ? "selected" : ""}`}
              onClick={() => {
                setOnGlp1("no");
                setErrors1((p) => ({ ...p, onGlp1: undefined }));
              }}
            >
              No
              <span className="optcheck" aria-hidden="true">
                ✓
              </span>
            </button>
          </div>
          {errors1.onGlp1 && <div className="field-error">{errors1.onGlp1}</div>}

          <label className="check-row" data-field="smsConsent" style={{ marginTop: 16 }}>
            <input
              type="checkbox"
              checked={smsConsent}
              onChange={(e) => setSmsConsent(e.target.checked)}
            />
            <span>
              I consent to receive transactional text messages from LegacyRX regarding my account,
              including reminders to complete my signup, order updates, and support messages.
              Message &amp; data rates may apply. Reply STOP to opt out, HELP for help. Consent is
              not a condition of purchase.
            </span>
          </label>

          <label className="check-row" style={{ marginTop: 12 }}>
            <input
              type="checkbox"
              checked={smsMarketing}
              onChange={(e) => setSmsMarketing(e.target.checked)}
            />
            <span>
              I consent to receive marketing text messages from LegacyRX regarding promotions and
              special offers. Message frequency varies. Message and data rates may apply. Reply HELP
              for assistance or STOP to opt out.
            </span>
          </label>

          <p
            className="lx-muted"
            style={{ textAlign: "center", fontSize: ".82rem", marginTop: 14 }}
          >
            By clicking "Continue" you consent to our{" "}
            <Link to="/telehealth-consent" style={{ textDecoration: "underline" }}>
              Telehealth
            </Link>
            ,{" "}
            <Link to="/privacy-policy" style={{ textDecoration: "underline" }}>
              Privacy Policy
            </Link>{" "}
            and{" "}
            <Link to="/terms-of-use" style={{ textDecoration: "underline" }}>
              Terms
            </Link>
            .
          </p>
          <div className="funnel-sticky-bar">
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              onClick={validateStep1}
              disabled={submitting || (!!monthly && !monthly.canStart)}
            >
              {submitting ? "Saving…" : "Continue"}
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div>
          <h2 className="qcard-title">Do any of these apply to you?</h2>
          <p className="qsub">This helps our doctors ensure your safety.</p>
          <label className={`none-card ${none ? "selected" : ""}`}>
            <input
              ref={firstCondition}
              type="checkbox"
              checked={none}
              onChange={(event) => {
                setNone(event.target.checked);
                if (event.target.checked) setConds(new Set());
                setStep2Error(null);
              }}
            />
            <div>
              <strong>None of these apply to me</strong>
              <br />
              <span className="lx-muted" style={{ fontSize: ".85rem" }}>
                Most people select this option
              </span>
            </div>
          </label>
          <div className="divider-or">Or check any that apply</div>

          {CONTRAINDICATIONS.map((c, i) => (
            <label key={i} className="check-row">
              <input type="checkbox" checked={conds.has(i)} onChange={() => toggleCond(i)} />
              <span>{c}</span>
            </label>
          ))}
          {checkCoverage && monthly && <AvailabilityStatus {...monthly} />}
          {step2Error && (
            <div className="field-error" style={{ marginTop: 10 }}>
              {step2Error}
            </div>
          )}
          <div className="funnel-sticky-bar">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={submitting}
              onClick={() => navigate({ search: (prev) => ({ ...prev, step: undefined }) })}
            >
              ← Back
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              onClick={validateStep2}
              disabled={submitting || (none && !!checkCoverage)}
            >
              {submitting ? "Saving…" : "Continue"}
            </button>
          </div>
        </div>
      )}
    </FunnelShell>
  );
}
