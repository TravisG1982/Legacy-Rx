import { supabaseAdmin } from "@/integrations/supabase/client.server.ts";
import type { Database } from "@/integrations/supabase/types";
import {
  belugaApiConfigured,
  belugaMasterIdSchema,
  belugaVisitClient,
  BELUGA_REQUEST_TIMEOUT_MS,
  buildBelugaIntake,
  hostedBelugaFormLink,
  matchesBelugaForm,
  type BelugaIntake,
} from "./beluga-api.server.ts";
import {
  belugaMasterIdForReference,
  reserveBelugaVisit,
  type BelugaEnvironment,
} from "./beluga-webhook.server.ts";

type VisitRow = Database["public"]["Tables"]["beluga_visits"]["Row"];
type VisitUpdate = Database["public"]["Tables"]["beluga_visits"]["Update"];
const visitFields =
  "master_id,environment,creation_status,creation_attempted_at,creation_error_code,creation_retry_attempted,form_link,intake_confirmed_at";
type Visit = Pick<
  VisitRow,
  | "master_id"
  | "environment"
  | "creation_status"
  | "creation_attempted_at"
  | "creation_error_code"
  | "creation_retry_attempted"
  | "form_link"
  | "intake_confirmed_at"
>;
type VisitClient = ReturnType<typeof belugaVisitClient>;
type Readback = NonNullable<Awaited<ReturnType<VisitClient["read"]>>>;
type IntakeInput = () => Promise<BelugaIntake>;
const CREATION_RETRY_DELAY_MS = 2 * BELUGA_REQUEST_TIMEOUT_MS;
const STATUS_LOOKUP_TIMEOUT_MS = 2_500;

async function loadVisit(masterId: string): Promise<Visit> {
  if (!belugaMasterIdSchema.safeParse(masterId).success)
    throw new Error("Invalid Beluga visit identifier.");
  const { data, error } = await supabaseAdmin
    .from("beluga_visits")
    .select(visitFields)
    .eq("master_id", masterId)
    .maybeSingle();
  if (error || !data) throw new Error("Beluga visit reservation unavailable.");
  return data;
}

async function transition(visit: Visit, patch: VisitUpdate): Promise<Visit | null> {
  const update = supabaseAdmin
    .from("beluga_visits")
    .update(patch)
    .eq("master_id", visit.master_id)
    .eq("environment", visit.environment)
    .eq("creation_status", visit.creation_status)
    .eq("creation_retry_attempted", visit.creation_retry_attempted);
  // Keep hosted URLs out of PostgREST query strings. A new link must not
  // overwrite a concurrent creation or a confirmed submission.
  if (visit.form_link === null) update.is("form_link", null);
  const previousFields = [
    "creation_attempted_at",
    "creation_error_code",
    "intake_confirmed_at",
  ] as const;
  for (const field of previousFields) {
    const previous = visit[field];
    if (previous === null) update.is(field, null);
    else update.eq(field, previous);
  }
  const { data, error } = await update.select(visitFields).maybeSingle();
  if (error)
    throw new Error("Beluga visit result could not be saved. Resume with the same masterId.");
  return data;
}

function result(visit: Visit, formLink: string | null = null) {
  return {
    masterId: visit.master_id,
    status: visit.creation_status,
    formLink: visit.intake_confirmed_at ? null : formLink,
    intakeSubmitted: Boolean(visit.intake_confirmed_at),
  };
}

function retryDelayElapsed(visit: Visit) {
  return (
    !visit.creation_attempted_at ||
    Date.now() - Date.parse(visit.creation_attempted_at) >= CREATION_RETRY_DELAY_MS
  );
}

async function resultForMissingVisit(checked: Visit) {
  const current = await loadVisit(checked.master_id);
  if (
    current.creation_status === "uncertain" &&
    (checked.creation_retry_attempted || checked.creation_error_code === "duplicate_master_id") &&
    current.creation_attempted_at === checked.creation_attempted_at &&
    (checked.creation_error_code || retryDelayElapsed(checked))
  ) {
    return { ...result(current), status: "retry_exhausted" as const };
  }
  return result(current);
}

function openFormLink(visit: Visit) {
  const { form_link, environment, master_id } = visit;
  if (form_link && matchesBelugaForm(form_link, environment, master_id)) return form_link;
  return hostedBelugaFormLink(environment, master_id);
}

async function recordReadback(visit: Visit, readback: Readback) {
  const confirmedAt = new Date().toISOString();
  const canOpen = readback.formStatus === "open" && readback.intake === "unsubmitted";
  let current = visit;
  // The POST can finish while the lookup is in flight. Reapply verified
  // evidence to the current row without overwriting a recorded submission.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (current.intake_confirmed_at || current.creation_status === "failed") return result(current);
    const formLink = canOpen ? openFormLink(current) : null;
    const patch: VisitUpdate = {};
    if (current.creation_status === "uncertain") {
      patch.creation_status = "created";
      patch.beluga_created_at = confirmedAt;
    }
    if (formLink && formLink !== current.form_link) {
      patch.form_link = formLink;
      patch.creation_error_code = null;
    }
    if (readback.intake === "submitted") {
      patch.intake_confirmed_at = confirmedAt;
      patch.form_link = null;
    }
    if (Object.keys(patch).length === 0) return result(current, formLink);

    const saved = await transition(current, patch);
    if (saved) return result(saved, formLink);
    current = await loadVisit(visit.master_id);
  }
  return result(current);
}

async function attemptCreation(visit: Visit, client: VisitClient, input: IntakeInput) {
  const retry = visit.creation_status === "uncertain";
  const payload = buildBelugaIntake(visit.master_id, await input());
  const claimed = await transition(visit, {
    creation_status: "uncertain",
    creation_attempted_at: new Date().toISOString(),
    creation_retry_attempted: retry,
    creation_error_code: null,
  });
  if (!claimed) return result(await loadVisit(visit.master_id));

  const creation = await client.create(payload);
  const saved = await transition(
    claimed,
    creation.state === "created"
      ? {
          creation_status: "created",
          beluga_created_at: new Date().toISOString(),
          form_link: creation.formLink,
        }
      : {
          creation_status: creation.state === "rejected" ? "failed" : "uncertain",
          creation_error_code: creation.reason,
        },
  );
  if (saved && creation.state === "created") return result(saved, creation.formLink);
  const current = saved ?? (await loadVisit(visit.master_id));
  if (current.creation_status === "failed" || current.intake_confirmed_at) return result(current);
  const readback = await client.read(visit.master_id);
  return readback ? recordReadback(current, readback) : resultForMissingVisit(current);
}

async function resumeVisit(visit: Visit, input: IntakeInput) {
  if (visit.creation_status === "failed" || visit.intake_confirmed_at) return result(visit);
  const client = belugaVisitClient(visit.environment);
  if (visit.creation_status === "pending") return attemptCreation(visit, client, input);

  // A missing read taken while the original request could be in flight is stale.
  // Only a later request can acquire the single retry using the same reservation.
  const canRetry =
    visit.creation_status === "uncertain" &&
    !visit.creation_retry_attempted &&
    visit.creation_error_code !== "duplicate_master_id" &&
    retryDelayElapsed(visit);
  const readback = await client.read(visit.master_id);
  if (readback) return recordReadback(visit, readback);
  if (canRetry) return attemptCreation(visit, client, input);
  return resultForMissingVisit(visit);
}

async function findBelugaOrderVisit(orderId: string, environment: BelugaEnvironment) {
  const { data, error } = await supabaseAdmin
    .from("beluga_visits")
    .select(visitFields)
    .eq("master_id", belugaMasterIdForReference(orderId))
    .eq("order_id", orderId)
    .eq("environment", environment)
    .maybeSingle();
  if (error) throw new Error("Beluga visit reservation unavailable.");
  return data;
}

export type IntakeReconciliation = "submitted" | "retry_exhausted" | "review" | "unknown";

export async function reconcileBelugaOrderIntake(
  orderId: string,
  environment: BelugaEnvironment,
): Promise<IntakeReconciliation> {
  if (!belugaApiConfigured(environment)) return "unknown";
  try {
    const visit = await findBelugaOrderVisit(orderId, environment);
    if (!visit || visit.creation_status === "pending") return "unknown";
    if (visit.creation_status === "failed") return "review";
    if (visit.intake_confirmed_at) return "submitted";

    const client = belugaVisitClient(environment);
    const readback = await client.read(
      visit.master_id,
      AbortSignal.timeout(STATUS_LOOKUP_TIMEOUT_MS),
    );
    if (readback && readback.intake !== "submitted") {
      return readback.formStatus === "closed" ? "review" : "unknown";
    }
    const outcome = readback
      ? await recordReadback(visit, readback)
      : await resultForMissingVisit(visit);
    if (outcome.intakeSubmitted) return "submitted";
    return outcome.status === "retry_exhausted" ? "retry_exhausted" : "unknown";
  } catch {
    // Visit data is supplemental to the locally confirmed payment and webhook state.
    return "unknown";
  }
}

export async function continueBelugaOrderVisit(
  orderId: string,
  environment: BelugaEnvironment,
  input: IntakeInput,
) {
  const existing = await findBelugaOrderVisit(orderId, environment);
  if (existing) return resumeVisit(existing, input);
  const intake = await input();

  let masterId: string;
  try {
    masterId = await reserveBelugaVisit({ environment, orderId });
  } catch (error) {
    const persisted = await findBelugaOrderVisit(orderId, environment);
    if (!persisted) throw error;
    masterId = persisted.master_id;
  }
  return resumeVisit(await loadVisit(masterId), async () => intake);
}
