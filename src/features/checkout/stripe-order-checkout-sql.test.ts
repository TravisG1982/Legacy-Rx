import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const USER = "d0cb817b-997a-488c-9336-05fbf26511d5";
const ACCOUNT = "acct_example";

async function reserve(key: string, mode = "test", account = ACCOUNT) {
  const { rows } = await db.query<{ id: string }>(
    "select reserve_stripe_order_checkout($1,'qa@example.test',$2,$3,$4,'sema','1','Example',19900,'https://example.test/status') id",
    [USER, mode, account, key],
  );
  return rows[0]!.id;
}

async function apply(
  order: string,
  options: {
    outcome?: string;
    amount?: number;
    mode?: string;
    session?: string;
    account?: string;
    event?: string;
  } = {},
) {
  const {
    outcome = "completed",
    amount = 19900,
    mode = "test",
    session = "cs_test_" + order,
    account = ACCOUNT,
    event = outcome + order,
  } = options;
  const { rows } = await db.query<{ status: string }>(
    "select apply_stripe_order_checkout_event($1,$2,$3,$4,$5,$6,$7,$8,'usd') status",
    [
      event,
      "checkout.session." + outcome,
      mode,
      account,
      order,
      session,
      outcome === "completed" ? "pi_" + order : null,
      amount,
    ],
  );
  return rows[0]!.status;
}

async function claimEmail(order: string, mode = "test") {
  const { rows } = await db.query<{ id: string; kind: string; attempts: number; status: string }>(
    "select * from claim_checkout_email($1,$2)",
    [mode, order],
  );
  return rows[0];
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
    create function public.set_updated_at() returns trigger language plpgsql as $$
    begin new.updated_at = now(); return new; end $$;
  `);
  for (const file of [
    "20261016091748_create_orders.sql",
    "20261016091800_add_order_fulfillment_fields.sql",
    "20261016091809_add_subscriptions_coupons_accounts.sql",
    "20261023120000_admin_roles_and_audit.sql",
    "20261117120000_beluga_webhook_receiver.sql",
    "20261130120000_beluga_visit_creation.sql",
    "20261215120000_create_stripe_order_checkout.sql",
    "20261215130000_admin_order_views_and_staff.sql",
    "20261215140000_prepare_checkout_intake_reminders.sql",
    "20261215150000_record_stripe_order_refunds.sql",
    "20261215160000_admin_order_notes_and_export.sql",
    "20261215170000_admin_order_summary_and_sandbox_refunds.sql",
    "20261216120000_sandbox_beluga_cancellations.sql",
    "20261216130000_scope_checkout_intake_reminders.sql",
    "20261216140000_allow_beluga_fulfillment_receipts.sql",
    "20261216150000_beluga_visit_creation_diagnostics.sql",
    "20261216160000_checkout_email_deliveries.sql",
  ]) {
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  }
}, 30_000);
afterAll(async () => {
  await db?.close();
});

it("reserves one order per assessment and gives fresh assessments their own orders", async () => {
  const [first, repeat, fresh] = await Promise.all([
    reserve("assessment-1"),
    reserve("assessment-1"),
    reserve("assessment-2"),
  ]);
  expect(repeat).toBe(first);
  expect(fresh).not.toBe(first);
  await expect(reserve("assessment-1", "test", "acct_another")).rejects.toThrow(/account/);
  expect(await reserve("assessment-1", "live")).not.toBe(first);
  await db.query(
    "insert into beluga_visits(master_id,environment,order_id) values('local-synthetic','test',$1)",
    [first],
  );
});

it("keeps visit creation diagnostics nullable, allowlisted and restricted to the service role", async () => {
  const order = await reserve("visit-diagnostic");
  const masterId = "legacyrx_" + order;
  await db.query("insert into beluga_visits(master_id,environment,order_id) values($1,'test',$2)", [
    masterId,
    order,
  ]);
  const read = () =>
    db.query(
      "select creation_error_code, creation_attempted_at is not null as attempted from beluga_visits where master_id = $1",
      [masterId],
    );
  expect((await read()).rows).toEqual([{ creation_error_code: null, attempted: false }]);

  await db.exec("set role service_role");
  try {
    const diagnose = (reason: string) =>
      db.query(
        "update beluga_visits set creation_status = 'uncertain', creation_attempted_at = now(), creation_error_code = $2 where master_id = $1",
        [masterId, reason],
      );
    await expect(diagnose("unfiltered vendor response")).rejects.toThrow(/check constraint/);
    await diagnose("timeout");
    expect((await read()).rows).toEqual([{ creation_error_code: "timeout", attempted: true }]);
  } finally {
    await db.exec("reset role");
  }

  for (const role of ["anon", "authenticated"]) {
    await db.exec("set role " + role);
    try {
      await expect(read()).rejects.toThrow(/permission denied/i);
    } finally {
      await db.exec("reset role");
    }
  }
});

it("claims a paid staging visit once, validates the operator and account, and uses only recorded cancellation evidence for emails", async () => {
  const actor = "ec74de76-ec08-4b8f-ae0c-65d26d0abb9c";
  const order = await reserve("sandbox-cancel");
  const live = await reserve("sandbox-cancel-live", "live");
  const masterId = "synthetic_cancellation_visit";
  await apply(order);
  await apply(live, { mode: "live" });
  await db.query(
    "insert into beluga_visits(master_id,environment,order_id,creation_status,beluga_created_at) values($1,'test',$2,'created',now())",
    [masterId, order],
  );
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at) values($1,'sandbox-operator@example.test',now())",
    [actor],
  );
  const claim = (id = order, account = ACCOUNT, canStart = true) =>
    db.query<{ result: object }>("select claim_sandbox_beluga_cancellation($1,$2,$3,$4) result", [
      actor,
      id,
      account,
      canStart,
    ]);

  await expect(claim()).rejects.toThrow(/permission/i);
  await db.query("insert into admin_roles(user_id,role) values($1,'owner')", [actor]);
  await expect(claim(live)).rejects.toThrow(/Sandbox/);
  await expect(claim(order, "acct_foreign")).rejects.toThrow(/Sandbox/);
  expect(await claimEmail(live)).toBeUndefined();
  expect((await claim(order, ACCOUNT, false)).rows).toEqual([{ result: { state: "unavailable" } }]);
  expect((await claim()).rows).toEqual([{ result: { state: "claimed", masterId } }]);
  expect((await claim()).rows).toEqual([{ result: { state: "uncertain" } }]);
  await expect(
    db.query("select claim_stripe_order_refund($1,$2,'test')", [order, ACCOUNT]),
  ).rejects.toThrow(/confirm the beluga cancellation/i);
  await expect(
    db.query("select claim_admin_sandbox_refund($1,$2,$3,$4,5000,19900)", [
      actor,
      order,
      ACCOUNT,
      "e23e4f61-08d2-45c2-9419-f5b228ea29a8",
    ]),
  ).rejects.toThrow(/balance changed/i);
  const payment = (await claimEmail(order))!;
  expect(payment).toMatchObject({ kind: "payment", attempts: 1, status: "sending" });
  expect(await claimEmail(order)).toBeUndefined();
  await db.query("select finish_checkout_email($1,1,'accepted','mailpit-paid')", [payment.id]);
  await db.query("select save_sandbox_beluga_cancellation($1,$2,$3,'canceled')", [
    actor,
    order,
    masterId,
  ]);
  expect((await claim(order, ACCOUNT, false)).rows).toEqual([{ result: { state: "canceled" } }]);
  await db.query("select claim_stripe_order_refund($1,$2,'test')", [order, ACCOUNT]);
  await db.query(
    "select save_stripe_order_refund($1,$2,'test',$3,19900,'usd','re_sandbox_canceled','succeeded')",
    [order, ACCOUNT, "pi_" + order],
  );
  const { rows: paymentDetails } = await db.query(
    "select admin_sandbox_refund_payment($1,$2) as details",
    [order, ACCOUNT],
  );
  expect(paymentDetails).toMatchObject([
    {
      details: { availableCents: 0, cancellation: "canceled", canResumeCancellationRefund: false },
    },
  ]);
  const jobs = [await claimEmail(order), await claimEmail(order)];
  expect(jobs.map((job) => job?.kind).sort()).toEqual(["cancellation", "refund"]);
  expect(await claimEmail(order)).toBeUndefined();
  const cancellation = jobs.find((job) => job?.kind === "cancellation")!;
  await db.query("select finish_checkout_email($1,1,'not_sent')", [cancellation.id]);
  expect(await claimEmail(order)).toBeUndefined();
  await db.query("update checkout_email_deliveries set available_at=now() where id=$1", [
    cancellation.id,
  ]);
  expect(await claimEmail(order)).toEqual({ ...cancellation, attempts: 2 });
  await expect(
    db.query("select finish_checkout_email($1,1,'accepted','late')", [cancellation.id]),
  ).rejects.toThrow(/no longer matches/);
  await db.query("select finish_checkout_email($1,2,'accepted','mailpit-canceled')", [
    cancellation.id,
  ]);
  expect(await claimEmail(order)).toBeUndefined();
});

it("rechecks the queued reminder before sending and records a successful reminder", async () => {
  const order = await paidOrderForReminder("checkout-email-reminder", 192);
  const stillEligible = await paidOrderForReminder("checkout-email-reminder-active", 192);
  await db.query("select queue_checkout_intake_reminders()");
  await db.query(
    "insert into beluga_visits(master_id,environment,order_id) values('synthetic_reminder_with_visit','live',$1)",
    [order],
  );
  expect(await claimEmail(order, "live")).toMatchObject({ kind: "payment" });
  expect(await claimEmail(order, "live")).toMatchObject({
    kind: "reminder",
    status: "skipped",
    recipient: null,
    attempts: 0,
  });
  expect(await claimEmail(stillEligible, "live")).toMatchObject({ kind: "payment" });
  const reminder = await claimEmail(stillEligible, "live");
  expect(reminder).toMatchObject({ kind: "reminder", status: "sending", attempts: 1 });
  await db.query("select finish_checkout_email($1,1,'accepted','mailpit-reminder')", [
    reminder!.id,
  ]);
  expect(
    (
      await db.query(
        "select sent_at is not null as sent from checkout_intake_reminders where order_id=$1",
        [stillEligible],
      )
    ).rows,
  ).toEqual([{ sent: true }]);
});

it("sends one payment email after concurrent webhook delivery and keeps abandoned attempts for review", async () => {
  const order = await reserve("checkout-email-concurrent");
  await Promise.all([apply(order), apply(order)]);
  const claims = await Promise.all([claimEmail(order), claimEmail(order)]);
  const job = claims.find(Boolean)!;
  expect(claims.filter(Boolean)).toHaveLength(1);
  await db.query("update checkout_email_deliveries set available_at=now() where id=$1", [job.id]);
  expect(await claimEmail(order)).toBeUndefined();
  expect(
    (
      await db.query("select status,last_error from checkout_email_deliveries where id=$1", [
        job.id,
      ])
    ).rows,
  ).toEqual([{ status: "uncertain", last_error: "attempt_expired" }]);
  await db.query("select finish_checkout_email($1,1,'accepted','late-provider-confirmation')", [
    job.id,
  ]);
  expect(await claimEmail(order)).toBeUndefined();
});

it("reconciles an unconfirmed delivery and accepts an identical acknowledgement once", async () => {
  const order = await reserve("checkout-email-reconcile");
  await apply(order);
  const job = (await claimEmail(order))!;
  await db.query("select finish_checkout_email($1,1,'unconfirmed')", [job.id]);
  expect(await claimEmail(order)).toBeUndefined();
  const acknowledge = (messageId: string) =>
    db.query("select finish_checkout_email($1,1,'accepted',$2)", [job.id, messageId]);
  await acknowledge("provider-confirmed");
  await expect(acknowledge("provider-confirmed")).resolves.toBeDefined();
  await expect(acknowledge("different-receipt")).rejects.toThrow(/no longer matches/);
  expect(await claimEmail(order)).toBeUndefined();
});

it("keeps checkout email jobs and claim and finish functions private", async () => {
  const { rows } = await db.query(
    `select has_table_privilege('authenticated','public.checkout_email_deliveries','select') as read,
      has_function_privilege('anon','public.claim_checkout_email(text,uuid)','execute') as claim,
      has_function_privilege('authenticated','public.finish_checkout_email(uuid,integer,text,text)','execute') as finish`,
  );
  expect(rows).toEqual([{ read: false, claim: false, finish: false }]);
});

it("records signed-event effects once, checks the amount and preserves a paid order after a late expiration", async () => {
  const order = await reserve("events");
  await expect(apply(order, { amount: 1 })).rejects.toThrow();
  await expect(apply(order, { mode: "live" })).rejects.toThrow();
  await expect(apply(order, { account: "acct_foreign" })).rejects.toThrow();
  expect(await apply(order)).toBe("applied");
  expect(await apply(order)).toBe("duplicate");
  expect(await apply(order, { outcome: "expired" })).toBe("ignored");
  await expect(
    apply(order, { event: "different-session", session: "cs_test_other" }),
  ).rejects.toThrow();
  const { rows } = await db.query(
    "select status,stripe_payment_intent_id from orders where id=$1",
    [order],
  );
  expect(rows[0]).toEqual({ status: "paid", stripe_payment_intent_id: "pi_" + order });
});

it("isolates refund state from clinical progress and stops stale updates after a failed refund", async () => {
  const order = await reserve("refund", "live");
  await apply(order, { mode: "live" });
  await db.query("update orders set status = 'consult_sent' where id=$1", [order]);
  const claim = (mode: string) =>
    db.query("select claim_stripe_order_refund($1,$2,$3)", [order, ACCOUNT, mode]);
  const save = (status: string, id = "re_once", amount = 19900) =>
    db.query("select save_stripe_order_refund($1,$2,'live',$3,$4,'usd',$5,$6)", [
      order,
      ACCOUNT,
      "pi_" + order,
      amount,
      id,
      status,
    ]);
  await expect(claim("test")).rejects.toThrow();
  await expect(save("succeeded")).rejects.toThrow();
  await claim("live");
  await claim("live");
  await expect(save("succeeded", "re_once", 1)).rejects.toThrow();
  await save("succeeded");
  await save("pending");
  expect(
    (
      await db.query(
        "select payment_status, refund_status from stripe_order_checkout where order_id=$1",
        [order],
      )
    ).rows[0],
  ).toEqual({ payment_status: "refunded", refund_status: "succeeded" });
  await expect(save("succeeded", "re_second")).rejects.toThrow();
  await save("failed");
  await save("succeeded");
  expect(
    (
      await db.query(
        "select payment_status, refund_status from stripe_order_checkout where order_id=$1",
        [order],
      )
    ).rows[0],
  ).toEqual({ payment_status: "paid", refund_status: "failed" });
  expect((await db.query("select status from orders where id=$1", [order])).rows[0]).toEqual({
    status: "consult_sent",
  });
});

it("restricts direct writes and reads to the service role", async () => {
  await db.exec("set role authenticated");
  try {
    await expect(db.query("select * from stripe_order_checkout")).rejects.toThrow(
      /permission denied/i,
    );
    await expect(reserve("blocked")).rejects.toThrow(/permission denied/i);
  } finally {
    await db.exec("reset role");
  }
});

it("records multiple partial refunds once and preserves the paid state until fully refunded", async () => {
  const order = await reserve("two-partial-refunds", "live");
  await apply(order, { mode: "live" });
  const save = (id: string, amount: number, status: string) =>
    db.query("select save_stripe_order_refund($1,$2,'live',$3,$4,'usd',$5,$6)", [
      order,
      ACCOUNT,
      "pi_" + order,
      amount,
      id,
      status,
    ]);
  const summary = async () =>
    (
      await db.query(
        "select payment_status, refund_status, refund_failed, refunded_amount_cents from order_overviews where id=$1",
        [order],
      )
    ).rows[0];

  await save("re_partial_first", 8000, "succeeded");
  await save("re_partial_first", 8000, "pending");
  expect(await summary()).toEqual({
    payment_status: "paid",
    refund_status: "succeeded",
    refund_failed: false,
    refunded_amount_cents: 8000,
  });
  await expect(
    db.query("select claim_stripe_order_refund($1,$2,'live')", [order, ACCOUNT]),
  ).rejects.toThrow();
  await expect(save("re_too_large", 11901, "pending")).rejects.toThrow();
  await expect(save("re_partial_first", 7999, "succeeded")).rejects.toThrow();
  await save("re_partial_failed", 11900, "failed");
  expect(await summary()).toEqual({
    payment_status: "paid",
    refund_status: "succeeded",
    refund_failed: true,
    refunded_amount_cents: 8000,
  });
  await db.query("update orders set created_at = '2026-10-01T04:00:00Z' where id = $1", [order]);
  const exported = await db.query(
    "select export_admin_orders('2026-10-01','2026-10-01','paid') as orders",
  );
  expect(exported.rows).toMatchObject([
    { orders: [{ refund_status: "succeeded", refund_failed: true, refunded_amount_cents: 8000 }] },
  ]);
  await save("re_partial_second", 11900, "pending");
  expect(await summary()).toMatchObject({ payment_status: "paid", refunded_amount_cents: 8000 });
  await save("re_partial_second", 11900, "succeeded");
  expect(await summary()).toMatchObject({
    payment_status: "refunded",
    refunded_amount_cents: 19900,
  });
  expect(
    (
      await db.query(
        "select source_key from checkout_email_deliveries where order_id=$1 and kind='refund' order by source_key",
        [order],
      )
    ).rows,
  ).toEqual([{ source_key: "re_partial_first" }, { source_key: "re_partial_second" }]);
});

it("keeps notes internal, audits one retried write, and exports only matching safe data", async () => {
  const order = await reserve("order-operations-export", "live");
  const sandbox = await reserve("order-operations-sandbox", "test");
  await apply(order, { mode: "live" });
  await db.query("update orders set created_at = '2026-12-10T05:00:00Z' where id in ($1,$2)", [
    order,
    sandbox,
  ]);
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values ($1,'operator@example.test',now(),'{\"full_name\":\"Support Operator\"}')",
    [USER],
  );
  await db.query("insert into admin_roles(user_id,role,view_orders) values ($1,'staff',true)", [
    USER,
  ]);
  const noteId = "9cb7ebd6-c5de-4df0-acba-42cda6c33680";
  const write = () =>
    db.query("select add_admin_order_note($1,$2,$3,$4)", [USER, order, noteId, "Checked delivery"]);
  await expect(write()).rejects.toThrow("order notes access required");
  await db.query("update admin_roles set manage_order_notes=true where user_id=$1", [USER]);
  await write();
  await write();
  expect((await db.query("select author_name, body from admin_order_notes")).rows).toEqual([
    { author_name: "Support Operator", body: "Checked delivery" },
  ]);
  expect(
    (await db.query("select action from admin_audit_log where object_id=$1", [order])).rows,
  ).toEqual([{ action: "add_order_note" }]);
  const result = (
    await db.query<{ exported: Record<string, unknown>[] }>(
      "select export_admin_orders('2026-12-10','2026-12-10','paid') as exported",
    )
  ).rows[0]!.exported;
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({
    order_number: "LRX-" + order,
    payment_status: "paid",
    refunded_amount_cents: 0,
  });
  expect(result[0]).not.toHaveProperty("email");
  expect(JSON.stringify(result)).not.toContain("Checked delivery");
  await db.exec("set role authenticated");
  try {
    await expect(db.query("select * from admin_order_notes")).rejects.toThrow(/permission denied/i);
    await expect(
      db.query("select export_admin_orders('2026-12-10','2026-12-10','all')"),
    ).rejects.toThrow(/permission denied/i);
  } finally {
    await db.exec("reset role");
  }
});

it("reserves a Sandbox refund once, checks the balance, and accepts a matching provider receipt", async () => {
  const order = await reserve("admin-sandbox-refund");
  await apply(order);
  const firstId = "aae50c91-57ba-4c5c-9e53-2b2bdc421a42";
  const secondId = "3bf80d39-feb6-4ea6-b36c-8e44daf5a3f1";
  const claim = (id: string, amount: number, expected: number, target = order) =>
    db.query("select claim_admin_sandbox_refund($1,$2,$3,$4,$5,$6)", [
      USER,
      target,
      ACCOUNT,
      id,
      amount,
      expected,
    ]);
  const receive = (id: string, amount: number, providerId: string, status = "succeeded") =>
    db.query("select save_admin_sandbox_refund($1,$2,$3,$4,$5,'usd',$6,$7)", [
      id,
      order,
      ACCOUNT,
      "pi_" + order,
      amount,
      providerId,
      status,
    ]);
  const refundProgress = async () =>
    (
      await db.query(
        "select refund_status, refunded_amount_cents from order_overviews where id = $1",
        [order],
      )
    ).rows[0];
  await expect(claim(firstId, 500, 19900)).rejects.toThrow(/permission/i);
  await db.query("update admin_roles set manage_order_refunds=true where user_id=$1", [USER]);
  const liveOrder = await reserve("admin-never-refund-live", "live");
  await apply(liveOrder, { mode: "live" });
  await expect(claim(firstId, 500, 19900, liveOrder)).rejects.toThrow(/unavailable/i);
  await claim(firstId, 500, 19900);
  await claim(firstId, 500, 19900);
  expect(await refundProgress()).toEqual({ refund_status: "pending", refunded_amount_cents: 0 });
  await expect(claim(firstId, 501, 19900)).rejects.toThrow(/match/i);
  await expect(claim(secondId, 19400, 19900)).rejects.toThrow(/balance/i);
  await expect(
    db.query("select claim_stripe_order_refund($1,$2,'test')", [order, ACCOUNT]),
  ).rejects.toThrow();
  await expect(receive(firstId, 501, "re_manual_partial")).rejects.toThrow(/match/i);
  await receive(firstId, 500, "re_manual_partial");
  await receive(firstId, 500, "re_manual_partial", "pending");
  expect(await refundProgress()).toEqual({
    refund_status: "succeeded",
    refunded_amount_cents: 500,
  });
  await expect(claim(secondId, 19400, 19900)).rejects.toThrow(/balance/i);
  await claim(secondId, 19400, 19400);
  await receive(secondId, 19400, "re_manual_balance");
  expect(
    (
      await db.query(
        "select payment_status, refunded_amount_cents from order_overviews where id=$1",
        [order],
      )
    ).rows,
  ).toEqual([{ payment_status: "refunded", refunded_amount_cents: 19900 }]);
  expect(
    (await db.query("select action from admin_audit_log where object_id=$1", [order])).rows,
  ).toEqual([{ action: "request_sandbox_refund" }, { action: "request_sandbox_refund" }]);
});

it("closes a reviewed Sandbox reservation after 24 hours and accepts a late provider receipt", async () => {
  const order = await reserve("close-admin-sandbox-refund");
  await apply(order);
  const reviewer = "040de9bc-b7ae-4e48-890c-15b217cddca4";
  await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [
    reviewer,
    "sandbox-reviewer@example.test",
  ]);
  await db.query(
    "insert into admin_roles(user_id,role,view_orders,manage_order_refunds) values ($1,'staff',true,true)",
    [reviewer],
  );
  const request = "16cfb0a8-97fc-4e3d-861c-69a3447f9a84";
  const replacement = "53bb9787-a350-4e72-8dff-696f39371984";
  const claim = (id: string, amount: number) =>
    db.query("select claim_admin_sandbox_refund($1,$2,$3,$4,$5,19900)", [
      reviewer,
      order,
      ACCOUNT,
      id,
      amount,
    ]);
  const close = (actor = reviewer, account = ACCOUNT) =>
    db.query("select close_admin_sandbox_refund($1,$2,$3,$4)", [actor, order, account, request]);
  const details = async () =>
    (await db.query("select admin_sandbox_refund_payment($1,$2) as payment", [order, ACCOUNT]))
      .rows[0];

  await claim(request, 500);
  expect(await details()).toMatchObject({ payment: { active: { id: request, canClose: false } } });
  await expect(close()).rejects.toThrow(/eligible/i);
  await db.query(
    "update stripe_admin_refund_requests set created_at = now() - interval '25 hours' where id = $1",
    [request],
  );
  expect(await details()).toMatchObject({ payment: { active: { id: request, canClose: true } } });
  await expect(close(replacement)).rejects.toThrow(/permission/i);
  await expect(close(reviewer, "acct_different")).rejects.toThrow(/unavailable/i);
  await db.exec("set role authenticated");
  try {
    await expect(close()).rejects.toThrow(/permission denied/i);
  } finally {
    await db.exec("reset role");
  }
  await close();
  await close();
  expect(await details()).toMatchObject({
    payment: { availableCents: 19900, active: null, paymentIntent: "pi_" + order },
  });
  await expect(claim(request, 500)).rejects.toThrow(/closed/i);
  await claim(replacement, 1000);
  await db.query(
    "select save_admin_sandbox_refund($1,$2,$3,$4,500,'usd','re_late_sandbox','succeeded')",
    [request, order, ACCOUNT, "pi_" + order],
  );
  await expect(close()).rejects.toThrow(/eligible/i);
  expect(await details()).toMatchObject({
    payment: { availableCents: 19400, active: { id: replacement } },
  });
  expect(
    (
      await db.query(
        "select refund_status, refunded_amount_cents from order_overviews where id=$1",
        [order],
      )
    ).rows,
  ).toEqual([{ refund_status: "pending", refunded_amount_cents: 500 }]);
  expect(
    (
      await db.query("select actor_id from admin_audit_log where object_id=$1 and action=$2", [
        order,
        "close_sandbox_refund_request",
      ])
    ).rows,
  ).toEqual([{ actor_id: reviewer }]);
});

it("records a full Sandbox refund and reports only live activity on the Eastern calendar", async () => {
  const sandbox = await reserve("admin-direct-full");
  const live = await reserve("summary-live", "live");
  await apply(sandbox);
  await apply(live, { mode: "live" });
  const request = "2af4fa0f-dd65-471d-9a09-96e6967dadc6";
  await db.query("select claim_admin_sandbox_refund($1,$2,$3,$4,19900,19900)", [
    USER,
    sandbox,
    ACCOUNT,
    request,
  ]);
  await db.query(
    "select save_admin_sandbox_refund($1,$2,$3,$4,19900,'usd','re_manual_full','succeeded')",
    [request, sandbox, ACCOUNT, "pi_" + sandbox],
  );
  await db.query(
    "select save_stripe_order_refund($1,$2,'live',$3,4900,'usd','re_summary','succeeded')",
    [live, ACCOUNT, "pi_" + live],
  );
  await db.query("update orders set created_at='2026-07-01T04:00:00Z' where id in ($1,$2)", [
    live,
    sandbox,
  ]);
  await db.query(
    "update stripe_order_checkout_events set received_at='2026-07-01T04:00:00Z' where order_id in ($1,$2)",
    [live, sandbox],
  );
  await db.query(
    "update stripe_order_refunds set updated_at='2026-07-02T03:59:59Z' where order_id in ($1,$2)",
    [live, sandbox],
  );
  const result = (
    await db.query("select admin_order_summary('2026-07-01','2026-07-01') as summary")
  ).rows[0];
  expect(result).toMatchObject({
    summary: {
      orders: 1,
      stripePaid: 1,
      grossCents: 19900,
      netCents: 15000,
      refunds: 1,
      refundedCents: 4900,
      intakeUnconfirmed: 1,
    },
  });
  await db.exec("set role authenticated");
  try {
    await expect(db.query("select admin_order_summary('2026-07-01','2026-07-01')")).rejects.toThrow(
      /permission denied/i,
    );
    await expect(db.query("select * from stripe_admin_refund_requests")).rejects.toThrow(
      /permission denied/i,
    );
  } finally {
    await db.exec("reset role");
  }
});

it("excludes pending refunds from the unconfirmed intake count without dropping paid orders", async () => {
  const order = await reserve("summary-pending-refund", "live");
  await apply(order, { mode: "live" });
  await db.query("update orders set created_at='2026-10-02T04:00:00Z' where id = $1", [order]);
  const summary = () =>
    db.query("select admin_order_summary('2026-10-02','2026-10-02') as summary");
  expect((await summary()).rows).toMatchObject([
    { summary: { orders: 1, stripePaid: 1, intakeUnconfirmed: 1 } },
  ]);
  await db.query("select claim_stripe_order_refund($1,$2,'live')", [order, ACCOUNT]);
  expect((await summary()).rows).toMatchObject([
    { summary: { orders: 1, stripePaid: 1, intakeUnconfirmed: 0 } },
  ]);
  await db.query(
    "select save_stripe_order_refund($1,$2,'live',$3,19900,'usd','re_intake_failed','failed')",
    [order, ACCOUNT, "pi_" + order],
  );
  expect(
    (
      await db.query(
        "select refund_status, full_refund_requested from order_overviews where id=$1",
        [order],
      )
    ).rows,
  ).toEqual([{ refund_status: "failed", full_refund_requested: true }]);
  expect((await summary()).rows).toMatchObject([
    { summary: { orders: 1, stripePaid: 1, intakeUnconfirmed: 1 } },
  ]);
});

async function paidOrderForReminder(key: string, paidHoursAgo: number, mode = "live") {
  const orderId = await reserve(key, mode);
  await apply(orderId, { mode, session: "cs_" + mode + "_" + orderId });
  await db.query(
    "update stripe_order_checkout_events set received_at = now() - make_interval(hours => $2) where order_id = $1",
    [orderId, paidHoursAgo],
  );
  return orderId;
}

async function receiveBelugaEvent(
  orderId: string,
  environment: "live" | "test",
  payload: { event: string; orderId?: string },
) {
  const masterId = environment + "_" + orderId;
  await db.query(
    "insert into beluga_visits(master_id, environment, order_id) values ($1, $2, $3)",
    [masterId, environment, orderId],
  );
  await db.query("select receive_beluga_webhook($1, $2::jsonb, $3)", [
    environment,
    JSON.stringify({ masterId, ...payload }),
    "a".repeat(64),
  ]);
}

it("reports a same-mode cancellation request without reclassifying the order or its payment", async () => {
  const order = await paidOrderForReminder("cancel-request", 30);
  await db.query("update orders set created_at = '2026-07-03T12:00:00Z' where id = $1", [order]);

  const progress = () =>
    db.query(
      "select cancellation_requested, status, payment_status, refund_status from order_overviews where id = $1",
      [order],
    );
  await receiveBelugaEvent(order, "test", { event: "CONSULT_CANCELED" });
  expect((await progress()).rows[0]).toMatchObject({ cancellation_requested: false });

  await receiveBelugaEvent(order, "live", { event: "CONSULT_CANCELED" });
  expect((await progress()).rows[0]).toEqual({
    cancellation_requested: true,
    status: "paid",
    payment_status: "paid",
    refund_status: null,
  });
  const { rows } = await db.query(
    "select admin_order_summary('2026-07-03','2026-07-03') as summary",
  );
  expect(rows[0]).toMatchObject({
    summary: { orders: 1, stripePaid: 1, intakeUnconfirmed: 0, canceled: 0 },
  });
});

it("queues the current reminder once at 24 hours and days 3, 7, 10 and 13", async () => {
  const schedule = [
    { hours: 23, day: null },
    { hours: 24, day: 1 },
    { hours: 72, day: 3 },
    { hours: 168, day: 7 },
    { hours: 240, day: 10 },
    { hours: 312, day: 13 },
    { hours: 336, day: null },
  ];
  const orders = await Promise.all(
    schedule.map(({ hours }) => paidOrderForReminder("reminder-hours-" + hours, hours)),
  );
  // A later duplicate completion should not restart the first order's clock.
  await apply(orders[1]!, {
    mode: "live",
    session: "cs_live_" + orders[1],
    event: "later-completion",
  });
  await Promise.all([
    db.query("select queue_checkout_intake_reminders()"),
    db.query("select queue_checkout_intake_reminders()"),
  ]);
  const { rows } = await db.query<{ order_id: string; reminder_day: number }>(
    "select order_id, reminder_day from checkout_intake_reminders where order_id = any($1::uuid[])",
    [orders],
  );
  expect(rows).toHaveLength(5);
  expect(orders.map((id) => rows.find((row) => row.order_id === id)?.reminder_day ?? null)).toEqual(
    schedule.map(({ day }) => day),
  );
});

it("ignores Sandbox, unpaid and closed orders and stops queued work after live intake events", async () => {
  const sandbox = await paidOrderForReminder("reminder-sandbox", 30, "test");
  const unpaid = await reserve("reminder-unpaid", "live");
  const noPaymentReceipt = await reserve("reminder-no-receipt", "live");
  await db.query("update stripe_order_checkout set payment_status = 'paid' where order_id = $1", [
    noPaymentReceipt,
  ]);
  await db.query("update orders set status = 'paid' where id = $1", [noPaymentReceipt]);
  const refunded = await paidOrderForReminder("reminder-refunded", 30);
  await db.query(
    "update stripe_order_checkout set payment_status = 'refunded' where order_id = $1",
    [refunded],
  );
  const refundRequested = await paidOrderForReminder("reminder-refund-requested", 30);
  await db.query("select claim_stripe_order_refund($1, $2, 'live')", [refundRequested, ACCOUNT]);
  const canceled = await paidOrderForReminder("reminder-canceled", 30);
  const submitted = await paidOrderForReminder("reminder-submitted", 30);
  const stillDue = await paidOrderForReminder("reminder-still-due", 30);
  await receiveBelugaEvent(canceled, "live", { event: "CONSULT_CANCELED" });
  await receiveBelugaEvent(stillDue, "test", { event: "FORM_SUBMITTED" });
  await receiveBelugaEvent(stillDue, "live", { event: "PACKAGE_DELIVERED", orderId: "vendor_123" });
  await db.query("select queue_checkout_intake_reminders()");
  await receiveBelugaEvent(submitted, "live", { event: "FORM_SUBMITTED" });
  const orders = [
    sandbox,
    unpaid,
    noPaymentReceipt,
    refunded,
    refundRequested,
    canceled,
    submitted,
    stillDue,
  ];
  const select = " where order_id = any($1::uuid[])";
  const queued = await db.query("select order_id from checkout_intake_reminders" + select, [
    orders,
  ]);
  const pending = await db.query(
    "select order_id from pending_checkout_intake_reminders" + select,
    [orders],
  );
  expect(queued.rows).toEqual(
    expect.arrayContaining([{ order_id: submitted }, { order_id: stillDue }]),
  );
  expect(queued.rows).toHaveLength(2);
  expect(pending.rows).toEqual([{ order_id: stillDue }]);
  await db.query("update checkout_intake_reminders set sent_at = now() where order_id = $1", [
    stillDue,
  ]);
  expect(
    (await db.query("select order_id from pending_checkout_intake_reminders" + select, [orders]))
      .rows,
  ).toEqual([]);
});

it("keeps the reminder queue, candidate views and cron RPC from client roles", async () => {
  for (const role of ["anon", "authenticated"]) {
    const { rows } = await db.query(
      `select has_table_privilege($1, 'public.checkout_intake_reminders', 'select') as queue,
        has_table_privilege($1, 'public.eligible_checkout_intake_reminders', 'select') as eligible,
        has_table_privilege($1, 'public.pending_checkout_intake_reminders', 'select') as pending,
        has_function_privilege($1, 'public.queue_checkout_intake_reminders()', 'execute') as enqueue`,
      [role],
    );
    expect(rows).toEqual([{ queue: false, eligible: false, pending: false, enqueue: false }]);
  }
  await db.exec("set role service_role");
  try {
    await expect(db.query("select queue_checkout_intake_reminders()")).resolves.toBeDefined();
    await expect(db.query("delete from checkout_intake_reminders")).rejects.toThrow(
      /permission denied/i,
    );
  } finally {
    await db.exec("reset role");
  }
});
