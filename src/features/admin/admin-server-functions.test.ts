import { beforeEach, describe, expect, it, vi } from "vitest";
import { runWithStartContext } from "@tanstack/start-storage-context";

const fixture = vi.hoisted(() => ({
  userId: "00000000-0000-0000-0000-000000000001",
  header: null as string | null,
  role: null as null | {
    role: "owner" | "staff";
    view_orders: boolean;
    manage_order_notes: boolean;
    export_orders: boolean;
    manage_order_refunds: boolean;
    view_leads: boolean;
    delete_leads: boolean;
    view_pricing: boolean;
  },
  aal: "aal2",
  factors: [{ factor_type: "totp", status: "verified" }],
  audit: [] as Array<{
    action: string;
    object_id?: string | null;
    result: string;
    actor_id?: string | null;
  }>,
  deleted: [] as string[],
  deleteError: false,
  staffCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  orderFilters: [] as Array<[operator: string, column: string, value: unknown]>,
  orderRanges: [] as Array<[number, number]>,
  noteLookup: vi.fn(),
  orderRows: [] as Array<Record<string, unknown>>,
  belugaFilters: [] as Array<[operator: string, column: string, value: unknown]>,
  belugaRows: [] as Array<Record<string, unknown>>,
  belugaLookupFailed: false,
  liveEnabled: false,
  stripeMode: "live" as "test" | "live",
  sandboxRefunds: [] as object[],
  closedSandboxRefunds: [] as object[],
  canResumeEarlierFullRefund: false,
  resumedFullRefunds: [] as object[],
}));
const actorId = fixture.userId;
const leadId = "00000000-0000-0000-0000-000000000002";
const none = {
  role: "staff" as const,
  view_orders: false,
  manage_order_notes: false,
  export_orders: false,
  manage_order_refunds: false,
  view_leads: false,
  delete_leads: false,
  view_pricing: false,
};

vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => ({ headers: { get: () => fixture.header } }),
  setResponseHeader: () => {},
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: {
      getUser: async () => ({
        data: { user: { id: fixture.userId, email_confirmed_at: "2026-01-01" } },
        error: null,
      }),
      getClaims: async () => ({
        data: { claims: { sub: fixture.userId, aal: fixture.aal, amr: [{ method: "totp" }] } },
        error: null,
      }),
      admin: {
        mfa: { listFactors: async () => ({ data: { factors: fixture.factors }, error: null }) },
      },
    },
    from: (table: string) => {
      if (table === "admin_roles")
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: fixture.role, error: null }) }),
          }),
        };
      if (table === "admin_audit_log")
        return {
          insert: async (row: (typeof fixture.audit)[number]) => {
            fixture.audit.push(row);
            return { error: null };
          },
        };
      if (table === "funnel_leads")
        return {
          select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }),
        };
      if (table === "orders")
        return {
          select: (columns: string) => ({
            in: (column: string, ids: string[]) => ({
              limit: (limit: number, options: unknown) =>
                fixture.noteLookup(columns, column, ids, limit, options),
            }),
            eq: () => ({
              neq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }),
            }),
          }),
        };
      if (table === "order_fulfillment_overviews") {
        const query = {
          select: () => query,
          neq: (column: string, value: unknown) => {
            fixture.orderFilters.push(["neq", column, value]);
            return query;
          },
          ilike: (column: string, value: unknown) => {
            fixture.orderFilters.push(["ilike", column, value]);
            return query;
          },
          eq: (column: string, value: unknown) => {
            fixture.orderFilters.push(["eq", column, value]);
            return query;
          },
          or: (filter: string) => {
            fixture.orderFilters.push(["or", filter, null]);
            return query;
          },
          order: () => query,
          range: (from: number, through: number) => {
            fixture.orderRanges.push([from, through]);
            return query;
          },
          then: (resolve: (result: { data: unknown[]; error: null }) => unknown) =>
            Promise.resolve(resolve({ data: fixture.orderRows, error: null })),
        };
        return query;
      }
      if (table === "beluga_visits") {
        const query = {
          select: (columns: string) => {
            fixture.belugaFilters.push(["select", columns, null]);
            return query;
          },
          eq: (column: string, value: unknown) => {
            fixture.belugaFilters.push(["eq", column, value]);
            return query;
          },
          in: (column: string, value: unknown) => {
            fixture.belugaFilters.push(["in", column, value]);
            return query;
          },
          or: async (filter: string) => {
            fixture.belugaFilters.push(["or", filter, null]);
            return fixture.belugaLookupFailed
              ? { data: null, error: { code: "PGRST204" } }
              : { data: fixture.belugaRows, error: null };
          },
        };
        return query;
      }
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: async (name: string, args: { p_actor_id: string; p_lead_ids?: string[] }) => {
      if (name === "refund_actions_enabled") return { data: fixture.liveEnabled };
      if (name === "export_admin_orders")
        return {
          data: [
            {
              order_number: "LRX-1",
              order_date: "2026-12-10T05:00:00Z",
              product_name: "=unsafe()",
              total: 199,
              status: "paid",
              payment_status: "paid",
              consultation_completed: false,
              visit_outcome: null,
              fulfillment_status: null,
              tracking_statuses: ["delivered", "delivery_failed", "in_transit", "out_for_delivery"],
              pharmacy_orders: [
                { packages: [{ carrier: "Private carrier", trackerId: "private-tracker" }] },
              ],
              refunded_amount_cents: 0,
              refund_status: "failed",
              refund_failed: true,
              email: "private@example.test",
            },
          ],
          error: null,
        };
      if (name === "export_stripe_order_references") {
        return {
          data: [
            { order_number: "LRX-1", payment_intent_id: "pi_123", email: "private@example.test" },
          ],
          error: null,
        };
      }
      if (name === "delete_admin_funnel_leads") {
        if (fixture.deleteError) return { data: null, error: { code: "XX000" } };
        fixture.deleted.push(...args.p_lead_ids!);
        for (const id of args.p_lead_ids!)
          fixture.audit.push({
            actor_id: args.p_actor_id,
            action: "delete_leads",
            object_id: id,
            result: "success",
          });
        return { data: args.p_lead_ids!.length, error: null };
      }
      if (name === "list_admin_staff" || name === "change_admin_staff_access") {
        fixture.staffCalls.push({ name, args });
        return { data: name === "list_admin_staff" ? [] : leadId, error: null };
      }
      throw new Error("Unexpected RPC");
    },
  },
}));
vi.mock("@/features/orders/orders.server", () => ({ sweepAbandonedOrders: async () => {} }));
vi.mock("@/features/checkout/stripe-checkout-config.server", () => ({
  stripeCheckoutMode: () => fixture.stripeMode,
  stripeWebhookConnection: () => ({
    mode: fixture.stripeMode,
    stripe: { balanceTransactions: { list: () => ({ autoPagingToArray: async () => [] }) } },
    accountId: async () => "acct_sandbox",
  }),
}));
vi.mock("@/features/checkout/order-cancellation.server", () => ({
  cancelOrderVisit: vi.fn(async () => ({ outcome: "canceled" })),
}));
vi.mock("@/features/checkout/stripe-authorization.server", () => ({
  reconcileAuthorization: vi.fn(async () => "released"),
}));
vi.mock("@/features/checkout/stripe-order-refunds.server", () => ({
  loadAdminRefundPayment: async () => ({
    canResumeEarlierFullRefund: fixture.canResumeEarlierFullRefund,
  }),
  refundStripeOrder: async (account: { mode: string; accountId: string }, orderId: string) => {
    fixture.resumedFullRefunds.push({ mode: account.mode, accountId: account.accountId, orderId });
    return "succeeded";
  },
  refundOrderManually: async (account: { mode: string }, input: object) => {
    fixture.sandboxRefunds.push({ mode: account.mode, ...input });
    return "succeeded";
  },
  closeReviewedRefund: async (account: { mode: string }, input: object) => {
    fixture.closedSandboxRefunds.push({ mode: account.mode, ...input });
    return "closed";
  },
}));

// Import the generated server handler exports so tests execute TanStack's validator and handler,
// rather than the client RPC proxy (which needs a running HTTP server).
// @ts-expect-error Vite's virtual server-function module has no TypeScript declaration.
import * as accessFns from "./admin-access.functions.ts?tss-serverfn-split";
// @ts-expect-error Vite virtual module.
import * as leadFns from "@/features/leads/leads.functions.ts?tss-serverfn-split";
// @ts-expect-error Vite virtual module.
import * as priceFns from "@/features/catalog/pricing.functions.ts?tss-serverfn-split";
// @ts-expect-error Vite virtual module.
import * as orderFns from "./orders/admin-orders.functions.ts?tss-serverfn-split";
// @ts-expect-error Vite virtual module.
import * as staffFns from "./admin-staff.functions.ts?tss-serverfn-split";
// @ts-expect-error Vite virtual module.
import * as exportFns from "./orders/admin-order-export.functions.ts?tss-serverfn-split";
// @ts-expect-error Vite virtual module.
import * as financialFns from "./orders/stripe-financial-export.functions.ts?tss-serverfn-split";
// @ts-expect-error Vite virtual module.
import * as refundFns from "./orders/admin-order-refunds.functions.ts?tss-serverfn-split";

const handlers = {
  getAdminStatus: accessFns.getAdminStatus_createServerFn_handler,
  listFunnelLeads: leadFns.listFunnelLeads_createServerFn_handler,
  authorizeLeadExport: leadFns.authorizeLeadExport_createServerFn_handler,
  deleteFunnelLeads: leadFns.deleteFunnelLeads_createServerFn_handler,
  adminListPricing: priceFns.adminListPricing_createServerFn_handler,
  adminUpdatePricing: priceFns.adminUpdatePricing_createServerFn_handler,
  listAdminOrders: orderFns.listAdminOrders_createServerFn_handler,
  refreshAdminOrderProgress: orderFns.refreshAdminOrderProgress_createServerFn_handler,
  adminUpdateBrandedPrice: priceFns.adminUpdateBrandedPrice_createServerFn_handler,
  listAdminStaff: staffFns.listAdminStaff_createServerFn_handler,
  changeAdminStaff: staffFns.changeAdminStaff_createServerFn_handler,
  exportAdminOrders: exportFns.exportAdminOrders_createServerFn_handler,
  exportStripeTransactions: financialFns.exportStripeTransactions_createServerFn_handler,
  getAdminOrderRefund: refundFns.getAdminOrderRefund_createServerFn_handler,
  cancelAdminOrder: refundFns.cancelAdminOrder_createServerFn_handler,
  releaseAdminAuthorization: refundFns.releaseAdminAuthorization_createServerFn_handler,
  submitAdminOrderRefund: refundFns.submitAdminOrderRefund_createServerFn_handler,
  closeAdminOrderRefund: refundFns.closeAdminOrderRefund_createServerFn_handler,
  resumeAdminSandboxFullRefund: refundFns.resumeAdminSandboxFullRefund_createServerFn_handler,
};

const payloads: Record<keyof typeof handlers, unknown> = {
  getAdminStatus: undefined,
  listFunnelLeads: {},
  authorizeLeadExport: undefined,
  deleteFunnelLeads: { ids: [leadId] },
  adminListPricing: undefined,
  adminUpdatePricing: { productId: "1", price: 10 },
  listAdminOrders: { search: "", status: "all", page: 1 },
  refreshAdminOrderProgress: { search: "", status: "all", page: 1 },
  adminUpdateBrandedPrice: { id: "wegovy-injection-1", version: 0, amountCents: 50000 },
  listAdminStaff: undefined,
  exportAdminOrders: { from: "2026-12-10", through: "2026-12-11", status: "all" },
  exportStripeTransactions: {
    from: "2026-12-10",
    through: "2026-12-11",
    kind: "all",
    status: "all",
    sandbox: false,
  },
  getAdminOrderRefund: { orderId: leadId },
  cancelAdminOrder: { orderId: leadId, confirmed: true },
  releaseAdminAuthorization: { orderId: leadId, confirmed: true },
  submitAdminOrderRefund: {
    orderId: leadId,
    requestId: "df575303-79ee-42d7-ba08-d43e9b7559a6",
    amountCents: 250,
    expectedAvailableCents: 500,
  },
  closeAdminOrderRefund: {
    orderId: leadId,
    requestId: "df575303-79ee-42d7-ba08-d43e9b7559a6",
    reviewedInStripe: true,
  },
  resumeAdminSandboxFullRefund: { orderId: leadId },
  changeAdminStaff: {
    action: "grant",
    email: "staff@example.test",
    permissions: {
      view_orders: true,
      manage_order_notes: true,
      export_orders: false,
      manage_order_refunds: false,
      view_leads: false,
      delete_leads: false,
      view_pricing: false,
    },
  },
};

async function call(
  name: keyof typeof handlers,
  data = payloads[name],
  token = true,
  oldCookie = false,
) {
  const headers = new Headers();
  if (token) headers.set("Authorization", "Bearer one.two.three");
  if (oldCookie) headers.set("Cookie", "legacyrx-admin=old; travis-gate=old");
  fixture.header = headers.get("Authorization");
  return runWithStartContext(
    {
      contextAfterGlobalMiddlewares: {},
      request: new Request("http://localhost", { headers }),
    } as never,
    () => handlers[name]({ data }),
  );
}
type HandlerOutcome = {
  state?: string;
  leads?: unknown[];
  ok?: boolean;
  deleted?: number;
  authenticated?: boolean;
};

function outcome(result: { result?: unknown; error?: Error }): HandlerOutcome {
  if (result.error) throw result.error;
  return result.result as HandlerOutcome;
}

beforeEach(() => {
  fixture.liveEnabled = false;
  fixture.role = { ...none, role: "owner" };
  fixture.aal = "aal2";
  fixture.factors = [{ factor_type: "totp", status: "verified" }];
  fixture.audit.length = 0;
  fixture.deleted.length = 0;
  fixture.deleteError = false;
  fixture.staffCalls.length = 0;
  fixture.orderFilters.length = 0;
  fixture.orderRanges.length = 0;
  fixture.orderRows.length = 0;
  fixture.noteLookup.mockReset().mockResolvedValue({ data: [], error: null });
  fixture.belugaFilters.length = 0;
  fixture.belugaRows.length = 0;
  fixture.belugaLookupFailed = false;
  fixture.stripeMode = "live";
  fixture.sandboxRefunds.length = 0;
  fixture.closedSandboxRefunds.length = 0;
  fixture.canResumeEarlierFullRefund = false;
  fixture.resumedFullRefunds.length = 0;
});

describe("direct admin server functions", () => {
  it.each(Object.keys(handlers) as Array<keyof typeof handlers>)(
    "denies guest %s even with old password cookies",
    async (name) => {
      const res = await call(name, payloads[name], false, true);
      if (name === "getAdminStatus") expect(outcome(res).state).toBe("signed_out");
      else if (name === "refreshAdminOrderProgress")
        expect(outcome(res)).toEqual({ forbidden: true });
      else expect(res.error).toBeTruthy();
      expect(fixture.audit).toEqual([]);
      expect(fixture.deleted).toEqual([]);
    },
  );

  it.each(Object.keys(handlers) as Array<keyof typeof handlers>)(
    "denies patient %s",
    async (name) => {
      fixture.role = null;
      const res = await call(name);
      if (name === "getAdminStatus") expect(outcome(res).state).toBe("forbidden");
      else if (name === "refreshAdminOrderProgress")
        expect(outcome(res)).toEqual({ forbidden: true });
      else expect(res.error).toBeTruthy();
      expect(fixture.audit.at(-1)?.result).toBe("denied");
    },
  );

  it("checks staff permissions separately for reads, deletion, and pricing", async () => {
    fixture.role = { ...none, view_leads: true };
    expect(outcome(await call("listFunnelLeads")).leads).toEqual([]);
    expect(outcome(await call("authorizeLeadExport")).ok).toBe(true);
    expect(fixture.audit.at(-1)?.action).toBe("export_leads");
    expect((await call("deleteFunnelLeads")).error).toBeTruthy();
    expect((await call("adminListPricing")).error).toBeTruthy();
    fixture.role = { ...none, delete_leads: true, view_pricing: true };
    expect((await call("authorizeLeadExport")).error).toBeTruthy();
    expect(outcome(await call("deleteFunnelLeads")).deleted).toBe(1);
    const pricing = outcome(await call("adminListPricing"));
    expect(pricing.authenticated).toBe(true);
    expect(pricing).toHaveProperty("monthly");
    expect(pricing).not.toHaveProperty("rows");
    expect(outcome(await call("adminUpdatePricing")).ok).toBe(false);
    expect((await call("adminUpdateBrandedPrice")).error).toBeTruthy();
  });

  it("allows owner with TOTP, then denies the next request after role revocation", async () => {
    expect(outcome(await call("getAdminStatus")).state).toBe("ready");
    expect(outcome(await call("deleteFunnelLeads")).deleted).toBe(1);
    expect(
      fixture.audit.find((entry) => entry.action === "delete_leads" && entry.result === "success")
        ?.object_id,
    ).toBe(leadId);
    fixture.role = null;
    expect((await call("deleteFunnelLeads")).error).toBeTruthy();
    expect(fixture.deleted).toEqual([leadId]);
  });

  it("keeps staff assignment checks separate from viewing orders", async () => {
    fixture.role = { ...none, view_orders: true };
    expect(outcome(await call("listAdminOrders"))).toEqual({
      orders: [],
      hasNextPage: false,
      canManageNotes: false,
      canExport: false,
      canExportTransactions: false,
      sandboxAvailable: false,
      liveRefunds: false,
      visitDiagnosticsUnavailable: false,
    });
    expect((await call("listAdminStaff")).error).toBeTruthy();
    expect((await call("changeAdminStaff")).error).toBeTruthy();
    expect(fixture.staffCalls).toEqual([]);
  });

  it("refreshes action permissions and limits transaction exports to the connected Stripe mode", async () => {
    const filter = { search: "", status: "all", page: 1 };
    fixture.role = {
      ...none,
      view_orders: true,
      manage_order_notes: true,
      export_orders: true,
      manage_order_refunds: true,
    };
    const refresh = async (sandbox = false) =>
      outcome(await call("refreshAdminOrderProgress", { ...filter, sandbox }));
    expect(await refresh()).toMatchObject({
      page: { canManageNotes: true, canExport: true, canExportTransactions: true },
    });
    fixture.stripeMode = "test";
    expect(await refresh()).toMatchObject({
      page: { canExport: true, canExportTransactions: false },
    });
    expect(await refresh(true)).toMatchObject({
      page: { canManageNotes: false, canExportTransactions: true },
    });
    fixture.role.manage_order_notes = false;
    fixture.role.export_orders = false;
    expect(await refresh()).toMatchObject({
      page: { canManageNotes: false, canExport: false, canExportTransactions: false },
    });
    expect(await refresh(true)).toMatchObject({
      page: { canExport: false, canExportTransactions: false },
    });
  });

  it("checks just note presence for the visible customer orders with notes access", async () => {
    fixture.role = { ...none, view_orders: true };
    fixture.orderRows.push({ id: leadId }, { id: actorId });
    expect((await call("listAdminOrders")).result).toMatchObject({
      orders: [{ hasNotes: null }, { hasNotes: null }],
    });
    expect(fixture.noteLookup).not.toHaveBeenCalled();

    fixture.role.manage_order_notes = true;
    fixture.noteLookup.mockResolvedValueOnce({
      data: [{ id: leadId, admin_order_notes: [{ order_id: leadId }] }],
      error: null,
    });
    const result = await call("listAdminOrders");
    expect(fixture.noteLookup).toHaveBeenCalledWith(
      "id,admin_order_notes!inner(order_id)",
      "id",
      [leadId, actorId],
      1,
      { referencedTable: "admin_order_notes" },
    );
    expect(result.result).toMatchObject({ orders: [{ hasNotes: true }, { hasNotes: false }] });
    expect(JSON.stringify(result.result)).not.toContain("admin_order_notes");

    fixture.noteLookup.mockResolvedValueOnce({ data: null, error: new Error("Unavailable") });
    expect((await call("listAdminOrders")).result).toMatchObject({
      orders: [{ hasNotes: null }, { hasNotes: null }],
    });
    fixture.role.manage_order_refunds = true;
    fixture.stripeMode = "test";
    expect(
      (await call("listAdminOrders", { search: "", status: "all", page: 1, sandbox: true })).result,
    ).toMatchObject({ orders: [{ hasNotes: null }, { hasNotes: null }] });
    expect(fixture.noteLookup).toHaveBeenCalledTimes(2);
  });

  it("filters paid orders with unconfirmed intake using the existing order permission", async () => {
    const data = { search: "", status: "paid_intake_unconfirmed", page: 1 };
    fixture.role = { ...none, view_orders: false };
    expect((await call("listAdminOrders", data)).error).toBeTruthy();
    expect(fixture.orderFilters).toEqual([]);

    fixture.role = { ...none, view_orders: true };
    outcome(await call("listAdminOrders", data));
    expect(fixture.orderFilters).toEqual([
      ["neq", "environment", "stripe_test"],
      ["eq", "environment", "stripe_live"],
      ["eq", "status", "paid"],
      ["eq", "payment_status", "paid"],
      ["eq", "intake_submitted", false],
      ["eq", "consultation_completed", false],
      ["eq", "prescription_written", false],
      ["eq", "cancellation_requested", false],
      ["or", "refund_status.is.null,refund_status.neq.pending", null],
    ]);
  });

  it("shows only safe visit creation diagnostics for authorized orders in the current mode", async () => {
    const paid = {
      id: leadId,
      status: "paid",
      payment_status: "paid",
      environment: "stripe_live",
    };
    const diagnostic = {
      creation_status: "uncertain",
      creation_attempted_at: "2026-12-16T12:00:00.000Z",
      creation_error_code: "access_denied",
    };
    fixture.orderRows.push(paid, { ...paid, id: actorId, intake_submitted: true });
    fixture.belugaRows.push({
      master_id: "legacyrx_" + leadId,
      order_id: leadId,
      form_link: "https://example.test/private",
      ...diagnostic,
    });
    fixture.role = { ...none, view_orders: false };
    expect((await call("listAdminOrders")).error).toBeTruthy();
    expect(fixture.belugaFilters).toEqual([]);

    fixture.role.view_orders = true;
    const live = await call("listAdminOrders");
    expect(live.result).toMatchObject({
      orders: [
        { id: leadId, visitIssue: diagnostic },
        { id: actorId, visitIssue: null },
      ],
    });
    expect(JSON.stringify(live.result)).not.toContain("https://example.test/private");
    expect(fixture.belugaFilters).toEqual([
      [
        "select",
        "master_id,order_id,creation_status,creation_attempted_at,creation_error_code",
        null,
      ],
      ["eq", "environment", "live"],
      ["in", "master_id", ["legacyrx_" + leadId]],
      [
        "or",
        "creation_status.in.(uncertain,failed),and(creation_status.eq.created,form_link.is.null)",
        null,
      ],
    ]);

    fixture.belugaFilters.length = 0;
    fixture.role.manage_order_refunds = true;
    fixture.stripeMode = "test";
    fixture.orderRows.splice(0, fixture.orderRows.length, { ...paid, environment: "stripe_test" });
    fixture.belugaRows[0]!.order_id = actorId;
    const sandbox = await call("listAdminOrders", {
      search: "",
      status: "all",
      page: 1,
      sandbox: true,
    });
    expect(fixture.belugaFilters).toContainEqual(["eq", "environment", "test"]);
    expect(sandbox.result).toMatchObject({ orders: [{ id: leadId, visitIssue: null }] });
  });

  it("keeps paid orders accessible when Beluga diagnostics cannot be loaded", async () => {
    fixture.orderRows.push({
      id: leadId,
      status: "paid",
      payment_status: "paid",
      environment: "stripe_live",
    });
    fixture.belugaLookupFailed = true;
    const result = await call("listAdminOrders");
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      orders: [{ id: leadId, visitIssue: null }],
      visitDiagnosticsUnavailable: true,
    });
    expect(fixture.audit.at(-1)).toMatchObject({ action: "view_orders", result: "success" });
  });

  it("requires the export permission and produces an allowlisted spreadsheet-safe CSV", async () => {
    fixture.role = { ...none, view_orders: true };
    expect((await call("exportAdminOrders")).error).toBeTruthy();
    fixture.role = { ...none, view_orders: true, export_orders: true };
    const response = await call("exportAdminOrders");
    expect(response.error).toBeUndefined();
    expect(response.result).toContain('"\'=unsafe()"');
    expect(response.result).toContain('"Refund attempt failed"');
    expect(response.result).toContain('"Yes"');
    expect(response.result).toContain('"Delivered, Delivery issue, In transit, Out for delivery"');
    expect(response.result).not.toContain("private@example.test");
    expect(response.result).not.toMatch(/Private carrier|private-tracker/);
    expect(fixture.audit.at(-1)).toMatchObject({ action: "export_orders", result: "success" });
  });

  it("exports separate Stripe references with the same authorization and only opaque IDs", async () => {
    const data = { ...(payloads.exportAdminOrders as object), format: "stripe_references" };
    fixture.role = { ...none, view_orders: true };
    expect((await call("exportAdminOrders", data)).error).toBeTruthy();
    fixture.role.export_orders = true;
    const response = await call("exportAdminOrders", data);
    expect(response.result).toBe('"Order number","Stripe Payment Intent ID"\r\n"LRX-1","pi_123"');
    expect(fixture.audit.at(-1)).toMatchObject({
      action: "export_stripe_order_references",
      result: "success",
    });
  });

  it("requires MFA and export permissions and rejects a Stripe mode mismatch", async () => {
    fixture.role = { ...none, view_orders: true };
    expect((await call("exportStripeTransactions")).error).toBeTruthy();
    fixture.role.export_orders = true;
    fixture.aal = "aal1";
    expect((await call("exportStripeTransactions")).error).toBeTruthy();
    fixture.aal = "aal2";
    const live = await call("exportStripeTransactions");
    expect(live.error).toBeUndefined();
    expect(live.result).toContain('"Stripe balance transaction ID"');

    const sandbox = { ...(payloads.exportStripeTransactions as object), sandbox: true };
    expect((await call("exportStripeTransactions", sandbox)).error).toBeTruthy();
    fixture.role.manage_order_refunds = true;
    expect((await call("exportStripeTransactions", sandbox)).error).toBeTruthy();
    fixture.stripeMode = "test";
    expect((await call("exportStripeTransactions", sandbox)).error).toBeUndefined();
    expect(fixture.audit.at(-1)).toMatchObject({
      action: "export_stripe_transactions",
      result: "success",
    });
  });

  it("refreshes the active filtered page, including new matches, without duplicating view audits", async () => {
    fixture.role = { ...none, view_orders: true };
    const filter = { search: "LRX-1", status: "shipped", page: 2 };
    fixture.orderRows = [{ id: leadId, fulfillment_status: "shipped" }];
    expect(outcome(await call("refreshAdminOrderProgress", filter))).toMatchObject({
      forbidden: false,
      page: { orders: fixture.orderRows },
    });
    expect(fixture.orderFilters).toEqual([
      ["neq", "environment", "stripe_test"],
      ["ilike", "search_text", "%LRX-1%"],
      ["eq", "fulfillment_status", "shipped"],
    ]);
    expect(fixture.orderRanges).toEqual([[25, 50]]);
    fixture.orderRows = [];
    expect(outcome(await call("refreshAdminOrderProgress", filter))).toMatchObject({
      forbidden: false,
      page: { orders: [] },
    });
    fixture.orderRows = [{ id: actorId, fulfillment_status: "shipped" }];
    expect(outcome(await call("refreshAdminOrderProgress", filter))).toMatchObject({
      forbidden: false,
      page: { orders: fixture.orderRows },
    });
    expect(fixture.audit).toEqual([]);
    fixture.stripeMode = "test";
    expect(outcome(await call("refreshAdminOrderProgress", { ...filter, sandbox: true }))).toEqual({
      forbidden: true,
    });
    fixture.role.manage_order_refunds = true;
    expect(
      outcome(await call("refreshAdminOrderProgress", { ...filter, sandbox: true })),
    ).toMatchObject({ forbidden: false, page: { orders: fixture.orderRows } });
    expect(fixture.orderFilters).toContainEqual(["eq", "environment", "stripe_test"]);
  });

  it("requires Sandbox refund permission and rejects a live Stripe connection", async () => {
    fixture.role = { ...none, view_orders: true };
    fixture.stripeMode = "test";
    expect((await call("submitAdminOrderRefund")).error).toBeTruthy();
    fixture.role.manage_order_refunds = true;
    fixture.stripeMode = "live";
    expect((await call("submitAdminOrderRefund")).error).toBeTruthy();
    expect(fixture.sandboxRefunds).toEqual([]);
    fixture.stripeMode = "test";
    expect((await call("submitAdminOrderRefund")).result).toBe("succeeded");
    expect(fixture.sandboxRefunds).toEqual([
      {
        ...(payloads.submitAdminOrderRefund as object),
        actorId,
        mode: "test",
      },
    ]);
  });

  it("closes only reviewed Sandbox requests with the authenticated actor", async () => {
    const action = "closeAdminOrderRefund";
    const payload = payloads[action] as { orderId: string; requestId: string };
    fixture.role = { ...none, view_orders: true };
    fixture.stripeMode = "test";
    expect((await call(action)).error).toBeTruthy();
    fixture.role.manage_order_refunds = true;
    expect((await call(action, { ...payload, reviewedInStripe: false })).error).toBeTruthy();
    fixture.stripeMode = "live";
    expect((await call(action)).error).toBeTruthy();
    expect(fixture.closedSandboxRefunds).toEqual([]);

    fixture.stripeMode = "test";
    expect((await call(action, { ...payload, actorId: leadId })).result).toBe("closed");
    expect(fixture.closedSandboxRefunds).toEqual([
      { orderId: leadId, requestId: payload.requestId, actorId, mode: "test" },
    ]);
  });

  it("requires refund permission and MFA and resumes only an existing Sandbox full refund", async () => {
    const action = "resumeAdminSandboxFullRefund";
    fixture.stripeMode = "test";
    fixture.role = { ...none, view_orders: true };
    expect((await call(action)).error).toBeTruthy();
    fixture.role.manage_order_refunds = true;
    fixture.aal = "aal1";
    expect((await call(action)).error).toBeTruthy();
    fixture.aal = "aal2";
    expect((await call(action)).error).toBeTruthy();
    fixture.canResumeEarlierFullRefund = true;
    fixture.stripeMode = "live";
    expect((await call(action)).error).toBeTruthy();
    expect(fixture.resumedFullRefunds).toEqual([]);

    fixture.stripeMode = "test";
    expect((await call(action)).result).toBe("succeeded");
    expect(fixture.resumedFullRefunds).toEqual([
      { orderId: leadId, mode: "test", accountId: "acct_sandbox" },
    ]);
    expect(fixture.audit.at(-1)).toMatchObject({
      action: "resume_sandbox_full_refund",
      object_id: leadId,
      result: "success",
    });
  });

  it("does not upgrade Sandbox staff and requires an activated live account and verified owner MFA", async () => {
    vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
    vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
    vi.stubEnv("BELUGA_WEBHOOK_SECRET", "x".repeat(32));
    vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "fake");
    try {
      expect((await call("submitAdminOrderRefund")).error).toBeTruthy();
      fixture.liveEnabled = true;
      fixture.role = { ...none, view_orders: true, manage_order_refunds: true };
      expect((await call("submitAdminOrderRefund")).error).toBeTruthy();
      expect((await call("getAdminOrderRefund")).error).toBeTruthy();
      fixture.role = { ...none, role: "owner" };
      fixture.aal = "aal1";
      expect((await call("submitAdminOrderRefund")).error).toBeTruthy();
      expect(fixture.sandboxRefunds).toHaveLength(0);
      fixture.aal = "aal2";
      expect(
        (
          await call("submitAdminOrderRefund", {
            ...(payloads.submitAdminOrderRefund as object),
            mode: "test",
          })
        ).result,
      ).toBe("succeeded");
      expect(fixture.sandboxRefunds).toMatchObject([{ mode: "live", actorId }]);
      expect((await call("cancelAdminOrder")).result).toEqual({ outcome: "canceled" });
      expect(
        (await call("releaseAdminAuthorization", { orderId: leadId, confirmed: false })).error,
      ).toBeTruthy();
      expect((await call("releaseAdminAuthorization")).result).toBe("released");
      expect((await call("resumeAdminSandboxFullRefund")).error).toBeTruthy();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("passes owner grants to the audited RPC and rejects incompatible permissions", async () => {
    await call("changeAdminStaff", {
      action: "grant",
      email: "staff@example.test",
      permissions: {
        view_orders: false,
        manage_order_notes: true,
        export_orders: true,
        manage_order_refunds: false,
        view_leads: false,
        delete_leads: false,
        view_pricing: false,
      },
    });
    expect(fixture.audit.at(-1)?.result).toBe("validation_error");
    expect(fixture.staffCalls).toEqual([]);
    outcome(await call("changeAdminStaff"));
    expect(fixture.staffCalls).toEqual([
      {
        name: "change_admin_staff_access",
        args: {
          p_actor_id: actorId,
          p_action: "grant",
          p_email: "staff@example.test",
          p_staff_id: null,
          p_version: null,
          p_view_orders: true,
          p_manage_order_notes: true,
          p_export_orders: false,
          p_manage_order_refunds: false,
          p_view_leads: false,
          p_delete_leads: false,
          p_view_pricing: false,
        },
      },
    ]);
  });

  it("records every deleted lead UUID and logs an RPC failure without a deletion", async () => {
    const secondLeadId = "00000000-0000-0000-0000-000000000004";
    expect(outcome(await call("deleteFunnelLeads", { ids: [leadId, secondLeadId] })).deleted).toBe(
      2,
    );
    expect(
      fixture.audit
        .filter((entry) => entry.action === "delete_leads" && entry.result === "success")
        .map((entry) => entry.object_id),
    ).toEqual([leadId, secondLeadId]);
    fixture.deleteError = true;
    expect((await call("deleteFunnelLeads")).error).toBeTruthy();
    expect(fixture.audit.at(-1)?.result).toBe("failure");
    expect(fixture.deleted).toEqual([leadId, secondLeadId]);
  });

  it("denies every function without confirmed TOTP", async () => {
    fixture.aal = "aal1";
    for (const name of Object.keys(handlers) as Array<keyof typeof handlers>) {
      const res = await call(name);
      if (name === "getAdminStatus") {
        expect(outcome(res)).toMatchObject({
          state: "mfa_required",
          hasVerifiedAuthenticator: true,
        });
      } else if (name === "refreshAdminOrderProgress") {
        expect(outcome(res)).toEqual({ forbidden: true });
      } else expect(res.error).toBeTruthy();
    }
    expect(fixture.deleted).toEqual([]);
  });

  it("denies a stale aal2 token after its TOTP factor is removed", async () => {
    fixture.factors = [];
    expect(outcome(await call("getAdminStatus"))).toMatchObject({
      state: "mfa_required",
      hasVerifiedAuthenticator: false,
    });
    expect((await call("listFunnelLeads")).error).toBeTruthy();
    expect(fixture.audit.at(-1)?.result).toBe("denied");
  });

  it("logs validation errors without raw input and prevents mutations", async () => {
    for (const [name, data] of [
      ["listFunnelLeads", { t: "bad-token-like-input" }],
      ["deleteFunnelLeads", { ids: ["patient@example.test"] }],
      ["adminUpdatePricing", { productId: "not-an-id", price: -1 }],
    ] as const)
      expect((await call(name, data)).error).toBeTruthy();
    expect(fixture.audit.filter((entry) => entry.result === "validation_error")).toHaveLength(3);
    expect(JSON.stringify(fixture.audit)).not.toMatch(/patient@example|bad-token-like-input/);
    expect(fixture.deleted).toEqual([]);
  });
});
