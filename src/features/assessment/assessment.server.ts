import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { useSession } from "@tanstack/react-start/server";
import { STATES, type MedKey, type Track } from "@/features/catalog/legacyrx-data";
import { checkoutTrack, type CheckoutMed } from "@/features/catalog/checkout-med";
import { dateOfBirthStatus } from "./date-of-birth";

const MAX_AGE_SECONDS = 30 * 60;

type AssessmentSession = {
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

function assessmentSession() {
  // TanStack's request-scoped useSession is a server API, not a React hook.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useSession<AssessmentSession>({
    password: sessionSecret(),
    name: "legacyrx-assessment",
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
) {
  if (!hasRequiredDob(track, dateOfBirth))
    throw new Error("Enter a valid date of birth for age 18+.");
  const session = await assessmentSession();
  await session.update({
    track,
    emailDigest: emailDigest(email),
    checkoutId: randomUUID(),
    step: 2,
    expiresAt: Date.now() + MAX_AGE_SECONDS * 1000,
    // Keep the DOB in the short-lived encrypted assessment session only.
    dateOfBirth: track === "glp1" ? dateOfBirth : null,
    contact: track === "glp1" ? contact : undefined,
  });
}

export async function clearAssessment() {
  const session = await assessmentSession();
  await session.clear();
}

export async function assessmentProgress(track: Track): Promise<1 | 2 | 3> {
  const session = await assessmentSession();
  const data = session.data;
  if (
    data.track !== track ||
    !data.expiresAt ||
    data.expiresAt <= Date.now() ||
    !hasRequiredDob(track, data.dateOfBirth)
  )
    return 1;
  return data.step === 2 || data.step === 3 ? data.step : 1;
}

export async function finishAssessment(track: Track) {
  const session = await assessmentSession();
  const data = session.data;
  if (
    data.track !== track ||
    (data.step !== 2 && data.step !== 3) ||
    !data.emailDigest ||
    !hasRequiredDob(track, data.dateOfBirth) ||
    !data.expiresAt ||
    data.expiresAt <= Date.now()
  ) {
    throw new Error("Complete the first assessment step again.");
  }
  await session.update({ ...data, step: 3 });
}

async function completedAssessment(med: CheckoutMed, email: string) {
  const session = await assessmentSession();
  const data = session.data;
  const track = checkoutTrack(med);
  if (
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

export async function requireCompletedAssessment(med: MedKey, email: string) {
  const data = await completedAssessment(med, email);
  return data.track === "glp1" ? (data.dateOfBirth ?? undefined) : undefined;
}

export async function completedBelugaContact(med: CheckoutMed, email: string) {
  const data = await completedAssessment(med, email);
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
