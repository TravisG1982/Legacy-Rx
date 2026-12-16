import { z } from "zod";
import { dateOfBirthStatus } from "@/features/assessment/date-of-birth.ts";
import { STATE_CODES } from "@/features/catalog/legacyrx-data.ts";
import type { BelugaCreationErrorCode } from "./beluga-visit-diagnostics";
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
  state: z.string().refine((state) => Object.hasOwn(STATE_CODES, state)),
  dateOfBirth: z.string().refine((dob) => dateOfBirthStatus(dob) === "adult"),
  pharmacyId: nonempty,
  patientPreference: z.array(belugaPreferenceSchema).min(1),
});

export type BelugaIntake = z.input<typeof belugaIntakeSchema>;
export const belugaMasterIdSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);

const formLinkSchema = z
  .string()
  .max(8192)
  .url()
  .refine((value) => {
    const link = new URL(value);
    return value.startsWith("https://") && !link.username && !link.password;
  });
const createdSchema = z.object({
  status: z.literal(200),
  data: z.object({ masterId: belugaMasterIdSchema, formLink: formLinkSchema }),
});
const readbackSchema = z.object({
  status: z.literal(200),
  masterId: belugaMasterIdSchema,
  visitStatus: z.enum(["active", "pending", "admin", "resolved", "holding", "canceled"]),
  updateTimestamp: z.string().datetime().optional(),
  resolvedStatus: z.enum(["open", "closed"]).optional(),
});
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
      state: STATE_CODES[state],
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
  | { state: "created"; formLink: string }
  | { state: "uncertain" | "rejected"; reason: BelugaCreationErrorCode };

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
      signal: AbortSignal.timeout(15_000),
    });
  }

  return {
    async cancelSandboxVisit(masterId: string) {
      if (!staging) throw new Error("Beluga cancellation is limited to staging.");
      const id = belugaMasterIdSchema.parse(masterId);
      try {
        const response = await request("/external/cancelVisit", {
          method: "POST",
          body: JSON.stringify({ masterId: id }),
        });
        const body: unknown = await response.json();
        const result = cancellationSchema.safeParse(body);
        if (response.ok && result.success) {
          if (result.data.outcome === "resolved") return "resolved";
          // A pre-existing cancellation is reviewed until staging confirms how it was reached.
          if (!result.data.alreadyProcessed) return "canceled";
        }
      } catch {
        // A lost response can hide a completed cancellation. Do not repeat the POST.
      }
      return "uncertain";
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
          return { state: "created", formLink: success.data.data.formLink };
        }
        const failure = errorSchema.safeParse(body);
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

    async read(masterId: string) {
      const id = belugaMasterIdSchema.safeParse(masterId);
      if (!id.success) throw new Error("Invalid Beluga visit identifier.");
      try {
        const response = await request(`/visit/externalFetch/${id.data}`);
        const body: unknown = await response.json();
        const success = readbackSchema.safeParse(body);
        if (response.ok && success.success && success.data.masterId === id.data)
          return success.data;
        const failure = errorSchema.safeParse(body);
        if (response.ok && failure.success && failure.data.error === "Visit not found") return null;
      } catch {
        // Vendor errors and response bodies can contain sensitive data.
      }
      throw new Error("Beluga visit lookup could not be verified.");
    },
  };
}
