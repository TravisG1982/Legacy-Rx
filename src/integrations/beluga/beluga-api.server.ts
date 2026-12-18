import { z } from "zod";
import { dateOfBirthStatus } from "@/features/assessment/date-of-birth.ts";
import { belugaStateCodes } from "@/features/catalog/beluga-states.ts";
import type { BelugaCreationErrorCode } from "./beluga-visit-diagnostics";
import { matchesBelugaBooking, matchesBelugaForm } from "./beluga-links.server.ts";
import { requiresSyncVisit } from "./beluga-booking.server.ts";
import {
  belugaMasterIdSchema,
  scheduledBookingDate,
  scheduledBookingEvent,
} from "./beluga-visit-schemas.ts";
import type { BelugaEnvironment } from "./beluga-webhook.server.ts";

const nonempty = z.string().trim().min(1);
export const belugaPreferenceSchema = z.object({
  name: nonempty,
  strength: nonempty,
  quantity: nonempty,
  refills: nonempty,
  medId: nonempty,
  daysSupply: nonempty.optional(),
});

export const belugaIntakeSchema = z.object({
  firstName: nonempty.max(100),
  lastName: nonempty.max(100),
  email: z.string().trim().email().max(255),
  phone: z
    .string()
    .trim()
    .max(40)
    .refine((phone) => {
      return /^[\d ().-]+$/.test(phone) && phone.replace(/\D/g, "").length === 10;
    }),
  state: z.string().refine((state) => Object.hasOwn(belugaStateCodes, state)),
  dateOfBirth: z.string().refine((dob) => dateOfBirthStatus(dob) === "adult"),
  pharmacyId: nonempty,
  patientPreference: z.array(belugaPreferenceSchema).min(1),
});

export type BelugaIntake = z.input<typeof belugaIntakeSchema>;

const createdSchema = z.object({
  status: z.literal(200),
  data: z.object({
    masterId: belugaMasterIdSchema,
    formLink: z.unknown().optional(),
    scheduleLink: z.unknown().optional(),
  }),
});
const readbackSchema = z.object({
  status: z.literal(200),
  masterId: belugaMasterIdSchema,
  visitStatus: z.enum(["active", "pending", "admin", "resolved", "holding", "canceled"]),
  pharmacyOrders: z.unknown().optional(),
  visitOutcome: z.unknown().optional(),
  updateTimestamp: z.string().datetime().optional(),
  resolvedStatus: z.enum(["open", "closed"]).optional(),
  data: z
    .object({
      visitType: z.unknown().optional(),
      rxHistory: z.unknown().optional(),
      visitOutcome: z.unknown().optional(),
      formObj: z
        .object({
          state: z.unknown().optional(),
          intakeResults: z.unknown(),
          syncVisitMetaData: z.unknown().optional(),
        })
        .optional(),
    })
    .optional(),
});
const scheduledVisit = z.object({
  triggerEvent: scheduledBookingEvent,
  scheduledDate: scheduledBookingDate,
});

const cancelledVisit = z.object({ triggerEvent: z.literal("BOOKING_CANCELLED") });

// Only initial weight-loss visits are created by this checkout. Project the
// rule from the matched visit without storing or exposing the patient's state.
function readbackSyncRequired(data: z.infer<typeof readbackSchema>["data"]) {
  if (data?.visitType === undefined) return undefined;
  if (data.visitType !== "weightloss") return false;
  const state = data.formObj?.state;
  if (typeof state !== "string" || !Object.values(belugaStateCodes).includes(state))
    return undefined;
  return requiresSyncVisit(state, { stage: "initial", visitType: data.visitType });
}

// S-118: an absent field on a valid form means no booking has been received.
// Null, malformed metadata and a missing parent are not absence signals.
function bookingStatus(data: z.infer<typeof readbackSchema>["data"], validIntake: boolean) {
  const form = data?.formObj;
  if (!form) return "unverified";
  const booking = form.syncVisitMetaData;
  if (booking === undefined) return validIntake ? "not_booked" : "unverified";
  if (cancelledVisit.safeParse(booking).success) return validIntake ? "cancelled" : "unverified";
  return scheduledVisit.safeParse(booking).success ? "scheduled" : "unverified";
}
const intakeAnswersSchema = z.array(z.object({ question: z.string().min(1), answer: z.string() }));

function intakeStatus(data: z.infer<typeof readbackSchema>["data"]) {
  const answers = intakeAnswersSchema.safeParse(data?.formObj?.intakeResults);
  if (!answers.success) return "unknown";
  return answers.data.length === 0 ? "unsubmitted" : "submitted";
}

const errorSchema = z.object({ status: z.literal(400), error: z.string() });
const cancellationSchema = z.object({
  status: z.literal(200),
  outcome: z.enum(["canceled", "resolved"]),
  alreadyProcessed: z.boolean().optional(),
});
const preCreationRejections = new Set([
  "Missing metadata",
  "Missing values",
  "State not valid",
  "firstName or lastName error",
  "Email error",
  "Address error",
  "City error",
  "State error",
  "Zip error",
  "Diagnosis error",
  "patientPreference fields error",
  "No company found",
  "Company does not have that visit type",
]);

export function buildBelugaIntake(masterId: string, input: BelugaIntake) {
  const id = belugaMasterIdSchema.safeParse(masterId);
  const intake = belugaIntakeSchema.safeParse(input);
  if (!id.success || !intake.success) throw new Error("Invalid Beluga visit input.");
  const { firstName, lastName, email, state, phone, dateOfBirth, pharmacyId, patientPreference } =
    intake.data;
  const [year, month, day] = dateOfBirth.split("-");

  return {
    formObj: {
      firstName,
      lastName,
      email,
      phone: phone.replace(/\D/g, ""),
      dob: `${month}/${day}/${year}`,
      address: "placeholder",
      city: "placeholder",
      state: belugaStateCodes[state],
      zip: "11111",
      patientPreference,
    },
    pharmacyId,
    masterId: id.data,
    company: "legacyRx",
    visitType: "weightloss",
  };
}

type Creation =
  | { state: "created"; formLink: string | null }
  | { state: "duplicate"; reason: "duplicate_master_id" }
  | { state: "uncertain" | "rejected"; reason: BelugaCreationErrorCode };

export const BELUGA_REQUEST_TIMEOUT_MS = 15_000;

export type BelugaVisitData = NonNullable<
  Awaited<ReturnType<ReturnType<typeof belugaVisitClient>["read"]>>
>;

function belugaApiKey(environment: BelugaEnvironment) {
  return process.env[
    environment === "test" ? "BELUGA_STAGING_API_KEY" : "BELUGA_PRODUCTION_API_KEY"
  ]?.trim();
}

export function belugaApiConfigured(environment: BelugaEnvironment) {
  return Boolean(belugaApiKey(environment));
}

export function belugaVisitClient(environment: BelugaEnvironment) {
  const staging = environment === "test";
  const base = staging ? "https://api-staging.belugahealth.com" : "https://api.belugahealth.com";
  const key = belugaApiKey(environment);
  if (!key) throw new Error("Beluga API credentials are not configured for this environment.");

  function request(path: string, init?: RequestInit) {
    return fetch(`${base}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
      },
      cache: "no-store",
      redirect: "error",
      signal: init?.signal ?? AbortSignal.timeout(BELUGA_REQUEST_TIMEOUT_MS),
    });
  }

  async function lookup(masterId: string, signal?: AbortSignal) {
    const id = belugaMasterIdSchema.safeParse(masterId);
    if (!id.success) throw new Error("Invalid Beluga visit identifier.");
    try {
      const response = await request(`/visit/externalFetch/${id.data}`, { signal });
      const body: unknown = await response.json();
      const success = readbackSchema.safeParse(body);
      if (response.ok && success.success && success.data.masterId === id.data) {
        return success.data;
      }
      const failure = errorSchema.safeParse(body);
      if (
        (response.ok || response.status === 400) &&
        failure.success &&
        failure.data.error === "Visit not found"
      )
        return null;
    } catch {
      // Vendor errors and response bodies can contain sensitive data.
    }
    throw new Error("Beluga visit lookup could not be verified.");
  }

  return {
    async cancelVisit(masterId: string) {
      const id = belugaMasterIdSchema.parse(masterId);
      try {
        const response = await request("/external/cancelVisit", {
          method: "POST",
          body: JSON.stringify({ masterId: id }),
        });
        const body: unknown = await response.json();
        const result = cancellationSchema.safeParse(body);
        if (response.ok && result.success) {
          return {
            outcome: result.data.outcome,
            alreadyProcessed: result.data.alreadyProcessed ?? false,
          };
        }
      } catch {
        // A lost response can hide a completed cancellation. Do not repeat the POST.
      }
      return { outcome: "uncertain", alreadyProcessed: null } as const;
    },

    async create(payload: ReturnType<typeof buildBelugaIntake>): Promise<Creation> {
      let response: Response | undefined;
      try {
        response = await request("/visit/createInitialIntake", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (!response.ok && response.status !== 400) {
          await response.body?.cancel().catch(() => {});
          return {
            state: "uncertain",
            reason:
              response.status === 401 || response.status === 403 ? "access_denied" : "http_error",
          };
        }
        const body: unknown = await response.json();
        const success = createdSchema.safeParse(body);
        if (response.ok && success.success && success.data.data.masterId === payload.masterId) {
          const { masterId, formLink, scheduleLink } = success.data.data;
          const form = matchesBelugaForm(formLink, environment, masterId) ? formLink : null;
          const booking = matchesBelugaBooking(scheduleLink, environment, masterId);
          if (form || booking) return { state: "created", formLink: form };
        }
        const failure = errorSchema.safeParse(body);
        if (failure.success && failure.data.error === "Duplicate masterId") {
          return { state: "duplicate", reason: "duplicate_master_id" };
        }
        if (failure.success && preCreationRejections.has(failure.data.error)) {
          return { state: "rejected", reason: "request_rejected" };
        }
      } catch (error) {
        if (
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError")
        ) {
          return { state: "uncertain", reason: "timeout" };
        }
        if (!response) return { state: "uncertain", reason: "network_error" };
      }

      return { state: "uncertain", reason: response?.ok ? "invalid_response" : "http_error" };
    },

    async refundVisitStatus(masterId: string, check: "refund" | "expiry" | "cancel" = "refund") {
      const visit = await lookup(masterId);
      if (!visit) return check === "expiry" ? "missing" : "unverified";
      const intake = intakeStatus(visit.data);
      if (check === "expiry" && intake === "submitted") return "submitted";
      const orders = visit.pharmacyOrders;
      const prescriptions = visit.data?.rxHistory;
      if (
        (Array.isArray(orders) && orders.length) ||
        (Array.isArray(prescriptions) && prescriptions.length)
      )
        return "pharmacy";
      // Staging omits pharmacyOrders for a canceled visit with empty rxHistory.
      // An omitted list alone, a malformed list or a missing history is insufficient.
      if (
        !Array.isArray(prescriptions) ||
        (orders !== undefined && !Array.isArray(orders)) ||
        !visit.resolvedStatus
      )
        return "unverified";
      const outcomes = [visit.visitOutcome, visit.data?.visitOutcome].filter(
        (value) => value != null,
      );
      if (check === "cancel") {
        if (
          visit.resolvedStatus !== "open" ||
          outcomes.length ||
          !["active", "pending", "holding"].includes(visit.visitStatus)
        )
          return "conflict";
        return "open";
      }
      if (check === "expiry") {
        if (outcomes.length || visit.visitStatus === "resolved" || visit.visitStatus === "admin")
          return "conflict";
        if (intake !== "unsubmitted") return "unverified";
        if (visit.visitStatus === "canceled") return "canceled";
        return visit.resolvedStatus === "open" ? "incomplete" : "conflict";
      }
      if (visit.visitStatus === "canceled") return outcomes.length ? "conflict" : "canceled";
      if (visit.visitStatus === "resolved" && visit.resolvedStatus === "closed")
        return outcomes.some((value) => value !== "referred") ? "conflict" : "resolved";
      return "unverified";
    },
    async read(masterId: string, signal?: AbortSignal) {
      const visit = await lookup(masterId, signal);
      if (!visit) return null;
      const { data, visitStatus, resolvedStatus } = visit;
      const intake = intakeStatus(data);
      return {
        intake,
        syncRequired: readbackSyncRequired(data),
        booking: bookingStatus(data, intake !== "unknown"),
        formStatus:
          visitStatus === "resolved" || visitStatus === "canceled"
            ? "closed"
            : (resolvedStatus ?? "unknown"),
      } as const;
    },
  };
}
