import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { useSession } from "@tanstack/react-start/server";
import {
  STATES,
  MED_INFO,
  isMedKey,
  type Track,
  type MedKey,
} from "@/features/catalog/legacyrx-data";
import type { CheckoutMed } from "@/features/catalog/checkout-med";
import { requireMonthlyCoverage } from "@/features/catalog/monthly-plans.server";
import { initialOffer } from "@/features/catalog/tph-monthly.server";
import type { PlanId } from "@/features/catalog/monthly-plans";
import type { StripeMode } from "@/features/checkout/stripe-checkout-config.server";
import { dateOfBirthStatus } from "./date-of-birth";

type Selection = { offerId: string; mode: StripeMode };

const MAX_AGE_SECONDS = 30 * 60;

type AssessmentSession = {
  product?: PlanId;
  selection?: Selection;
  screeningState?: string;
  track?: Track;
  emailDigest?: string;
  step?: 2 | 3;
  expiresAt?: number;
  dateOfBirth?: string | null;
  checkoutId?: string;
  contact?: AssessmentContact;
};

type AssessmentContact = { firstName: string; lastName: string; phone: string; state: string };

function sessionSecret(): string {
  const secret = process.env["SESSION_SECRET"];
  if (!secret || secret.length < 32) throw new Error("Assessment session is not configured.");
  return secret;
}

function assessmentSession(monthly = false) {
  // TanStack's request-scoped useSession is a server API, not a React hook.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useSession<AssessmentSession>({
    password: sessionSecret(),
    // A public preference is not a checkout offer. Keep it separate from an
    // active checkout or paid order recovery.
    name: monthly ? "legacyrx-monthly-assessment" : "legacyrx-assessment",
    maxAge: MAX_AGE_SECONDS,
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      path: "/",
    },
  });
}

function emailDigest(email: string): string {
  return createHmac("sha256", sessionSecret())
    .update("assessment-email:v1:")
    .update(email.trim().toLowerCase())
    .digest("hex");
}

function sameDigest(a: string | undefined, b: string): boolean {
  if (!a || !/^[a-f0-9]{64}$/.test(a)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

function hasRequiredDob(track: Track, value?: string | null): boolean {
  return track !== "glp1" || dateOfBirthStatus(value ?? "") === "adult";
}

export async function beginAssessment(
  track: Track,
  email: string,
  dateOfBirth?: string,
  contact?: AssessmentContact,
  product?: PlanId,
  selection?: Selection,
) {
  if (!hasRequiredDob(track, dateOfBirth))
    throw new Error("Enter a valid date of birth for age 18+.");
  if (selection && (!product || initialOffer(selection.offerId)?.product !== product))
    throw new Error("The selected plan changed.");
  const expiresAt = Date.now() + MAX_AGE_SECONDS * 1000;
  if (product) {
    if (track !== "glp1" || !contact) throw new Error("Select a weight loss plan and state.");
    await requireMonthlyCoverage(product, contact.state);
    if (!selection) {
      // No personal details are needed to show a preliminary result.
      const session = await assessmentSession(true);
      await session.update({ track, product, screeningState: contact.state, step: 2, expiresAt });
      return;
    }
  }
  const session = await assessmentSession();
  await session.update({
    track,
    product,
    selection: selection && { offerId: selection.offerId, mode: selection.mode },
    emailDigest: emailDigest(email),
    checkoutId: randomUUID(),
    step: 2,
    expiresAt,
    // Keep the DOB in the short-lived encrypted assessment session only.
    dateOfBirth: track === "glp1" ? dateOfBirth : null,
    contact: track === "glp1" ? contact : undefined,
  });
}

export async function clearAssessment(monthly = false) {
  const session = await assessmentSession(monthly);
  await session.clear();
  if (monthly) {
    const checkout = await assessmentSession();
    if (checkout.data.selection) await checkout.clear();
  }
}

function allowedStep(
  data: AssessmentSession,
  track: Track,
  product?: PlanId,
  selection?: Selection,
) {
  if (
    data.selection?.offerId !== selection?.offerId ||
    data.selection?.mode !== selection?.mode ||
    data.product !== product ||
    data.track !== track ||
    !data.expiresAt ||
    data.expiresAt <= Date.now()
  )
    return 1;
  if (product && !selection) {
    if (track !== "glp1" || !data.screeningState) return 1;
  } else if (!data.emailDigest || !hasRequiredDob(track, data.dateOfBirth)) return 1;
  return data.step === 2 || data.step === 3 ? data.step : 1;
}

export async function assessmentProgress(
  track: Track,
  product?: PlanId,
  selection?: Selection,
): Promise<1 | 2 | 3> {
  const session = await assessmentSession(!!product && !selection);
  return allowedStep(session.data, track, product, selection);
}

export async function finishAssessment(track: Track, product?: PlanId, selection?: Selection) {
  const session = await assessmentSession(!!product && !selection);
  const data = session.data;
  if (allowedStep(data, track, product, selection) === 1) {
    throw new Error("Complete the first assessment step again.");
  }
  if (product) {
    const state = selection ? data.contact?.state : data.screeningState;
    if (!state) throw new Error("Complete the first assessment step again.");
    await requireMonthlyCoverage(product, state);
  }
  await session.update({ ...data, step: 3 });
}

async function completedAssessment(med: CheckoutMed | MedKey, email: string) {
  const session = await assessmentSession();
  const data = session.data;
  const track = isMedKey(med) ? MED_INFO[med].track : "glp1";
  if (
    (data.product && (!data.selection || med !== "branded")) ||
    data.step !== 3 ||
    data.track !== track ||
    (med !== "branded" && data.contact && !STATES.includes(data.contact.state)) ||
    !hasRequiredDob(track, data.dateOfBirth) ||
    !data.expiresAt ||
    data.expiresAt <= Date.now() ||
    !data.emailDigest ||
    !sameDigest(data.emailDigest, emailDigest(email))
  ) {
    throw new Error("Complete the assessment before starting checkout.");
  }
  return { ...data, emailDigest: data.emailDigest, expiresAt: data.expiresAt };
}

export async function requireCompletedAssessment(med: CheckoutMed | MedKey, email: string) {
  const data = await completedAssessment(med, email);
  return data.track === "glp1" ? (data.dateOfBirth ?? undefined) : undefined;
}

export async function completedBelugaContact(
  med: CheckoutMed,
  email: string,
  checkout?: { mode: "test" | "live"; offerId?: string },
) {
  const data = await completedAssessment(med, email);
  // Only a new order is bound to the selected offer. Paid recovery uses its saved snapshot.
  if (
    checkout &&
    (!data.selection ||
      checkout.mode !== data.selection.mode ||
      checkout.offerId !== data.selection.offerId)
  ) {
    throw new Error("Complete the assessment for the selected plan.");
  }
  if (data.track !== "glp1" || !data.contact || !data.dateOfBirth) {
    throw new Error("Complete the weight-loss assessment again to confirm your details.");
  }
  return { ...data.contact, email, dateOfBirth: data.dateOfBirth };
}

export async function assessmentCheckoutKey(med: CheckoutMed, email: string) {
  const data = await completedAssessment(med, email);
  // Keep assessments issued before checkoutId was added usable until their normal expiry.
  return createHmac("sha256", sessionSecret())
    .update(
      `stripe-checkout:v2:${data.checkoutId ?? data.expiresAt}:${data.emailDigest}:${data.track}`,
    )
    .digest("hex");
}
