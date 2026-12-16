import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const permissions = z
  .object({
    view_orders: z.boolean(),
    manage_order_notes: z.boolean(),
    export_orders: z.boolean(),
    manage_order_refunds: z.boolean().default(false),
    view_leads: z.boolean(),
    delete_leads: z.boolean(),
    view_pricing: z.boolean(),
  })
  .refine(
    (p) =>
      (!p.delete_leads || p.view_leads) &&
      (p.view_orders || (!p.manage_order_notes && !p.export_orders && !p.manage_order_refunds)),
  );

const assignment = z.object({
  userId: z.string().uuid(),
  version: z.string().datetime({ offset: true }),
});
const changeStaffInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("grant"), email: z.string().trim().email().max(254), permissions }),
  assignment.extend({ action: z.literal("update"), permissions }),
  assignment.extend({ action: z.literal("revoke") }),
]);

export type ChangeStaffInput = z.infer<typeof changeStaffInput>;

export const listAdminStaff = createServerFn({ method: "POST" }).handler(async () => {
  const { requireAdminAccess, auditAdminAction } = await import("./admin-access.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { userId } = await requireAdminAccess("manage_staff", "view_staff_access", "staff_access");
  const { data, error } = await supabaseAdmin.rpc("list_admin_staff", { p_actor_id: userId });
  await auditAdminAction(
    userId,
    "view_staff_access",
    "staff_access",
    null,
    error ? "failure" : "success",
  );
  if (error) throw new Error("Could not load staff access.");
  return data;
});

export const changeAdminStaff = createServerFn({ method: "POST" })
  .validator((input: ChangeStaffInput) => input)
  .handler(async ({ data }) => {
    const { requireAdminAccess, auditAdminAction, validateAdminInput } =
      await import("./admin-access.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { userId } = await requireAdminAccess(
      "manage_staff",
      "change_staff_access",
      "staff_access",
    );
    const change = await validateAdminInput(
      userId,
      "change_staff_access",
      "staff_access",
      data,
      changeStaffInput.parse,
    );
    const target = change.action === "grant" ? null : change.userId;
    const flags = change.action === "revoke" ? null : change.permissions;
    const { error } = await supabaseAdmin.rpc("change_admin_staff_access", {
      p_actor_id: userId,
      p_action: change.action,
      p_staff_id: target,
      p_email: change.action === "grant" ? change.email : null,
      p_version: change.action === "grant" ? null : change.version,
      p_view_orders: flags?.view_orders ?? null,
      p_manage_order_notes: flags?.manage_order_notes ?? null,
      p_export_orders: flags?.export_orders ?? null,
      p_manage_order_refunds: flags?.manage_order_refunds ?? null,
      p_view_leads: flags?.view_leads ?? null,
      p_delete_leads: flags?.delete_leads ?? null,
      p_view_pricing: flags?.view_pricing ?? null,
    });
    if (!error) return;
    await auditAdminAction(userId, "change_staff_access", "staff_access", target, "failure");
    if (error.code === "23505") throw new Error("This account already has an admin role.");
    if (error.code === "P0002" && change.action === "grant")
      throw new Error("Use the email of an existing, verified account.");
    if (error.code === "P0002")
      throw new Error("This assignment changed. Refresh the list and try again.");
    throw new Error("Could not change staff access.");
  });
