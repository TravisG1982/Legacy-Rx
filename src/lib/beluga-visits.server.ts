import { supabaseAdmin } from "../integrations/supabase/client.server.ts";
import type { Database } from "../integrations/supabase/types";
import {
  belugaMasterIdSchema,
  belugaVisitClient,
  buildBelugaIntake,
  type BelugaIntake,
} from "./beluga-api.server.ts";
import {
  belugaMasterIdForReference,
  reserveBelugaVisit,
  type BelugaEnvironment,
} from "./beluga-webhook.server.ts";

type VisitRow = Database["public"]["Tables"]["beluga_visits"]["Row"];
type VisitUpdate = Database["public"]["Tables"]["beluga_visits"]["Update"];
const visitFields = "master_id,environment,creation_status,form_link";
type Visit = Pick<VisitRow, "master_id" | "environment" | "creation_status" | "form_link">;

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
  const { data, error } = await supabaseAdmin
    .from("beluga_visits")
    .update(patch)
    .eq("master_id", visit.master_id)
    .eq("environment", visit.environment)
    .eq("creation_status", visit.creation_status)
    .select(visitFields)
    .maybeSingle();
  if (error)
    throw new Error("Beluga visit result could not be saved. Resume with the same masterId.");
  return data;
}

function result(visit: Visit) {
  return { masterId: visit.master_id, status: visit.creation_status, formLink: visit.form_link };
}

export async function createOrRecoverBelugaVisit(masterId: string, input: BelugaIntake) {
  const payload = buildBelugaIntake(masterId, input);
  let visit = await loadVisit(masterId);
  if (visit.creation_status === "created" || visit.creation_status === "failed")
    return result(visit);
  const client = belugaVisitClient(visit.environment);

  if (visit.creation_status === "pending") {
    // Record intent before POST. Only one worker can acquire this transition.
    // A terminated process or an ambiguous response can only resume via GET.
    const claimed = await transition(visit, { creation_status: "uncertain" });
    if (claimed) {
      visit = claimed;
      const creation = await client.create(payload);
      if (creation.state === "created") {
        const saved = await transition(visit, {
          creation_status: "created",
          form_link: creation.formLink,
          beluga_created_at: new Date().toISOString(),
        });
        if (saved) return result(saved);
        // A concurrent readback may have already confirmed creation. The POST
        // response still supplies a validated link that the lookup lacks.
        const current = await loadVisit(masterId);
        if (current.creation_status === "created" && current.form_link === null) {
          return result((await transition(current, { form_link: creation.formLink })) ?? current);
        }
        return result(current);
      }
      if (creation.state === "rejected") {
        return result(
          (await transition(visit, { creation_status: "failed" })) ?? (await loadVisit(masterId)),
        );
      }
    } else {
      visit = await loadVisit(masterId);
    }
  }

  return recoverVisit(visit);
}

async function recoverVisit(visit: Visit) {
  if (visit.creation_status !== "uncertain") return result(visit);
  const existing = await belugaVisitClient(visit.environment).read(visit.master_id);
  if (!existing) return result(await loadVisit(visit.master_id));

  // Fetch confirms existence but does not document a formLink or creation time.
  // Store when we confirmed creation, without inventing a hosted URL.
  return result(
    (await transition(visit, {
      creation_status: "created",
      beluga_created_at: new Date().toISOString(),
    })) ?? (await loadVisit(visit.master_id)),
  );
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

export async function continueBelugaOrderVisit(
  orderId: string,
  environment: BelugaEnvironment,
  input: () => Promise<BelugaIntake>,
) {
  const existing = await findBelugaOrderVisit(orderId, environment);
  if (existing && existing.creation_status !== "pending") return recoverVisit(existing);
  const intake = await input();
  if (existing) return createOrRecoverBelugaVisit(existing.master_id, intake);

  let masterId: string;
  try {
    masterId = await reserveBelugaVisit({ environment, orderId });
  } catch (error) {
    const persisted = await findBelugaOrderVisit(orderId, environment);
    if (!persisted) throw error;
    masterId = persisted.master_id;
  }
  return createOrRecoverBelugaVisit(masterId, intake);
}
