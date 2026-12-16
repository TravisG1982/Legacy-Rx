import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const notesRequest = z.object({ orderId: z.string().uuid(), page: z.number().int().min(1) });
const addRequest = notesRequest.pick({ orderId: true }).extend({
  noteId: z.string().uuid(),
  body: z.string().trim().min(1).max(2000),
});
const PAGE_SIZE = 25;

export const listAdminOrderNotes = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof notesRequest>) => input)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { requireAdminAccess, validateAdminInput, auditAdminAction } =
      await import("@/features/admin/admin-access.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    setResponseHeader("Cache-Control", "no-store");
    const actor = await requireAdminAccess("manage_order_notes", "view_order_notes", "order");
    const { orderId, page } = await validateAdminInput(
      actor.userId,
      "view_order_notes",
      "order",
      data,
      notesRequest.parse,
    );
    const offset = (page - 1) * PAGE_SIZE;
    const { data: notes, error } = await supabaseAdmin
      .from("admin_order_notes")
      .select("id,body,author_name,author_email,created_at")
      .eq("order_id", orderId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + PAGE_SIZE);
    await auditAdminAction(
      actor.userId,
      "view_order_notes",
      "order",
      orderId,
      error ? "failure" : "success",
    );
    if (error) throw new Error("Could not load order notes.");
    return { notes: notes.slice(0, PAGE_SIZE), hasNext: notes.length > PAGE_SIZE };
  });

export const addAdminOrderNote = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof addRequest>) => input)
  .handler(async ({ data }) => {
    const { requireAdminAccess, validateAdminInput, auditAdminAction } =
      await import("@/features/admin/admin-access.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const actor = await requireAdminAccess("manage_order_notes", "add_order_note", "order");
    const { orderId, noteId, body } = await validateAdminInput(
      actor.userId,
      "add_order_note",
      "order",
      data,
      addRequest.parse,
    );
    const { error } = await supabaseAdmin.rpc("add_admin_order_note", {
      p_actor_id: actor.userId,
      p_order_id: orderId,
      p_note_id: noteId,
      p_body: body,
    });
    if (error) {
      await auditAdminAction(actor.userId, "add_order_note", "order", orderId, "failure");
      throw new Error("Could not save the note. Please try again.");
    }
  });
