import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { monthlyListings } from "@/features/catalog/monthly-plans.server";
import { refundPolicyVersion } from "./refund-policy";
import { brandedProviderOffer } from "./beluga-checkout.server";
import {
  initialOffers,
  tphMonthlyOffer,
  tphMonthlyPriceIds,
} from "@/features/catalog/tph-monthly.server";
import { belugaStateCodes } from "@/features/catalog/beluga-states";
import { buildBelugaIntake } from "@/integrations/beluga/beluga-api.server";
import { requiresSyncVisit } from "@/integrations/beluga/beluga-booking.server";

let db: PGlite;
let preMigrationOrder: string;
const USER = "d0cb817b-997a-488c-9336-05fbf26511d5";
const ACCOUNT = "acct_example";

async function reserve(key: string, mode = "test", account = ACCOUNT, amount = 19900) {
  const { rows } = await db.query<{ id: string }>(
    "select reserve_stripe_order_checkout($1,'qa@example.test',$2,$3,$4,'sema','1','Example',$5,'https://example.test/status') id",
    [USER, mode, account, key, amount],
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

function receiveBeluga(mode: string, payload: object) {
  const fingerprint = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return db.query("select receive_beluga_webhook($1,$2,$3)", [mode, payload, fingerprint]);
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
    "20261016091814_add_fuse_brand_order_fields.sql",
    "20261021120000_claim_verified_guest_records.sql",
    "20261021120100_revoke_account_email_claims_client_grants.sql",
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
  preMigrationOrder = await reserve("pre-migration-order");
  for (const file of [
    "20261217120000_order_fulfillment_reporting.sql",
    "20261217121000_branded_monthly_prices.sql",
    "20261217130000_beluga_intake_recovery.sql",
    "20261217131000_beluga_consultation_booking.sql",
    "20261217140000_allow_beluga_booking_receipts.sql",
    "20261217150000_checkout_refund_policy.sql",
    "20261217150500_refund_modes.sql",
    "20261217151000_reconcile_order_cancellations.sql",
    "20261217151500_intake_expiry.sql",
    "20261217151800_checkout_authorizations.sql",
    "20261217152000_referral_refunds.sql",
    "20261217152500_admin_refund_actions.sql",
  ]) {
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  }
}, 30_000);
afterAll(async () => {
  await db?.close();
});

const acceptPolicy = async (
  order: string,
  { mode = "test", account = ACCOUNT, amount = 19900, version = "v1", fee = 4900 } = {},
) => {
  const { rows } = await db.query<{ accepted: boolean }>(
    "select accept_checkout_refund_policy($1,$2,$3,$4,$5,$6) accepted",
    [order, mode, account, amount, version, fee],
  );
  return rows[0]!.accepted;
};

const policyReceipt = async (order: string) => {
  const { rows } = await db.query(
    `select refund_policy_version, refund_policy_accepted_at::text, consultation_fee_cents
      from stripe_order_checkout where order_id = $1`,
    [order],
  );
  return rows[0];
};

it("does not fabricate policy receipts for historical, paid or expired orders", async () => {
  const empty = {
    refund_policy_version: null,
    refund_policy_accepted_at: null,
    consultation_fee_cents: null,
  };
  expect(await policyReceipt(preMigrationOrder)).toEqual(empty);
  for (const outcome of ["completed", "expired"]) {
    const id = await reserve("policy-" + outcome);
    await apply(id, { outcome });
    expect(await acceptPolicy(id)).toBe(false);
    expect(await policyReceipt(id)).toEqual(empty);
  }
});

it("keeps the first policy receipt through duplicate clicks and payment webhooks", async () => {
  const id = await reserve("policy-confirmed");
  expect(await acceptPolicy(id)).toBe(true);
  const first = await policyReceipt(id);
  expect(first).toEqual({
    refund_policy_version: "v1",
    refund_policy_accepted_at: expect.any(String),
    consultation_fee_cents: 4900,
  });
  expect(await acceptPolicy(id)).toBe(true);
  expect(await acceptPolicy(id, { fee: 5000 })).toBe(false);
  expect(await acceptPolicy(id, { version: "v2" })).toBe(false);
  await apply(id);
  expect(await policyReceipt(id)).toEqual(first);
});

it("refuses to attach a policy to another amount, account or environment", async () => {
  const id = await reserve("policy-scope", "live");
  expect(await acceptPolicy(id)).toBe(false);
  expect(await acceptPolicy(id, { mode: "live", amount: 19899 })).toBe(false);
  expect(await acceptPolicy(id, { mode: "live", account: "acct_other" })).toBe(false);
  await expect(acceptPolicy(id, { mode: "live", fee: 20000 })).rejects.toThrow();
  await expect(acceptPolicy(id, { mode: "live", version: " " })).rejects.toThrow();
  await expect(
    db.query(
      "update stripe_order_checkout set refund_policy_accepted_at = now() where order_id = $1",
      [id],
    ),
  ).rejects.toThrow();
  expect(await policyReceipt(id)).toMatchObject({ refund_policy_accepted_at: null });
  expect(await acceptPolicy(id, { mode: "live" })).toBe(true);
});

it("permits only the server to acknowledge terms and denies direct edits to the receipt", async () => {
  const result = await db.query(
    `select rolname, has_function_privilege(rolname,
      'accept_checkout_refund_policy(uuid,text,text,integer,text,integer)', 'execute') as can_accept,
      has_column_privilege(rolname, 'stripe_order_checkout', 'refund_policy_accepted_at', 'update') as can_edit
     from pg_roles where rolname in ('anon', 'authenticated', 'service_role') order by rolname`,
  );
  expect(result.rows).toEqual([
    { rolname: "anon", can_accept: false, can_edit: false },
    { rolname: "authenticated", can_accept: false, can_edit: false },
    { rolname: "service_role", can_accept: true, can_edit: false },
  ]);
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

it("links a paid guest order and its submitted intake only to the matching verified account", async () => {
  const email = "guest_claim@example.test";
  const {
    rows: [guest],
  } = await db.query<{ id: string }>(
    `select reserve_stripe_order_checkout(null,$1,'live',$2,'guest-before-signup','sema','1',
      'Example',19900,'https://example.test/status') id`,
    [email, ACCOUNT],
  );
  const order = guest!.id;
  await apply(order, { mode: "live", session: "cs_fixture_" + order });
  const masterId = "legacyrx_" + order;
  await db.query("insert into beluga_visits(master_id,environment,order_id) values($1,'live',$2)", [
    masterId,
    order,
  ]);
  await receiveBeluga("live", { masterId, event: "FORM_SUBMITTED" });
  const account = "befc0870-480d-4d14-9806-2b79ecd9c906";
  const other = "f9f186ad-b889-46e3-ad41-94556ff27af6";
  await db.query(
    "insert into auth.users (id,email,email_confirmed_at) values ($1,$2,null),($3,'guestXclaim@example.test',now())",
    [account, email.toUpperCase(), other],
  );
  const claim = (id: string) => db.query("select claim_verified_guest_records($1)", [id]);
  const view = async () =>
    (
      await db.query(
        "select user_id,payment_status,intake_submitted from order_fulfillment_overviews where id=$1",
        [order],
      )
    ).rows[0];
  const progress = { payment_status: "paid", intake_submitted: true };
  await claim(other);
  await expect(claim(account)).rejects.toThrow(/confirmed email/);
  expect(await view()).toEqual({ ...progress, user_id: null });
  await db.query("update auth.users set email_confirmed_at=now() where id=$1", [account]);
  await claim(account);
  await claim(account);
  expect(await view()).toEqual({ ...progress, user_id: account });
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
    await diagnose("duplicate_master_id");
    expect((await read()).rows).toEqual([
      { creation_error_code: "duplicate_master_id", attempted: true },
    ]);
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

async function reconcile(
  order: string,
  masterId: string,
  visit = "canceled",
  payment = "verified",
  account = ACCOUNT,
  intent = "pi_" + order,
  amount = 19900,
) {
  const { rows } = await db.query<{ state: string }>(
    "select reconcile_order_cancellation('test',$1,$2,$3,$4,$5,$6,$7) state",
    [order, masterId, account, intent, amount, visit, payment],
  );
  return rows[0]!.state;
}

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
    db.query<{ result: object }>("select claim_beluga_cancellation('test',$1,$2,$3,$4) result", [
      actor,
      id,
      account,
      canStart,
    ]);

  await expect(claim()).rejects.toThrow(/permission/i);
  await db.query("insert into admin_roles(user_id,role) values($1,'owner')", [actor]);
  await expect(claim(live)).rejects.toThrow(/payment unavailable/i);
  await expect(claim(order, "acct_foreign")).rejects.toThrow(/payment unavailable/i);
  expect(await claimEmail(live)).toBeUndefined();
  expect((await claim(order, ACCOUNT, false)).rows).toEqual([{ result: { state: "unavailable" } }]);
  expect((await claim()).rows).toEqual([{ result: { state: "claimed", masterId } }]);
  expect((await claim()).rows).toEqual([{ result: { state: "uncertain" } }]);
  await expect(
    db.query("select claim_stripe_order_refund($1,$2,'test')", [order, ACCOUNT]),
  ).rejects.toThrow(/confirm the beluga cancellation/i);
  await expect(
    db.query("select claim_admin_refund('test',$1,$2,$3,$4,5000,19900)", [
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
  expect((await claim(order, ACCOUNT, false)).rows).toEqual([{ result: { state: "uncertain" } }]);
  expect(await claimEmail(order)).toBeUndefined();
  expect(await reconcile(order, masterId, "unverified")).toBe("unverified");
  expect(await reconcile(order, masterId)).toBe("refund");
  expect((await claim(order, ACCOUNT, false)).rows).toEqual([{ result: { state: "canceled" } }]);
  await db.query(
    "select save_stripe_order_refund($1,$2,'test',$3,19900,'usd','re_sandbox_canceled','succeeded')",
    [order, ACCOUNT, "pi_" + order],
  );
  await receiveBeluga("test", { masterId, event: "CONSULT_CANCELED" });
  expect(await reconcile(order, masterId)).toBe("refunded");
  const { rows: paymentDetails } = await db.query(
    "select admin_refund_payment('test',$1,$2) as details",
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
  await expect(claim("live")).rejects.toThrow();
  await activateForTest(ACCOUNT, async () => {
    await claim("live");
    await claim("live");
  });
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
    db.query("select claim_admin_refund('test',$1,$2,$3,$4,$5,$6)", [
      USER,
      target,
      ACCOUNT,
      id,
      amount,
      expected,
    ]);
  const receive = (id: string, amount: number, providerId: string, status = "succeeded") =>
    db.query("select save_admin_refund('test',$1,$2,$3,$4,$5,'usd',$6,$7)", [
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
    db.query("select claim_admin_refund('test',$1,$2,$3,$4,$5,19900)", [
      reviewer,
      order,
      ACCOUNT,
      id,
      amount,
    ]);
  const close = (actor = reviewer, account = ACCOUNT) =>
    db.query("select close_admin_refund('test',$1,$2,$3,$4)", [actor, order, account, request]);
  const details = async () =>
    (await db.query("select admin_refund_payment('test',$1,$2) as payment", [order, ACCOUNT]))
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
    "select save_admin_refund('test',$1,$2,$3,$4,500,'usd','re_late_sandbox','succeeded')",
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
  await db.query("select claim_admin_refund('test',$1,$2,$3,$4,19900,19900)", [
    USER,
    sandbox,
    ACCOUNT,
    request,
  ]);
  await db.query(
    "select save_admin_refund('test',$1,$2,$3,$4,19900,'usd','re_manual_full','succeeded')",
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
  await activateForTest(ACCOUNT, async () => {
    await db.query("select claim_stripe_order_refund($1,$2,'live')", [order, ACCOUNT]);
  });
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

it("keeps scheduling private and separate from intake on the matching created visit", async () => {
  const order = await reserve("sync-consultation");
  const masterId = "legacyrx_" + order;
  await db.query("insert into beluga_visits(master_id,environment,order_id) values($1,'test',$2)", [
    masterId,
    order,
  ]);
  const mark = (value: string) =>
    db.query("update beluga_visits set booking_requirement=$2 where master_id=$1", [
      masterId,
      value,
    ]);
  await expect(mark("required")).rejects.toThrow(/beluga_booking_requirement_valid/);
  await db.query(
    "update beluga_visits set creation_status='uncertain',creation_attempted_at=now(),booking_requirement='check' where master_id=$1",
    [masterId],
  );
  await expect(mark("shared")).rejects.toThrow(/beluga_booking_requirement_valid/);
  await db.exec("set role service_role");
  try {
    // A lost POST can be reconciled after the patient has submitted the form.
    await mark("required");
    await db.query(
      "update beluga_visits set creation_status='created',beluga_created_at=now(), intake_confirmed_at=now() where master_id=$1",
      [masterId],
    );
    const outcome = await db.query(
      "select booking_requirement from beluga_visits where master_id=$1",
      [masterId],
    );
    expect(outcome.rows).toEqual([{ booking_requirement: "required" }]);
    const reports = await db.query("select * from order_fulfillment_overviews where id=$1", [
      order,
    ]);
    expect(reports.rows[0]).toMatchObject({ intake_submitted: true });
    expect(reports.rows[0]).not.toHaveProperty("schedule_link");
    expect(reports.rows[0]).not.toHaveProperty("booking_requirement");
  } finally {
    await db.exec("reset role");
  }
  for (const role of ["anon", "authenticated"]) {
    await db.exec("set role " + role);
    try {
      await expect(db.query("select booking_requirement from beluga_visits")).rejects.toThrow(
        /permission denied/i,
      );
    } finally {
      await db.exec("reset role");
    }
  }
});

it("requires a created visit with the form link cleared to record intake confirmation", async () => {
  const order = await reserve("intake-constraints");
  const masterId = "legacyrx_" + order;
  await db.query("insert into beluga_visits(master_id,environment,order_id) values($1,'test',$2)", [
    masterId,
    order,
  ]);
  const confirm = () =>
    db.query("update beluga_visits set intake_confirmed_at = now() where master_id = $1", [
      masterId,
    ]);
  await expect(confirm()).rejects.toThrow(/beluga_visit_confirmed_intake_has_no_link/);
  await db.query(
    `update beluga_visits set creation_status = 'created', beluga_created_at = now(),
     form_link = 'https://example.test/form' where master_id = $1`,
    [masterId],
  );
  await expect(confirm()).rejects.toThrow(/beluga_visit_confirmed_intake_has_no_link/);
  const result = await db.query(
    `update beluga_visits set intake_confirmed_at = now(), form_link = null where master_id = $1
     returning creation_retry_attempted, intake_confirmed_at is not null as submitted`,
    [masterId],
  );
  expect(result.rows).toEqual([{ creation_retry_attempted: false, submitted: true }]);
});

it("shows same-mode API intake evidence while leaving reminder eligibility to the existing webhook rule", async () => {
  const order = await paidOrderForReminder("intake-confirmation", 30);
  const evidence = "evidence_" + order;
  const progress = () =>
    db.query("select intake_submitted, payment_status from order_overviews where id = $1", [order]);
  const eligibility = () =>
    db.query("select 1 from eligible_checkout_intake_reminders where order_id = $1", [order]);
  await db.query(
    `insert into beluga_visits (master_id, environment, order_id, creation_status, beluga_created_at, intake_confirmed_at)
     values ($1, 'test', $2, 'created', now(), now())`,
    ["test_" + evidence, order],
  );
  expect((await progress()).rows).toEqual([{ intake_submitted: false, payment_status: "paid" }]);
  expect((await eligibility()).rows).toHaveLength(1);
  await db.query(
    `insert into beluga_visits (master_id, environment, order_id, creation_status, beluga_created_at, intake_confirmed_at)
     values ($1, 'live', $2, 'created', now(), now())`,
    [evidence, order],
  );
  expect((await progress()).rows).toEqual([{ intake_submitted: true, payment_status: "paid" }]);
  expect((await eligibility()).rows).toHaveLength(1);
  const receiptCount = () =>
    db.query("select event from beluga_webhook_events where master_id = $1", [evidence]);
  expect((await receiptCount()).rows).toHaveLength(0);
  await db.query("select receive_beluga_webhook('live', $1::jsonb, $2)", [
    JSON.stringify({ masterId: evidence, event: "FORM_SUBMITTED" }),
    "a".repeat(64),
  ]);
  expect((await receiptCount()).rows).toEqual([{ event: "FORM_SUBMITTED" }]);
  expect((await progress()).rows).toEqual([{ intake_submitted: true, payment_status: "paid" }]);
  expect((await eligibility()).rows).toHaveLength(0);
});

it("keeps late and repeated booking receipts separate from clinical and financial state", async () => {
  const order = await paidOrderForReminder("booking-receipts", 30);
  const masterId = "legacyrx_" + order;
  await db.query(
    `insert into beluga_visits
      (master_id, environment, order_id, creation_status, beluga_created_at, booking_requirement)
     values ($1, 'live', $2, 'created', now(), 'required')`,
    [masterId, order],
  );
  const overview = async () =>
    (await db.query("select * from order_fulfillment_overviews where id = $1", [order])).rows[0];
  const before = await overview();
  expect(before).toMatchObject({
    payment_status: "paid",
    refund_status: null,
    intake_submitted: false,
    cancellation_requested: false,
    consultation_completed: false,
  });
  for (const event of [
    "BOOKING_RESCHEDULED",
    "BOOKING_CANCELLED",
    "BOOKING_CREATED",
    "NO_SHOW",
    "BOOKING_CANCELLED",
  ]) {
    await receiveBeluga("live", { masterId, event });
    expect(await overview()).toEqual(before);
  }
  expect(
    (await db.query("select booking_requirement from beluga_visits where master_id=$1", [masterId]))
      .rows,
  ).toEqual([{ booking_requirement: "required" }]);
  expect(
    (await db.query("select 1 from eligible_checkout_intake_reminders where order_id=$1", [order]))
      .rows,
  ).toHaveLength(1);
  await receiveBeluga("live", { masterId, event: "CONSULT_CANCELED" });
  expect(await overview()).toMatchObject({ cancellation_requested: true });
});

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
  await activateForTest(ACCOUNT, async () => {
    await db.query("select claim_stripe_order_refund($1, $2, 'live')", [refundRequested, ACCOUNT]);
  });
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

it("projects separate pharmacy orders and trackers without letting a late failure undo delivery", async () => {
  const order = await reserve("fulfillment-current", "live");
  const sandbox = await reserve("fulfillment-sandbox");
  await apply(order, { mode: "live" });
  await apply(sandbox);
  await db.query("update orders set created_at = '2026-12-13T18:00:00Z' where id in ($1,$2)", [
    order,
    sandbox,
  ]);
  for (const [masterId, mode, id] of [
    ["ship_live", "live", order],
    ["ship_mismatched", "test", order],
    ["ship_sandbox", "test", sandbox],
  ]) {
    await db.query("insert into beluga_visits(master_id,environment,order_id) values ($1,$2,$3)", [
      masterId,
      mode,
      id,
    ]);
  }

  async function receive(masterId: string, shipment: string, event: string, info?: object) {
    const mode = masterId === "ship_live" ? "live" : "test";
    const payload = { masterId, orderId: shipment, event, info };
    await receiveBeluga(mode, payload);
  }
  const readOrder = () =>
    db.query(
      "select fulfillment_status, pharmacy_orders, tracking_statuses from order_fulfillment_overviews where id = $1",
      [order],
    );
  await receive("ship_sandbox", "sandbox-order", "PHARMACY_ORDER_DELIVERED");
  await receive("ship_mismatched", "wrong-mode", "PACKAGE_DELIVERY_FAILED", { trackerId: "wrong" });
  expect((await readOrder()).rows[0]).toEqual({
    fulfillment_status: null,
    pharmacy_orders: [],
    tracking_statuses: [],
  });
  await receive("ship_live", "pharmacy-a", "PHARMACY_ORDER_SHIPPED", {
    tracking: "pharmacy-guess",
    carrier: " Pharmacy Carrier ",
  });
  expect((await readOrder()).rows[0]).toMatchObject({
    fulfillment_status: "shipped",
    pharmacy_orders: [{ orderId: "pharmacy-a", carrier: "Pharmacy Carrier", packages: [] }],
    tracking_statuses: [],
  });
  await receive("ship_live", "pharmacy-a", "PACKAGE_IN_TRANSIT", {
    trackerId: "one",
    carrier: "Package Carrier",
  });
  await receive("ship_live", "pharmacy-a", "PACKAGE_DELIVERED", { trackerId: "one" });
  await receive("ship_live", "pharmacy-a", "PACKAGE_DELIVERY_FAILED", {
    trackerId: "one",
    carrier: " ",
  });
  await receive("ship_live", "pharmacy-a", "PACKAGE_IN_TRANSIT", {
    trackerId: "two",
    tracking: "carrier-two",
    carrier: "Second Carrier",
  });
  await receive("ship_live", "pharmacy-a", "PACKAGE_DELIVERY_FAILED", { tracking: "carrier-two" });
  await receive("ship_live", "pharmacy-a", "PACKAGE_DELIVERED");
  await receive("ship_live", "pharmacy-b", "PHARMACY_ORDER_IN_FULFILLMENT");
  expect((await readOrder()).rows).toEqual([
    {
      fulfillment_status: "delivery_failed",
      tracking_statuses: ["delivered", "delivery_failed"],
      pharmacy_orders: [
        {
          orderId: "pharmacy-a",
          status: "delivery_failed",
          carrier: "Pharmacy Carrier",
          packages: [
            { trackerId: "one", carrier: "Package Carrier", status: "delivered" },
            { trackerId: "two", carrier: "Second Carrier", status: "delivery_failed" },
          ],
        },
        { orderId: "pharmacy-b", status: "order_processing", carrier: null, packages: [] },
      ],
    },
  ]);
  const csv = await db.query(
    "select export_admin_orders('2026-12-13','2026-12-13','delivery_failed') as exported",
  );
  expect(csv.rows).toMatchObject([
    {
      exported: [
        {
          order_number: "LRX-" + order,
          fulfillment_status: "delivery_failed",
          tracking_statuses: ["delivered", "delivery_failed"],
        },
      ],
    },
  ]);
  expect(JSON.stringify(csv.rows)).not.toMatch(/trackerId|carrier-two|pharmacy-guess|Carrier/);
  expect(
    (await db.query("select admin_order_summary('2026-12-13','2026-12-13') as summary")).rows,
  ).toMatchObject([{ summary: { orders: 1, deliveryFailed: 1 } }]);
  expect(
    (await db.query("select export_stripe_order_references('2026-12-13','2026-12-13') as refs"))
      .rows,
  ).toEqual([{ refs: [{ order_number: "LRX-" + order, payment_intent_id: "pi_" + order }] }]);

  await receive("ship_live", "pharmacy-a", "PACKAGE_DELIVERED", { trackerId: "two" });
  expect((await readOrder()).rows[0]).toMatchObject({
    fulfillment_status: "shipped",
    tracking_statuses: ["delivered"],
  });
  await receive("ship_live", "pharmacy-b", "PHARMACY_ORDER_DELIVERED");
  expect((await readOrder()).rows[0]).toMatchObject({ fulfillment_status: "delivered" });
});

it("keeps a delivery issue visible when an older tracking payload is replayed", async () => {
  const order = await reserve("replayed-tracker", "live");
  await apply(order, { mode: "live" });
  await db.query("update orders set created_at = '2026-12-11T15:00:00Z' where id = $1", [order]);
  await db.query(
    "insert into beluga_visits(master_id,environment,order_id) values ('replayed_tracker','live',$1)",
    [order],
  );
  const transit = {
    masterId: "replayed_tracker",
    orderId: "replayed-order",
    event: "PACKAGE_IN_TRANSIT",
    info: { trackerId: "replayed-package" },
  };
  const failed = { ...transit, event: "PACKAGE_DELIVERY_FAILED" };
  await receiveBeluga("live", transit);
  await receiveBeluga("live", failed);
  await receiveBeluga("live", transit);
  const receipts = await db.query(
    `update beluga_webhook_events
     set received_at = '2026-12-11T15:01:00Z'::timestamptz + case
       when possible_duplicate then interval '2 minutes'
       when event = 'PACKAGE_DELIVERY_FAILED' then interval '1 minute'
       else interval '0 minutes' end
     where master_id = 'replayed_tracker'
     returning possible_duplicate`,
  );
  expect(receipts.rows).toHaveLength(3);
  expect(receipts.rows).toContainEqual({ possible_duplicate: true });
  expect(
    (
      await db.query(
        "select fulfillment_status, tracking_statuses from order_fulfillment_overviews where id=$1",
        [order],
      )
    ).rows,
  ).toEqual([{ fulfillment_status: "delivery_failed", tracking_statuses: ["delivery_failed"] }]);
  expect(
    (await db.query("select admin_order_summary('2026-12-11','2026-12-11') summary")).rows,
  ).toMatchObject([{ summary: { deliveryFailed: 1, shipped: 0 } }]);
  expect(
    (
      await db.query(
        "select export_admin_orders('2026-12-11','2026-12-11','delivery_failed') exported",
      )
    ).rows,
  ).toMatchObject([{ exported: [{ tracking_statuses: ["delivery_failed"] }] }]);
});

it("counts paid prescribed orders awaiting pharmacy and removes them at fulfillment or cancellation", async () => {
  const day = "2026-12-14";
  const summary = () => db.query("select admin_order_summary($1,$1) as summary", [day]);
  const prescribed = { event: "CONSULT_CONCLUDED", visitOutcome: "prescribed" };
  const referred = { event: "CONSULT_CONCLUDED", visitOutcome: "referred" };
  const written = { event: "RX_WRITTEN" };
  const canceled = { event: "CONSULT_CANCELED" };
  const filling = { event: "PHARMACY_ORDER_IN_FULFILLMENT", orderId: "pharmacy-awaiting-test" };

  function receipt(masterId: string, payload: object, mode = "live") {
    return receiveBeluga(mode, { masterId, ...payload });
  }

  async function prepare(key: string, events: object[], { mode = "live", pay = true } = {}) {
    const order = await reserve(key, mode);
    await db.query("update orders set created_at=$2 where id=$1", [order, day + "T12:00:00Z"]);
    if (pay) await apply(order, { mode });
    await db.query("insert into beluga_visits(master_id,environment,order_id) values ($1,$2,$3)", [
      key,
      mode,
      order,
    ]);
    for (const event of events) await receipt(key, event, mode);
    return order;
  }

  await prepare("waiting_approved", [prescribed]);
  await prepare("waiting_prescribed", [written]);
  await prepare("waiting_canceled", [written, canceled]);
  await prepare("waiting_conflicting", [written, referred]);
  await prepare("waiting_sandbox", [written], { mode: "test" });
  await prepare("waiting_unpaid", [written], { pay: false });
  const expired = await prepare("waiting_expired", [], { pay: false });
  await apply(expired, { mode: "live", outcome: "expired" });
  await prepare("waiting_no_rx", [{ event: "FORM_SUBMITTED" }]);
  const refunding = await prepare("waiting_refund", [written]);
  await activateForTest(ACCOUNT, async () => {
    await db.query("select claim_stripe_order_refund($1,$2,'live')", [refunding, ACCOUNT]);
  });
  await db.query(
    `insert into orders (order_number,email,medication,plan_id,product_id,product_name,
       subtotal,total,status,created_at)
     values ('LRX-QA-FUSE-WAIT','qa-fuse@example.test','sema','1','fuse','Example',199,199,'prescribed',$1)`,
    [day + "T12:00:00Z"],
  );

  expect((await summary()).rows).toMatchObject([
    {
      summary: {
        awaitingFulfillment: 3,
        inFulfillment: 0,
        stripeUnpaid: 2,
        stripeAwaitingPayment: 1,
      },
    },
  ]);
  await receipt("waiting_approved", filling);
  await receipt("waiting_approved", filling);
  await receipt("waiting_prescribed", canceled);
  expect((await summary()).rows).toMatchObject([
    { summary: { awaitingFulfillment: 1, inFulfillment: 1 } },
  ]);
});

it("maps every seeded monthly price to a distinct TPH Favorite and reserves the displayed product", async () => {
  const { rows } = await db.query<{
    id: string;
    product: string;
    strength: string;
    amount_cents: number;
  }>("select id, product, strength, amount_cents from branded_monthly_prices order by id");
  expect(rows).toHaveLength(22);
  const active = monthlyListings(rows);
  expect(active.map((plan) => plan.rates.map((r) => [r.strength, r.amountCents]))).toEqual([
    [["0.25 mg", 34900]],
    [["1.5 mg", 29900]],
    [["2.5 mg", 44900]],
    [["0.8 mg", 29900]],
  ]);
  const listings = monthlyListings(
    rows,
    tphMonthlyPriceIds.map((id) => tphMonthlyOffer(id)!),
  );
  expect(listings.map((plan) => [plan.id, plan.rates.length])).toEqual([
    ["wegovy-injection", 6],
    ["wegovy-tablet", 4],
    ["zepbound-injection", 6],
    ["foundayo-tablet", 6],
  ]);
  for (const plan of listings) {
    for (const rate of plan.rates) {
      const row = rows.find((row) => row.id === plan.id + "-" + rate.strength.split(" ")[0]);
      expect(row).toMatchObject({ strength: rate.strength, amount_cents: rate.amountCents });
    }
  }
  const ids = new Set<string>();
  const states = Object.values(belugaStateCodes).sort();
  expect(states).toHaveLength(51);
  await db.exec("begin");
  try {
    for (const price of rows) {
      const offer = tphMonthlyOffer(price.id)!;
      expect([...offer.states].sort()).toEqual(states);
      const input = {
        ...offer,
        firstName: "Sample",
        lastName: "Person",
        phone: "2025550101",
        state: "District of Columbia",
        email: "qa@example.test",
        dateOfBirth: "1990-01-01",
      };
      const { formObj, pharmacyId } = buildBelugaIntake("fixture", input);
      const syncStates = Object.keys(belugaStateCodes).flatMap((state) => {
        const visit = buildBelugaIntake("fixture", { ...input, state });
        const code = visit.formObj.state;
        return requiresSyncVisit(code, { stage: "initial", visitType: visit.visitType })
          ? [code]
          : [];
      });
      expect(syncStates.sort()).toEqual(["KS", "LA", "MS", "NM", "WV"]);
      expect(pharmacyId).toBe("271328");
      expect(formObj.state).toBe("DC");
      expect(formObj).not.toHaveProperty("states");
      expect(formObj.patientPreference).toHaveLength(1);
      const [preference] = formObj.patientPreference;
      ids.add(preference.medId);
      const [brand, form] = price.product.split(" ");
      expect(preference.name.split(" ")[0]).toBe(brand);
      expect(preference.name.includes("Oral Tablet")).toBe(form === "tablet");
      expect(preference.strength.split("/")[0]).toBe(price.strength.toUpperCase());
      expect(preference.refills).toBe("0");
      // The LegacyRX Favorites API parameters differ from the pharmacy's 30-day pricing unit.
      const tablet = form === "tablet";
      expect(preference.daysSupply).toBe(
        tablet || price.id === "wegovy-injection-0.5" ? "30" : "28",
      );
      if (tablet) {
        expect(preference.quantity).toBe("30");
      } else if (brand === "Zepbound") {
        expect(preference.name).toContain("KwikPen");
        expect(preference.quantity).toBe("2.4");
      } else if (price.id === "wegovy-injection-7.2") {
        expect(preference.name).toContain("Wegovy HD");
        expect(preference.quantity).toBe("4");
      } else {
        expect(preference.quantity).toBe(preference.strength.endsWith("/0.5ML") ? "2" : "3");
      }
      expect(offer.priceId).toBe(price.id);
      const key = "monthly-" + price.id;
      await db.query(
        `select reserve_branded_stripe_checkout($1,'qa@example.test','test',$2,$3,'branded',$4,$5,
          'https://example.test/status',$6)`,
        [USER, ACCOUNT, key, price.id, price.amount_cents, offer],
      );
      const saved = await db.query(
        `select q.amount_cents, q.checkout_offer, o.product_name, o.plan_id
         from stripe_order_checkout q join orders o on o.id=q.order_id where checkout_key=$1`,
        [key],
      );
      expect(saved.rows).toEqual([
        {
          amount_cents: price.amount_cents,
          checkout_offer: offer,
          product_name: price.product + " " + price.strength,
          plan_id: "1",
        },
      ]);
    }
    expect(ids.size).toBe(22);
  } finally {
    await db.exec("rollback");
  }
});

it.each(initialOffers)(
  "keeps $priceId consistent through payment, Owner cancellation, refund and replay",
  async (initial) => {
    await db.exec("begin");
    try {
      const offer = brandedProviderOffer.parse(initial);
      const price = (
        await db.query<{ amount_cents: number; product: string; strength: string }>(
          "select amount_cents, product, strength from branded_monthly_prices where id=$1",
          [offer.priceId],
        )
      ).rows[0]!;
      const amount = price.amount_cents;
      const { rows } = await db.query<{ id: string }>(
        `select reserve_branded_stripe_checkout($1,'qa@example.test','test',$2,$3,'branded',$4,$5,
          'https://example.test/status',$6) id`,
        [USER, ACCOUNT, "initial-" + offer.priceId, offer.priceId, amount, offer],
      );
      const order = rows[0]!.id;
      const masterId = "legacyrx_" + order;
      const intent = "pi_" + order;
      const overview = async () =>
        (
          await db.query(
            `select environment, product_name, payment_status, refund_status, refunded_amount_cents
         from order_fulfillment_overviews where id=$1`,
            [order],
          )
        ).rows[0];

      expect(await acceptPolicy(order, { amount, version: refundPolicyVersion })).toBe(true);
      expect(await apply(order, { amount })).toBe("applied");
      expect(await overview()).toMatchObject({
        environment: "stripe_test",
        product_name: price.product + " " + price.strength,
        payment_status: "paid",
      });
      await db.query(
        "insert into beluga_visits(master_id,environment,order_id,creation_status,beluga_created_at) values($1,'test',$2,'created',now())",
        [masterId, order],
      );
      const owner = crypto.randomUUID();
      await db.query(
        "insert into auth.users(id,email,email_confirmed_at) values($1,'tester@example.test',now())",
        [owner],
      );
      await db.query("insert into admin_roles(user_id,role) values($1,'owner')", [owner]);
      const claim = await db.query(
        "select claim_beluga_cancellation('test',$1,$2,$3,true) result",
        [owner, order, ACCOUNT],
      );
      expect(claim.rows).toEqual([{ result: { state: "claimed", masterId } }]);
      await db.query("select save_beluga_cancellation('test',$1,$2,$3,$4,'canceled',false)", [
        ACCOUNT,
        owner,
        order,
        masterId,
      ]);
      const check = () =>
        reconcile(order, masterId, "canceled", "verified", ACCOUNT, intent, amount);
      expect(await check()).toBe("refund");
      await db.query("select save_stripe_order_refund($1,$2,'test',$3,$4,'usd',$5,'succeeded')", [
        order,
        ACCOUNT,
        intent,
        amount,
        "re_" + order,
      ]);
      await receiveBeluga("test", { masterId, event: "CONSULT_CANCELED" });
      await apply(order, { amount });
      expect(await check()).toBe("refunded");
      expect(await overview()).toMatchObject({
        environment: "stripe_test",
        payment_status: "refunded",
        refund_status: "succeeded",
        refunded_amount_cents: amount,
      });
    } finally {
      await db.exec("rollback");
    }
  },
);

it("audits owner price changes, rejects stale quotes and preserves an existing amount and provider mapping", async () => {
  const owner = "566b2844-06ed-4816-9584-98c691206374";
  const priceId = "wegovy-injection-0.25";
  const offer = { priceId, pharmacyId: "sandbox", patientPreference: [{ medId: "original" }] };
  const seed = (await db.query("select count(*)::integer as count from branded_monthly_prices"))
    .rows;
  expect(seed).toEqual([{ count: 22 }]);

  await db.query(
    "insert into auth.users(id,email,email_confirmed_at) values ($1,'pricing-owner@example.test',now())",
    [owner],
  );
  await db.query("insert into admin_roles(user_id,role) values ($1,'owner')", [owner]);
  const update = (actor: string, version: number, cents: number) =>
    db.query("select * from update_branded_monthly_price($1,$2,$3,$4)", [
      actor,
      priceId,
      version,
      cents,
    ]);
  const reserveBrand = (key: string, expected: number, terms = offer) =>
    db.query<{ id: string }>(
      `select reserve_branded_stripe_checkout($1,'qa@example.test','test',$2,$3,'branded',$4,$5,
      'https://example.test/status',$6) as id`,
      [USER, ACCOUNT, key, priceId, expected, terms],
    );
  const first = (await reserveBrand("brand-price-first", 34900)).rows[0]!.id;
  await expect(update(USER, 0, 35900)).rejects.toThrow(/Owner access required/);
  await expect(update(owner, 0, 4899)).rejects.toThrow(/check constraint/);
  await expect(reserveBrand("brand-under-floor", 4899)).rejects.toThrow(/configuration/);
  expect((await update(owner, 0, 35900)).rows[0]).toMatchObject({
    version: 1,
    amount_cents: 35900,
  });
  const updated = await db.query<{ id: string; amount_cents: number }>(
    "select id, amount_cents from branded_monthly_prices",
  );
  expect(monthlyListings(updated.rows)[0].rates.map((r) => r.amountCents)).toEqual([35900]);
  expect(updated.rows.find((row) => row.id === "wegovy-injection-0.5")?.amount_cents).toBe(34900);
  await update(owner, 0, 35900);
  await expect(update(owner, 0, 36900)).rejects.toThrow(/Price changed/);
  await expect(reserveBrand("brand-price-second", 34900)).rejects.toThrow(/quote changed/);
  await expect(
    reserveBrand("brand-price-first", 34900, { ...offer, pharmacyId: "changed" }),
  ).rejects.toThrow(/quote changed/);
  expect((await reserveBrand("brand-price-first", 34900)).rows).toEqual([{ id: first }]);
  await reserve("before-brand-catalog");
  await expect(reserveBrand("before-brand-catalog", 19900)).rejects.toThrow(/quote changed/);
  const second = (await reserveBrand("brand-price-second", 35900)).rows[0]!.id;
  expect(
    (
      await db.query(
        `select q.amount_cents, q.checkout_offer, o.product_name
     from stripe_order_checkout q join orders o on o.id=q.order_id
     where q.order_id in ($1,$2) order by q.amount_cents`,
        [first, second],
      )
    ).rows,
  ).toEqual([
    { amount_cents: 34900, checkout_offer: offer, product_name: "Wegovy injection 0.25 mg" },
    { amount_cents: 35900, checkout_offer: offer, product_name: "Wegovy injection 0.25 mg" },
  ]);
  expect(
    (await db.query("select result from admin_audit_log where object_id=$1", [priceId])).rows,
  ).toEqual([{ result: "success" }]);
  await db.exec("set role authenticated");
  try {
    await expect(db.query("select * from branded_monthly_prices")).rejects.toThrow(
      /permission denied/,
    );
    await expect(update(owner, 1, 36900)).rejects.toThrow(/permission denied/);
    await expect(
      db.query("select export_stripe_order_references('2026-12-13','2026-12-13')"),
    ).rejects.toThrow(/permission denied/);
  } finally {
    await db.exec("reset role");
  }
});

it("accepts the previous checkout and reporting calls after both migrations", async () => {
  expect(await reserve("pre-migration-order")).toBe(preMigrationOrder);
  await apply(preMigrationOrder);
  expect(
    (
      await db.query(
        "select payment_status, checkout_offer from stripe_order_checkout where order_id = $1",
        [preMigrationOrder],
      )
    ).rows,
  ).toEqual([{ payment_status: "paid", checkout_offer: null }]);

  // The existing app reads the same JSON fields and uses the same report signatures.
  const legacy = await reserve("previous-report-contract", "live");
  await apply(legacy, { mode: "live" });
  await db.query("update orders set created_at = '2026-08-23T16:00:00Z' where id = $1", [legacy]);
  await db.exec("set role service_role");
  try {
    expect(
      (await db.query("select admin_order_summary('2026-08-23','2026-08-23') summary")).rows,
    ).toMatchObject([{ summary: { orders: 1, stripePaid: 1, intakeUnconfirmed: 1 } }]);
    expect(
      (await db.query("select export_admin_orders('2026-08-23','2026-08-23','paid') exported"))
        .rows,
    ).toMatchObject([
      {
        exported: [
          {
            order_number: "LRX-" + legacy,
            status: "paid",
            payment_status: "paid",
            fulfillment_status: null,
            refund_status: null,
            refunded_amount_cents: 0,
          },
        ],
      },
    ]);
  } finally {
    await db.exec("reset role");
  }
});

it("takes a snapshot only for new legacy checkouts and leaves pre-migration orders intact", async () => {
  const offer = {
    pharmacyId: "legacy-pharmacy",
    states: ["FL"],
    patientPreference: [{ medId: "legacy-medication" }],
  };
  const legacyCheckout = (key: string, terms = offer) =>
    db.query<{ id: string }>(
      `select reserve_legacy_stripe_checkout($1,'qa@example.test','test',$2,$3,'sema','1','Example',
      19900,'https://example.test/status',$4) as id`,
      [USER, ACCOUNT, key, terms],
    );
  expect((await legacyCheckout("pre-migration-order")).rows).toEqual([{ id: preMigrationOrder }]);
  const result = await legacyCheckout("legacy-snapshot");
  const newOrder = result.rows[0]!.id;
  expect((await legacyCheckout("legacy-snapshot")).rows).toEqual(result.rows);
  await expect(
    legacyCheckout("legacy-snapshot", { ...offer, states: ["FL", "KS"] }),
  ).rejects.toThrow(/Checkout quote changed/);
  await expect(
    legacyCheckout("legacy-snapshot", { ...offer, pharmacyId: "other" }),
  ).rejects.toThrow(/Checkout quote changed/);
  expect(
    (
      await db.query(
        "select order_id,checkout_offer from stripe_order_checkout where order_id in ($1,$2)",
        [preMigrationOrder, newOrder],
      )
    ).rows,
  ).toEqual(
    expect.arrayContaining([
      { order_id: preMigrationOrder, checkout_offer: null },
      { order_id: newOrder, checkout_offer: offer },
    ]),
  );
});

async function cancellationVisit(key: string, mode = "test", account = ACCOUNT) {
  const order = await reserve("cancel-" + key, mode, account);
  await apply(order, { mode, account });
  const masterId = "legacyrx_" + order;
  await db.query(
    "insert into beluga_visits(master_id,environment,order_id,creation_status,beluga_created_at) values($1,$2,$3,'created',now())",
    [masterId, mode, order],
  );
  const notify = (event = "CONSULT_CANCELED") =>
    receiveBeluga(mode, {
      masterId,
      event,
      ...(event === "CONSULT_CONCLUDED" && { visitOutcome: "referred" }),
      ...((event.startsWith("PHARMACY_") || event.startsWith("PACKAGE_")) && {
        orderId: "pharmacy-one",
      }),
    });
  const status = async () =>
    (
      await db.query(
        `select c.outcome, c.review_reason, c.next_check_at is not null scheduled, q.refund_requested_at::text requested
     from beluga_order_cancellations c join stripe_order_checkout q using(order_id) where order_id=$1`,
        [order],
      )
    ).rows;
  return { order, masterId, notify, status };
}

it("blocks the pre-deploy cancellation button while preserving manual Sandbox refund access", async () => {
  const actor = crypto.randomUUID();
  const { order, status } = await cancellationVisit("pre-deploy");
  const legacyClaim = () =>
    db.query("select claim_sandbox_beluga_cancellation($1,$2,$3,true) result", [
      actor,
      order,
      ACCOUNT,
    ]);
  await expect(legacyClaim()).rejects.toThrow(/permission/i);
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at) values($1,'legacy@example.test',now())",
    [actor],
  );
  await db.query("insert into admin_roles(user_id,role) values($1,'owner')", [actor]);
  const { rows } = await db.query(
    `select admin_sandbox_refund_payment($1,$2) as older,
            admin_refund_payment('test',$1,$2) as current`,
    [order, ACCOUNT],
  );
  expect(rows[0]).toMatchObject({
    older: {
      cancellation: "unavailable",
      canResumeCancellationRefund: false,
      availableCents: 19900,
    },
    current: { cancellation: "ready", availableCents: 19900 },
  });
  expect((await legacyClaim()).rows).toEqual([{ result: { state: "unavailable" } }]);
  expect(await status()).toEqual([]);
});

it.each(["api", "webhook"])(
  "queues late %s evidence for an in-flight legacy cancellation without backfilling historical claims",
  async (source) => {
    const account = "acct_upgrade" + source;
    const late = await cancellationVisit("late-legacy-" + source, "test", account);
    const historical = await cancellationVisit("untouched-legacy-" + source, "test", account);
    for (const { order, masterId } of [late, historical]) {
      await db.query(
        "insert into beluga_order_cancellations(order_id,master_id,next_check_at) values($1,$2,null)",
        [order, masterId],
      );
    }
    const save = () =>
      db.query("select save_sandbox_beluga_cancellation(null,$1,$2,'canceled')", [
        late.order,
        late.masterId,
      ]);
    if (source === "webhook") await late.notify();
    else await save();
    expect(await late.status()).toMatchObject([
      { outcome: "uncertain", scheduled: true, requested: null },
    ]);
    expect(await historical.status()).toMatchObject([{ scheduled: false, requested: null }]);
    const due = () => db.query("select * from due_order_cancellations('test',$1)", [account]);
    expect((await due()).rows).toEqual([{ order_id: late.order }]);
    if (source === "webhook") await save();
    else await late.notify();
    expect((await due()).rows).toEqual([]);
    expect(await reconcile(late.order, late.masterId, "canceled", "verified", account)).toBe(
      "refund",
    );
  },
);

it("queues a webhook-only cancellation once and isolates the account, order, intent and amount", async () => {
  const account = "acct_isolated";
  const { order, masterId, notify, status } = await cancellationVisit("receipt", "test", account);
  await receiveBeluga("live", { event: "CONSULT_CANCELED", masterId });
  await notify("FORM_SUBMITTED");
  expect(await status()).toEqual([]);
  await notify();
  await notify();
  const due = async (id: string) =>
    (await db.query("select * from due_order_cancellations('test',$1)", [id])).rows;
  expect(await due("acct_wrong")).toEqual([]);
  expect(await due(account)).toEqual([{ order_id: order }]);
  expect(await due(account)).toEqual([]);
  const check = (opts: { id?: string; intent?: string; amount?: number } = {}) =>
    reconcile(
      order,
      opts.id ?? masterId,
      "canceled",
      "verified",
      account,
      opts.intent,
      opts.amount,
    );
  expect(await reconcile(order, masterId)).toBe("unavailable");
  expect(await check({ id: "other_visit" })).toBe("unavailable");
  expect(await check({ intent: "pi_other" })).toBe("unavailable");
  expect(await check({ amount: 15000 })).toBe("unavailable");
  expect(await status()).toEqual([
    { outcome: "uncertain", review_reason: null, scheduled: true, requested: null },
  ]);
  expect(await check()).toBe("refund");
  const confirmed = await status();
  expect(confirmed).toMatchObject([{ outcome: "canceled", requested: expect.any(String) }]);
  await notify();
  expect(await check()).toBe("processing");
  expect(await status()).toEqual(confirmed);
  await db.query(
    "update beluga_order_cancellations set refund_lease_until=now() where order_id=$1",
    [order],
  );
  expect(await check()).toBe("refund");
  expect(await status()).toEqual(confirmed);
  const live = await cancellationVisit("real-mode", "live", account);
  await live.notify();
  expect(await live.status()).toEqual([]);
  expect(await reconcile(live.order, live.masterId, "canceled", "verified", account)).toBe(
    "unavailable",
  );
});

it("holds a timed-out request until cancellation evidence arrives and never restarts on replay", async () => {
  const account = "acct_retry";
  const { order, masterId, notify, status } = await cancellationVisit("timeout", "test", account);
  await db.query(
    "insert into beluga_order_cancellations(order_id, master_id, api_outcome,checks,next_check_at) values ($1,$2,'uncertain',5,now())",
    [order, masterId],
  );
  await db.query("select * from due_order_cancellations('test',$1)", [account]);
  expect(await reconcile(order, masterId, "canceled", "verified", account)).toBe("unverified");
  expect(await status()).toMatchObject([{ scheduled: false, requested: null }]);
  await notify();
  expect(await status()).toMatchObject([{ scheduled: true, requested: null }]);
  await db.query(
    "update beluga_order_cancellations set checks=6, next_check_at=null where order_id=$1",
    [order],
  );
  await notify();
  expect(await status()).toMatchObject([{ scheduled: false, requested: null }]);
  expect(await reconcile(order, masterId, "canceled", "unverified", account)).toBe("unverified");
  expect(await reconcile(order, masterId, "canceled", "verified", account)).toBe("refund");
});

it.each([
  ["RX_WRITTEN", "pharmacy"],
  ["PHARMACY_ORDER_IN_FULFILLMENT", "pharmacy"],
  ["PACKAGE_DELIVERED", "pharmacy"],
  ["CONSULT_CONCLUDED", "conflict"],
])(
  "blocks automated refunds after %s even if cancellation arrives first",
  async (event, reason) => {
    const { order, masterId, notify, status } = await cancellationVisit(event!);
    await notify();
    await notify(event);
    expect(await reconcile(order, masterId)).toBe(reason);
    expect(await status()).toMatchObject([
      { scheduled: false, requested: null, review_reason: reason },
    ]);
    const { rows } = await db.query("select admin_refund_payment('test',$1,$2) details", [
      order,
      ACCOUNT,
    ]);
    expect(rows).toMatchObject([
      {
        details: {
          reviewReason: reason,
          availableCents: 19900,
          canResumeCancellationRefund: false,
        },
      },
    ]);
  },
);

it.each([
  ["pharmacy", "unverified", "pharmacy"],
  ["resolved", "unverified", "conflict"],
  ["canceled", "review", "payment"],
])("does not clear a %s / %s review on a later incomplete read", async (visit, payment, reason) => {
  const { order, masterId, notify, status } = await cancellationVisit("hold-" + visit);
  await notify();
  expect(await reconcile(order, masterId, visit, payment)).toBe(reason);
  expect(await reconcile(order, masterId)).toBe(reason);
  expect(await status()).toMatchObject([{ requested: null, scheduled: false }]);
});

it.each(["pending", "succeeded"])(
  "preserves a %s partial refund and requires a payment review",
  async (state) => {
    const { order, masterId, notify, status } = await cancellationVisit("partial-" + state);
    await db.query(
      "insert into stripe_order_refunds(stripe_refund_id,order_id,amount_cents,status) values ($1,$2,4900,$3)",
      ["re_" + order, order, state],
    );
    await notify();
    expect(await reconcile(order, masterId)).toBe("payment");
    expect(await status()).toMatchObject([{ requested: null }]);
    const { rows } = await db.query("select admin_refund_payment('test',$1,$2) details", [
      order,
      ACCOUNT,
    ]);
    expect(rows).toMatchObject([{ details: { reviewReason: "payment", availableCents: 15000 } }]);
  },
);

it("shows support review before staff can send a cancellation for a pharmacy order", async () => {
  const { order, notify, status } = await cancellationVisit("pharmacy-first");
  await notify("PHARMACY_ORDER_SHIPPED");
  const { rows } = await db.query("select admin_refund_payment('test',$1,$2) details", [
    order,
    ACCOUNT,
  ]);
  expect(rows).toMatchObject([
    { details: { cancellation: "unavailable", reviewReason: "pharmacy" } },
  ]);
  expect(await status()).toEqual([]);
});

it("never converts a resolved API response into a refund, even with a conflicting receipt", async () => {
  const { order, masterId, notify, status } = await cancellationVisit("resolved-first");
  await db.query(
    "insert into beluga_order_cancellations(order_id,master_id,outcome,api_outcome) values($1,$2,'resolved','resolved')",
    [order, masterId],
  );
  await notify();
  expect(await reconcile(order, masterId)).toBe("resolved");
  expect(await status()).toMatchObject([{ requested: null }]);
});

it("requires a completed payment receipt and a matching order status after alreadyProcessed", async () => {
  const { order, masterId, status } = await cancellationVisit("processed");
  await db.query(
    "insert into beluga_order_cancellations(order_id,master_id,api_outcome) values($1,$2,'already_canceled')",
    [order, masterId],
  );
  await db.query("update orders set status='abandoned' where id=$1", [order]);
  expect(await reconcile(order, masterId)).toBe("unavailable");
  await db.query("update orders set status='paid' where id=$1", [order]);
  await db.query(
    "update stripe_order_checkout_events set event_type='checkout.session.expired' where order_id=$1",
    [order],
  );
  expect(await reconcile(order, masterId)).toBe("unverified");
  expect(await status()).toMatchObject([{ requested: null }]);
  await db.query(
    "update stripe_order_checkout_events set event_type='checkout.session.completed' where order_id=$1",
    [order],
  );
  expect(await reconcile(order, masterId)).toBe("refund");
});

it("keeps the queue and refund decision private to the server", async () => {
  for (const signature of [
    "due_order_cancellations(text,text)",
    "due_checkout_refunds(text,text)",
    "claim_intake_expiry(text,uuid,text,text,text,integer,text,text)",
    "claim_referral_refund(text,uuid,text,text,text,integer,text,integer,text,text,jsonb)",
    "save_referral_refund(text,uuid,text,text,integer,text,text,text,uuid)",
    "admin_refund_payment(text,uuid,text)",
    "reconcile_order_cancellation(text,uuid,text,text,text,integer,text,text)",
  ]) {
    const { rows } = await db.query(
      "select has_function_privilege('anon',$1,'EXECUTE') guest,has_function_privilege('authenticated',$1,'EXECUTE') patient,has_function_privilege('service_role',$1,'EXECUTE') backend",
      [signature],
    );
    expect(rows).toEqual([{ guest: false, patient: false, backend: true }]);
  }
});

async function referralCase(
  key: string,
  { policy = true, version = "v1", fee = 4900, mode = "test", total = 19900 } = {},
) {
  const account = "acct_referral" + key.replace(/[^A-Za-z0-9]/g, "");
  const order = await reserve("referral-" + key, mode, account, total);
  if (policy)
    expect(await acceptPolicy(order, { account, mode, version, fee, amount: total })).toBe(true);
  await apply(order, { mode, account, amount: total });
  const masterId = "legacyrx_" + order,
    intent = "pi_" + order;
  await db.query(
    "insert into beluga_visits(master_id,environment,order_id,creation_status,beluga_created_at) values($1,$2,$3,'created',now())",
    [masterId, mode, order],
  );
  const notify = (event = "CONSULT_CONCLUDED", outcome = "referred") =>
    receiveBeluga(mode, {
      masterId,
      event,
      ...(event === "CONSULT_CONCLUDED" && { visitOutcome: outcome }),
      ...(event.startsWith("PHARMACY_") && { orderId: "order-1" }),
    });
  const claim = async (
    visit = "resolved",
    payment = "verified",
    id = masterId,
    pi = intent,
    acct = account,
    amount = total,
    previous: Record<string, number> = {},
  ) =>
    (
      await db.query<{
        details: { state: string; operationId: string; createdAt: string; amountCents: number };
      }>("select claim_referral_refund($1,$2,$3,$4,$5,$6,'v1',4900,$7,$8,$9) details", [
        mode,
        order,
        id,
        acct,
        pi,
        amount,
        visit,
        payment,
        previous,
      ])
    ).rows[0]!.details;
  const save = (operation: string, status: string, amount = 15000, refund = "re_" + order) =>
    db.query("select save_referral_refund($1,$2,$3,$4,$5,'usd',$6,$7,$8)", [
      mode,
      order,
      account,
      intent,
      amount,
      refund,
      status,
      operation,
    ]);
  const details = async () =>
    (
      await db.query<{ details: object }>("select admin_refund_payment($1,$2,$3) details", [
        mode,
        order,
        account,
      ])
    ).rows[0]!.details;
  const due = async () =>
    (await db.query("select * from due_checkout_refunds($1,$2)", [mode, account])).rows;
  const operator = async () => {
    const referralActor = crypto.randomUUID();
    await db.query(
      "insert into auth.users(id,email,email_confirmed_at) values($1,'operator@example.test',now())",
      [referralActor],
    );
    await db.query("insert into admin_roles(user_id,role) values($1,'owner')", [referralActor]);
    return referralActor;
  };
  const startCancellation = async () => {
    const actor = await operator();
    const result = await db.query("select claim_beluga_cancellation($1,$2,$3,$4,true) result", [
      mode,
      actor,
      order,
      account,
    ]);
    expect(result.rows).toEqual([{ result: { state: "claimed", masterId } }]);
    return (outcome: string) =>
      db.query("select save_beluga_cancellation($1,$2,$3,$4,$5,$6)", [
        mode,
        account,
        actor,
        order,
        masterId,
        outcome,
      ]);
  };
  const manual = async (amount = 4900, requestId = crypto.randomUUID(), available = total) => {
    return db.query("select claim_admin_refund($1,$2,$3,$4,$5,$6,$7)", [
      mode,
      await operator(),
      order,
      account,
      requestId,
      amount,
      available,
    ]);
  };
  return {
    order,
    masterId,
    intent,
    account,
    notify,
    claim,
    save,
    details,
    due,
    manual,
    startCancellation,
    claimBalance: (refunds: Record<string, number>) =>
      claim("resolved", "verified", masterId, intent, account, total, refunds),
  };
}

it("keeps a previously processed resolution queued until readback and never treats it as a cancellation", async () => {
  const c = await referralCase("already-resolved");
  await c.startCancellation();
  await db.query("select save_beluga_cancellation('test',$1,null,$2,$3,'resolved',true)", [
    c.account,
    c.order,
    c.masterId,
  ]);
  expect(
    (
      await db.query(
        "select api_outcome,api_already_processed,outcome,next_check_at is not null queued from beluga_order_cancellations where order_id=$1",
        [c.order],
      )
    ).rows,
  ).toEqual([
    { api_outcome: "resolved", api_already_processed: true, outcome: "uncertain", queued: true },
  ]);
  expect(await reconcile(c.order, c.masterId, "unverified", "unverified", c.account)).toBe(
    "unverified",
  );
  expect(await reconcile(c.order, c.masterId, "resolved", "verified", c.account)).toBe("resolved");
  expect(await reconcile(c.order, c.masterId, "canceled", "verified", c.account)).toBe("resolved");
});

it("waits for an in-flight cancellation and honors a referral if the visit was already resolved", async () => {
  const c = await referralCase("resolved-during-cancel");
  const finishCancellation = await c.startCancellation();
  await c.notify();
  expect(await c.claim()).toEqual({ state: "unverified" });
  await finishCancellation("resolved");
  expect(await c.claim()).toEqual({ state: "unverified" });
  expect(await reconcile(c.order, c.masterId, "resolved", "verified", c.account)).toBe("resolved");
  expect(await c.claim()).toMatchObject({ state: "refund", amountCents: 15000 });
  expect(await c.claim()).toEqual({ state: "processing" });
});

it.each(["canceled", "already_canceled", "uncertain"])(
  "does not issue a referral refund after a %s cancellation response",
  async (outcome) => {
    const c = await referralCase("cancel-" + outcome);
    const finishCancellation = await c.startCancellation();
    await finishCancellation(outcome);
    await c.notify();
    expect(await c.claim()).toEqual({ state: "conflict" });
  },
);

it("queues only matching new Sandbox referrals and reserves the disclosed fee exactly once", async () => {
  const live = await referralCase("live", { mode: "live" });
  await live.notify();
  expect(await live.due()).toEqual([]);
  expect(await live.claim()).toEqual({ state: "unavailable" });
  const c = await referralCase("standard");
  await c.notify("FORM_SUBMITTED");
  expect(await c.due()).toEqual([]);
  await c.notify();
  await c.notify();
  expect(await c.due()).toEqual([{ order_id: c.order, kind: "referral" }]);
  expect(await c.due()).toEqual([]);
  expect(await c.details()).toMatchObject({ referralStatus: "queued" });
  const claim = await c.claim();
  expect(claim).toMatchObject({
    state: "refund",
    amountCents: 15000,
    operationId: expect.any(String),
  });
  expect(await c.details()).toMatchObject({ referralStatus: "processing", availableCents: 0 });
  await expect(c.manual()).rejects.toThrow(/balance changed/i);
  await expect(
    db.query("select claim_stripe_order_refund($1,$2,'test')", [c.order, c.account]),
  ).rejects.toThrow(/automatic refund pending/i);
  await c.notify();
  expect(await c.claim()).toEqual({ state: "processing" });
  await db.query("update checkout_referral_refunds set lease_until=now() where order_id=$1", [
    c.order,
  ]);
  expect(await c.claim()).toEqual(claim);
  await expect(c.save(claim.operationId, "succeeded", 19900)).rejects.toThrow(/does not match/i);
  await expect(c.save(USER, "succeeded")).rejects.toThrow(/does not match/i);
  await c.save(claim.operationId, "pending");
  expect(await c.details()).toMatchObject({ referralStatus: "pending", availableCents: 4900 });
  await c.save(claim.operationId, "succeeded");
  await c.save(claim.operationId, "pending");
  await c.save(claim.operationId, "succeeded");
  await expect(c.save(claim.operationId, "succeeded", 15000, "re_wrong")).rejects.toThrow(
    /does not match/i,
  );
  expect(await c.claim()).toEqual({ state: "recorded" });
  expect(await c.due()).toEqual([]);
  expect(await c.details()).toMatchObject({ referralStatus: "succeeded", availableCents: 4900 });
  const { rows } = await db.query(
    "select payment_status,refunded_amount_cents from order_overviews where id=$1",
    [c.order],
  );
  expect(rows).toEqual([{ payment_status: "paid", refunded_amount_cents: 15000 }]);
  expect(
    (
      await db.query(
        "select kind from checkout_email_deliveries where order_id=$1 and kind='refund'",
        [c.order],
      )
    ).rows,
  ).toEqual([{ kind: "refund" }]);
});

it.each([{ policy: false }, { fee: 0 }, { fee: 4800 }, { version: "other" }, { fee: 19900 }])(
  "routes absent or inconsistent acknowledgement to review (%j)",
  async (options) => {
    const c = await referralCase("policy-" + (options.fee ?? options.version ?? "old"), options);
    await c.notify();
    expect(await c.claim()).toEqual({ state: "policy" });
    expect(await c.details()).toMatchObject({ referralStatus: "policy", availableCents: 19900 });
    expect(await c.due()).toEqual([]);
  },
);

it.each([
  ["CONSULT_CANCELED", "conflict"],
  ["CONSULT_CONCLUDED", "conflict"],
  ["RX_WRITTEN", "pharmacy"],
  ["PHARMACY_ORDER_SHIPPED", "pharmacy"],
] as const)(
  "never issues a referral refund with conflicting %s receipts in either order",
  async (event, state) => {
    for (const first of [false, true]) {
      const c = await referralCase(event + first);
      if (first) await c.notify();
      await c.notify(event, "prescribed");
      if (!first) await c.notify();
      expect(await c.claim()).toEqual({ state });
      expect(await c.claim()).toEqual({ state });
      expect(await c.details()).toMatchObject({ referralStatus: state });
      if (event === "CONSULT_CANCELED")
        expect(await reconcile(c.order, c.masterId, "canceled", "verified", c.account)).toBe(
          "conflict",
        );
    }
  },
);

it("reconciles the visit and payment, then stops if an admin has reserved the balance", async () => {
  const c = await referralCase("manual");
  await c.notify();
  expect(await c.claim("resolved", "verified", "other")).toEqual({ state: "unavailable" });
  expect(await c.claim("resolved", "verified", c.masterId, "pi_other")).toEqual({
    state: "unavailable",
  });
  expect(await c.claim("resolved", "verified", c.masterId, c.intent, "acct_other")).toEqual({
    state: "unavailable",
  });
  expect(await c.claim("resolved", "verified", c.masterId, c.intent, c.account, 40000)).toEqual({
    state: "unavailable",
  });
  expect(await c.claim("unverified")).toEqual({ state: "unverified" });
  expect(await c.claim("resolved", "unverified")).toEqual({ state: "unverified" });
  await c.manual();
  expect(await c.claim()).toEqual({ state: "payment" });
});

it("deducts the disclosed $49 and a verified $20 manual refund from $349 only once", async () => {
  const c = await referralCase("manual-refunded", { total: 34900 });
  const id = crypto.randomUUID();
  await c.manual(2000, id);
  await db.query(
    "select save_admin_refund('test',$1,$2,$3,$4,2000,'usd','re_manual20','succeeded')",
    [id, c.order, c.account, c.intent],
  );
  await c.notify();
  const balance = await c.claimBalance({ re_manual20: 2000 });
  expect(balance).toMatchObject({ state: "refund", amountCents: 28000 });
  expect(await c.claimBalance({ re_manual20: 2000 })).toEqual({ state: "processing" });
  await c.save(balance.operationId, "succeeded", 28000);
  expect(await c.claim()).toEqual({ state: "recorded" });
  expect(await c.details()).toMatchObject({ availableCents: 4900, referralStatus: "succeeded" });
});
it.each(["matched", "covered", "over", "wrong-id", "wrong-amount", "pending", "failed"])(
  "checks each earlier refund under the order lock (%s)",
  async (scenario) => {
    const c = await referralCase("multi-" + scenario);
    const first = "re_first_" + c.order,
      second = "re_second_" + c.order;
    const amount = scenario === "covered" ? 13000 : scenario === "over" ? 13001 : 2000;
    const status = ["pending", "failed"].includes(scenario) ? scenario : "succeeded";
    await db.query(
      "insert into stripe_order_refunds(stripe_refund_id,order_id,amount_cents,status) values($1,$2,2000,'succeeded'),($3,$2,$4,$5)",
      [first, c.order, second, amount, status],
    );
    await c.notify();
    const result = await c.claimBalance({
      [first]: 2000,
      [scenario === "wrong-id" ? "re_foreign" : second]:
        scenario === "wrong-amount" ? 2001 : amount,
    });
    if (scenario === "matched")
      expect(result).toMatchObject({ state: "refund", amountCents: 11000 });
    else if (scenario === "covered") {
      expect(result).toEqual({ state: "recorded" });
      expect(await c.details()).toMatchObject({ referralStatus: "succeeded" });
    } else expect(result).toEqual({ state: "payment" });
  },
);

it.each(["succeeded", "pending", "failed"])(
  "does not double-refund a prior %s operation",
  async (status) => {
    const c = await referralCase("prior-" + status);
    await db.query(
      "insert into stripe_order_refunds(stripe_refund_id,order_id,amount_cents,status) values($1,$2,5000,$3)",
      ["re_prior" + status, c.order, status],
    );
    await c.notify();
    expect(await c.claim()).toEqual({ state: "payment" });
    expect(await c.details()).toMatchObject({ referralStatus: "payment" });
  },
);

it("retains an expired claim for review without retrying the write, but accepts a late Stripe result", async () => {
  const c = await referralCase("late");
  await c.notify();
  const claim = await c.claim();
  await db.query(
    "update checkout_referral_refunds set claimed_at=now()-interval '24 hours', lease_until=now() where order_id=$1",
    [c.order],
  );
  expect(await c.claim()).toEqual({ state: "payment" });
  expect(await c.details()).toMatchObject({ availableCents: 0 });
  await c.save(claim.operationId, "failed");
  expect(await c.details()).toMatchObject({ referralStatus: "failed", availableCents: 19900 });
  expect(await c.claim()).toEqual({ state: "recorded" });
});

it("does not queue a referral for an unlinked test visit or one with no referral receipt", async () => {
  const masterId = "synthetic_unlinked_referral";
  await db.query(
    "insert into beluga_visits(master_id,environment,test_reference) values ($1,'test','synthetic_unlinked')",
    [masterId],
  );
  await receiveBeluga("test", { masterId, event: "CONSULT_CONCLUDED", visitOutcome: "referred" });
  expect(
    (
      await db.query("select order_id from checkout_referral_refunds where master_id=$1", [
        masterId,
      ])
    ).rows,
  ).toEqual([]);
  const prescribed = await referralCase("prescribed-only");
  await prescribed.notify("CONSULT_CONCLUDED", "prescribed");
  expect(await prescribed.due()).toEqual([]);
  expect(await prescribed.claim()).toEqual({ state: "unavailable" });
});

async function expiryCase(key: string, creation = "created", mode = "test") {
  const account = "acct_expiry" + key.replace(/[^A-Za-z0-9]/g, "");
  const order = await reserve("expiry-" + key, mode, account);
  await apply(order, { mode, account });
  const masterId = "legacyrx_" + order;
  const attach = () =>
    db.query(
      "insert into beluga_visits(master_id,environment,order_id,creation_status,beluga_created_at) values($1,$2,$3,$4,case when $4='created' then now() end)",
      [masterId, mode, order, creation],
    );
  if (creation !== "none") await attach();
  const age = async (hours = 336) => {
    await db.query(
      "update stripe_order_checkout_events set received_at=now()-make_interval(hours=>$2) where order_id=$1",
      [order, hours],
    );
    await db.query("update checkout_intake_expiries set next_check_at=now() where order_id=$1", [
      order,
    ]);
  };
  const due = async () =>
    (await db.query("select * from due_checkout_refunds($1,$2)", [mode, account])).rows;
  const claim = async (
    visit = "incomplete",
    payment = "verified",
    id = masterId,
    pi = "pi_" + order,
    amount = 19900,
    acct = account,
  ) =>
    (
      await db.query<{ state: string }>(
        "select claim_intake_expiry($1,$2,$3,$4,$5,$6,$7,$8) state",
        [mode, order, id, acct, pi, amount, visit, payment],
      )
    ).rows[0]!.state;
  const cancellation = async () =>
    (
      await db.query(
        "select master_id, intake_expired, outcome from beluga_order_cancellations where order_id=$1",
        [order],
      )
    ).rows;
  const notify = (event: string) =>
    receiveBeluga(mode, {
      masterId,
      event,
      ...(event === "CONSULT_CONCLUDED" && { visitOutcome: "prescribed" }),
      ...(event.startsWith("PHARMACY_") && { orderId: "pharm" }),
    });
  const details = async () =>
    (
      await db.query<{ details: object }>("select admin_refund_payment($1,$2,$3) details", [
        mode,
        order,
        account,
      ])
    ).rows[0]!.details;
  return { order, masterId, account, age, due, claim, cancellation, notify, details };
}

it("anchors expiry to the first verified payment and the last reminder window, never to an order or repeated webhook", async () => {
  const c = await expiryCase("time");
  await apply(c.order, { account: c.account, event: "later-paid-receipt" });
  const { rows } = await db.query(
    `select x.next_check_at=min(e.received_at)+interval '336 hours' exact, x.checks
    from checkout_intake_expiries x join stripe_order_checkout_events e using(order_id)
    where order_id=$1 group by x.order_id`,
    [c.order],
  );
  expect(rows).toEqual([{ exact: true, checks: 0 }]);
  expect(await c.due()).toEqual([]);
  expect(await c.claim()).toBe("unavailable");
  // Even an early lease cannot authorize cancellation.
  await c.age(335);
  await c.due();
  expect(await c.claim()).toBe("unavailable");
  expect(await c.cancellation()).toEqual([]);
  await c.age();
  expect(await c.due()).toEqual([{ order_id: c.order, kind: "expiry" }]);
  expect(await c.due()).toEqual([]);
  expect(await c.claim("incomplete", "verified", "wrong")).toBe("unavailable");
  expect(await c.claim("incomplete", "verified", c.masterId, "pi_wrong")).toBe("unavailable");
  expect(await c.claim("incomplete", "verified", c.masterId, undefined, 30000)).toBe("unavailable");
  expect(await c.claim("incomplete", "verified", c.masterId, undefined, 19900, "acct_other")).toBe(
    "unavailable",
  );
  expect(await c.claim()).toBe("cancel");
  expect(await c.claim()).toBe("unavailable");
  expect(await c.details()).toMatchObject({ intakeExpiry: true, availableCents: 0 });
  expect(await c.cancellation()).toEqual([
    { master_id: c.masterId, intake_expired: true, outcome: "uncertain" },
  ]);
  expect(await reconcile(c.order, c.masterId, "canceled", "verified", c.account)).toBe(
    "unverified",
  );
  await db.query("select save_sandbox_beluga_cancellation(null,$1,$2,'canceled')", [
    c.order,
    c.masterId,
  ]);
  expect(await reconcile(c.order, c.masterId, "canceled", "verified", c.account)).toBe("refund");
  await c.notify("CONSULT_CANCELED");
  expect(await reconcile(c.order, c.masterId, "canceled", "verified", c.account)).toBe(
    "processing",
  );
  for (let i = 0; i < 2; i++)
    await db.query(
      "select save_stripe_order_refund($1,$2,'test',$3,19900,'usd','re_expiry','succeeded')",
      [c.order, c.account, "pi_" + c.order],
    );
  expect(await c.due()).toEqual([]);
  expect(
    (
      await db.query("select kind from checkout_email_deliveries where order_id=$1 order by kind", [
        c.order,
      ])
    ).rows,
  ).toEqual([{ kind: "cancellation" }, { kind: "payment" }, { kind: "refund" }]);
});

it("requires explicit not-found and no local reservation to expire unopened orders, and blocks a late first click", async () => {
  const c = await expiryCase("unopened", "none");
  await c.age();
  await c.due();
  expect(await c.claim("incomplete")).toBe("unverified");
  expect(await c.claim("unverified")).toBe("unverified");
  expect(await c.cancellation()).toEqual([]);
  expect(await c.claim("missing")).toBe("unopened");
  await expect(
    db.query("insert into beluga_visits(master_id,environment,order_id) values($1,'test',$2)", [
      c.masterId,
      c.order,
    ]),
  ).rejects.toThrow(/expired/);
  expect(await c.cancellation()).toEqual([
    { master_id: null, intake_expired: true, outcome: "uncertain" },
  ]);
  expect(await reconcile(c.order, c.masterId, "canceled", "verified", c.account)).toBe(
    "unverified",
  );
  expect(await reconcile(c.order, c.masterId, "missing", "verified", c.account)).toBe("refund");
  expect(await reconcile(c.order, c.masterId, "missing", "verified", c.account)).toBe("processing");
});

it.each(["pending", "uncertain", "created"])(
  "does not treat a %s reservation without settled failure evidence as an unopened order",
  async (status) => {
    const c = await expiryCase("missing-" + status, status);
    await c.age();
    await c.due();
    expect(await c.claim("missing")).toBe(status === "created" ? "conflict" : "unverified");
    expect(await c.cancellation()).toEqual([]);
  },
);

it.each(["failed", "uncertain"])(
  "expires a settled %s creation after two explicit missing reads and blocks a late retry",
  async (status) => {
    const c = await expiryCase("settled-" + status, status);
    await db.query(
      "update beluga_visits set creation_attempted_at=now()-interval '1 day',creation_error_code=$2 where order_id=$1",
      [c.order, status === "failed" ? "request_rejected" : "timeout"],
    );
    await c.age();
    await c.due();
    expect(await c.claim("unverified")).toBe("unverified");
    expect(await c.claim("missing")).toBe("unopened");
    expect(await c.cancellation()).toEqual([
      { master_id: null, intake_expired: true, outcome: "uncertain" },
    ]);
    await expect(
      db.query(
        "update beluga_visits set creation_status='uncertain',creation_retry_attempted=true,creation_attempted_at=now(),creation_error_code=null where order_id=$1",
        [c.order],
      ),
    ).rejects.toThrow(/expired/);
    expect(await reconcile(c.order, c.masterId, "unverified", "verified", c.account)).toBe(
      "unverified",
    );
    expect(await reconcile(c.order, c.masterId, "missing", "verified", c.account)).toBe("refund");
    expect(await reconcile(c.order, c.masterId, "missing", "verified", c.account)).toBe(
      "processing",
    );
  },
);
it("does not use a stale not-found when a retry started during verification", async () => {
  const c = await expiryCase("retry-in-flight", "uncertain");
  await db.query(
    "update beluga_visits set creation_attempted_at=now()-interval '1 day',creation_error_code='timeout' where order_id=$1",
    [c.order],
  );
  await c.age();
  await c.due();
  await db.query(
    "update beluga_visits set creation_attempted_at=now(),creation_retry_attempted=true,creation_error_code=null where order_id=$1",
    [c.order],
  );
  expect(await c.claim("missing")).toBe("unverified");
  expect(await c.cancellation()).toEqual([]);
});
it("routes a duplicate master ID followed by a missing read to review", async () => {
  const c = await expiryCase("duplicate-not-found", "uncertain");
  await db.query(
    "update beluga_visits set creation_attempted_at=now()-interval '1 day',creation_error_code='duplicate_master_id' where order_id=$1",
    [c.order],
  );
  await c.age();
  await c.due();
  expect(await c.claim("missing")).toBe("conflict");
  expect(await c.cancellation()).toEqual([]);
});

it("recovers submitted intake from Visit data without saving any answers", async () => {
  const c = await expiryCase("submitted");
  await c.age();
  await c.due();
  expect(await c.claim("submitted")).toBe("submitted");
  expect(await c.claim("incomplete")).toBe("unavailable");
  expect(
    (
      await db.query(
        "select intake_confirmed_at is not null confirmed,form_link from beluga_visits where master_id=$1",
        [c.masterId],
      )
    ).rows,
  ).toEqual([{ confirmed: true, form_link: null }]);
  expect(await c.cancellation()).toEqual([]);
});

it.each(["FORM_SUBMITTED", "CONSULT_CONCLUDED", "RX_WRITTEN", "PHARMACY_ORDER_SHIPPED"])(
  "honors %s received while checking the intake",
  async (event) => {
    const c = await expiryCase("late" + event);
    await c.age();
    await c.due();
    await c.notify(event);
    expect(await c.claim()).toBe(
      event === "FORM_SUBMITTED"
        ? "submitted"
        : event === "CONSULT_CONCLUDED"
          ? "conflict"
          : "pharmacy",
    );
    expect(await c.cancellation()).toEqual([]);
  },
);

it("blocks a refund and sends a submission racing the cancellation POST to review", async () => {
  const c = await expiryCase("race");
  await c.age();
  await c.due();
  expect(await c.claim()).toBe("cancel");
  await c.notify("FORM_SUBMITTED");
  await c.notify("CONSULT_CANCELED");
  expect(await reconcile(c.order, c.masterId, "canceled", "verified", c.account)).toBe("conflict");
  expect(await c.details()).toMatchObject({ reviewReason: "conflict", intakeExpiry: true });
  expect(
    (await db.query("select kind from checkout_email_deliveries where order_id=$1", [c.order]))
      .rows,
  ).toEqual([{ kind: "payment" }]);
});

it.each(["submitted", "live", "confirmed"])("excludes %s from the expiry worker", async (kind) => {
  const c = await expiryCase("skipped" + kind, "created", kind === "live" ? "live" : "test");
  await c.age();
  if (kind === "submitted") await c.notify("FORM_SUBMITTED");
  if (kind === "confirmed")
    await db.query("update beluga_visits set intake_confirmed_at=now() where master_id=$1", [
      c.masterId,
    ]);
  expect(await c.due()).toEqual([]);
  expect(await c.claim()).toBe("unavailable");
  expect(await c.cancellation()).toEqual([]);
});

it("stops a prior partial refund, flags it for review and never cancels the visit", async () => {
  const c = await expiryCase("partial");
  await c.age();
  await c.due();
  await db.query(
    "insert into stripe_order_refunds(stripe_refund_id,order_id,amount_cents,status) values('re_day14',$1,1000,'succeeded')",
    [c.order],
  );
  expect(await c.claim()).toBe("payment");
  expect(await c.cancellation()).toEqual([]);
  expect(await c.details()).toMatchObject({ expiryReview: "payment", availableCents: 18900 });
});

it("bounds failed eligibility checks and shows an unresolved expiry for staff", async () => {
  const c = await expiryCase("timeout");
  await c.age();
  for (let i = 0; i < 6; i++) {
    if (i)
      await db.query("update checkout_intake_expiries set next_check_at=now() where order_id=$1", [
        c.order,
      ]);
    expect(await c.due()).toEqual([{ order_id: c.order, kind: "expiry" }]);
    expect(await c.claim("unverified")).toBe("unverified");
  }
  expect(await c.due()).toEqual([]);
  expect(await c.cancellation()).toEqual([]);
  expect(await c.details()).toMatchObject({ expiryReview: "unverified" });
});

async function activateForTest(account: string, run: () => Promise<void>) {
  // The test database starts with an empty release switch.
  await db.query("insert into live_refund_activation(stripe_account_id,enabled) values ($1,true)", [
    account,
  ]);
  try {
    await run();
  } finally {
    await db.query("delete from live_refund_activation where stripe_account_id=$1", [account]);
  }
}

it("denies production execution by default, even to the API service role", async () => {
  const { rows } = await db.query(`select refund_actions_enabled('live','acct_real') enabled,
    refund_actions_enabled('test','acct_test') sandbox,
    has_table_privilege('service_role','live_refund_activation','INSERT,UPDATE,DELETE') writable`);
  expect(rows).toEqual([{ enabled: false, sandbox: true, writable: false }]);
  for (const fn of [
    "apply_stripe_order_checkout_event(text,text,text,text,uuid,text,text,integer,text)",
    "record_checkout_authorization(text,text,uuid,text,text,integer,text)",
    "reconcile_checkout_authorization(text,text,uuid,text,text,integer,text,uuid,boolean)",
    "claim_beluga_cancellation(text,uuid,uuid,text,boolean)",
    "claim_admin_refund(text,uuid,uuid,text,uuid,integer,integer)",
    "save_beluga_cancellation(text,text,uuid,uuid,text,text,boolean)",
    "refund_actions_enabled(text,text)",
  ]) {
    expect(
      (
        await db.query(
          "select has_function_privilege('anon',$1,'execute') a, has_function_privilege('authenticated',$1,'execute') b",
          [fn],
        )
      ).rows,
    ).toEqual([{ a: false, b: false }]);
  }
});

it("processes only the activated account and keeps live cancellation and payment receipts isolated", async () => {
  const account = "acct_cancelLive";
  const disabled = await cancellationVisit("before-activation", "live", account);
  await disabled.notify();
  expect(await disabled.status()).toEqual([]);
  await activateForTest(account, async () => {
    const c = await cancellationVisit("after-activation", "live", account);
    await c.notify();
    await c.notify();
    const due = async (mode: string, acct = account) =>
      (await db.query("select * from due_checkout_refunds($1,$2)", [mode, acct])).rows;
    expect(await due("test")).toEqual([]);
    expect(await due("live", "acct_other")).toEqual([]);
    expect(await due("live")).toEqual([{ kind: "cancellation", order_id: c.order }]);
    expect(
      (await db.query("select * from sandbox_beluga_cancellations where order_id=$1", [c.order]))
        .rows,
    ).toEqual([]);
    const claim = async (mode: string) =>
      (
        await db.query(
          "select reconcile_order_cancellation($1,$2,$3,$4,$5,19900,'canceled','verified') result",
          [mode, c.order, c.masterId, account, "pi_" + c.order],
        )
      ).rows;
    expect(await claim("test")).toEqual([{ result: "unavailable" }]);
    expect(await claim("live")).toEqual([{ result: "refund" }]);
    expect(await claim("live")).toEqual([{ result: "processing" }]);
    await db.query(
      "select save_stripe_order_refund($1,$2,'live',$3,19900,'usd','re_live_auto','succeeded')",
      [c.order, account, "pi_" + c.order],
    );
    expect(await claim("live")).toEqual([{ result: "refunded" }]);
    expect(await claimEmail(c.order, "test")).toBeUndefined();
    expect(
      (
        await db.query(
          "select kind from checkout_email_deliveries where order_id=$1 order by kind",
          [c.order],
        )
      ).rows,
    ).toEqual([{ kind: "cancellation" }, { kind: "payment" }, { kind: "refund" }]);
  });
});

it("keeps real manual partial and full refunds with owners, never existing Sandbox grants", async () => {
  const account = "acct_ownerLive";
  const actor = crypto.randomUUID();
  const id = await reserve("live-owner", "live", account);
  await apply(id, { mode: "live", account });
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at) values($1,'owner@example.test',now())",
    [actor],
  );
  await db.query(
    "insert into admin_roles(user_id,role,view_orders,manage_order_refunds) values ($1,'staff',true,true)",
    [actor],
  );
  const request = crypto.randomUUID();
  const claim = (key = request, amount = 5000, balance = 19900) =>
    db.query("select claim_admin_refund('live',$1,$2,$3,$4,$5,$6)", [
      actor,
      id,
      account,
      key,
      amount,
      balance,
    ]);
  const save = (key: string, amount: number, mode = "live") =>
    db.query("select save_admin_refund($1,$2,$3,$4,$5,$6,'usd',$7,'succeeded')", [
      mode,
      key,
      id,
      account,
      "pi_" + id,
      amount,
      "re_" + key,
    ]);
  await activateForTest(account, async () => {
    await expect(claim()).rejects.toThrow(/permission/);
    await db.query("update admin_roles set role='owner' where user_id=$1", [actor]);
    await expect(
      db.query("select claim_admin_sandbox_refund($1,$2,$3,$4,5000,19900)", [
        actor,
        id,
        account,
        request,
      ]),
    ).rejects.toThrow();
    await claim();
    await expect(save(request, 5000, "test")).rejects.toThrow();
    await save(request, 5000);
    await expect(claim(crypto.randomUUID())).rejects.toThrow(/balance/);
    const rest = crypto.randomUUID();
    await claim(rest, 14900, 14900);
    await db.exec("update live_refund_activation set enabled=false");
    await expect(claim(rest, 14900, 14900)).rejects.toThrow(/permission/);
    // Already-issued Stripe receipts are still recorded when operations are paused.
    await save(rest, 14900);
    expect(
      (
        await db.query(
          "select payment_status,refunded_amount_cents from order_overviews where id=$1",
          [id],
        )
      ).rows,
    ).toEqual([{ payment_status: "refunded", refunded_amount_cents: 19900 }]);
  });
});

it("calculates the disclosed partial amount for a live referral only after activation", async () => {
  await activateForTest("acct_referralLivePartial", async () => {
    const c = await referralCase("LivePartial", { mode: "live" });
    await c.notify();
    expect(await c.due()).toEqual([{ order_id: c.order, kind: "referral" }]);
    const job = await c.claim();
    expect(job).toMatchObject({ state: "refund", amountCents: 15000 });
    await c.save(job.operationId, "succeeded");
    expect(await c.details()).toMatchObject({ availableCents: 4900, referralStatus: "succeeded" });
    expect(await c.claim()).toEqual({ state: "recorded" });
  });
});

it("leases a live day-14 intake only for the correct account and respects a pause", async () => {
  await activateForTest("acct_expiryLiveDeadline", async () => {
    const c = await expiryCase("LiveDeadline", "created", "live");
    await c.age();
    expect(await c.due()).toEqual([{ order_id: c.order, kind: "expiry" }]);
    await db.exec("update live_refund_activation set enabled=false");
    expect(await c.claim()).toBe("unavailable");
    await db.exec("update live_refund_activation set enabled=true");
    expect(await c.claim()).toBe("cancel");
    await expect(
      db.query("select save_sandbox_beluga_cancellation(null,$1,$2,'canceled')", [
        c.order,
        c.masterId,
      ]),
    ).rejects.toThrow();
    await db.query("select save_beluga_cancellation('live',$1,null,$2,$3,'canceled')", [
      c.account,
      c.order,
      c.masterId,
    ]);
    expect(await c.claim()).toBe("unavailable");
  });
});

it.each(["live", "test"])(
  "holds never count as a payment or a refund and release only once in %s",
  async (mode) => {
    const account = "acct_hold" + mode;
    const order = await reserve("hold-" + mode, mode, account);
    const session = "cs_" + mode + "_" + order;
    const id = "pi_" + order;
    const register = () =>
      db.query("select record_checkout_authorization($1,$2,$3,$4,$5,19900,$6) result", [
        mode,
        account,
        order,
        session,
        id,
        "evt_" + order,
      ]);
    const check = async (result: string, unopened = false, actor: string | null = null) =>
      (
        await db.query(
          "select reconcile_checkout_authorization($1,$2,$3,$4,$5,19900,$6,$7,$8) state",
          [mode, account, order, session, id, result, actor, unopened],
        )
      ).rows;
    const due = async () =>
      (await db.query("select * from due_checkout_refunds($1,$2)", [mode, account])).rows;
    expect((await register()).rows).toEqual([{ result: "authorized" }]);
    expect((await register()).rows).toEqual([{ result: "ignored" }]);
    // A different event ID must not promote an existing hold.
    expect(await apply(order, { mode, account, session })).toBe("ignored");
    expect(
      (await db.query("select checkout_intake_deadline($1,$2) deadline", [order, account])).rows,
    ).toEqual([{ deadline: null }]);
    await expect(
      db.query("select claim_stripe_order_refund($1,$2,$3)", [order, account, mode]),
    ).rejects.toThrow();
    expect(await due()).toEqual([]);
    if (mode === "live")
      expect(await check("authorized", true)).toEqual([{ state: "unavailable" }]);
    await activateForTest(account, async () => {
      expect(await check("authorized", true)).toEqual([{ state: "authorized" }]);
      await db.query(
        "update stripe_order_checkout set authorized_at=now()-interval '336 hours' where order_id=$1",
        [order],
      );
      await db.query(
        "update stripe_order_checkout set authorization_check_at=now() where order_id=$1",
        [order],
      );
      expect(await due()).toEqual([{ order_id: order, kind: "authorization" }]);
      expect(await due()).toEqual([]);
      expect(await check("authorized")).toEqual([{ state: "verify_intake" }]);
      await expect(check("authorized", true, crypto.randomUUID())).rejects.toThrow(/permission/);
      expect(await check("authorized", true)).toEqual([{ state: "release" }]);
      expect(await check("authorized", true)).toEqual([{ state: "processing" }]);
      expect(await check("released")).toEqual([{ state: "released" }]);
      expect(await check("released")).toEqual([{ state: "released" }]);
      expect((await register()).rows).toEqual([{ result: "ignored" }]);
      expect(await apply(order, { mode, account, session, event: "evt_" + order })).toBe("ignored");
      expect(
        (
          await db.query(
            "select status,payment_status,refunded_amount_cents from order_overviews where id=$1",
            [order],
          )
        ).rows,
      ).toEqual([{ status: "cancelled", payment_status: "released", refunded_amount_cents: 0 }]);
      expect(await claimEmail(order, mode)).toMatchObject({ kind: "cancellation" });
      expect(await claimEmail(order, mode)).toBeUndefined();
    });
  },
);

it.each([false, true])(
  "records a delayed capture once with a previously registered hold = %s",
  async (registered) => {
    const order = await reserve("delayed-capture-" + registered);
    const session = "cs_test_" + order;
    const intent = "pi_" + order;
    const event = "evt_" + order;
    const binding = [ACCOUNT, order, session, intent];
    await db.query("select bind_stripe_order_session($1,$2,$3)", [order, ACCOUNT, session]);
    if (registered) {
      await db.query("select record_checkout_authorization('test',$1,$2,$3,$4,19900,$5)", [
        ...binding,
        event,
      ]);
    }
    await expect(apply(order, { event, session: "cs_test_other" })).rejects.toThrow();
    await expect(apply(order, { event, account: "acct_other" })).rejects.toThrow();
    await expect(apply(order, { event, amount: 19899 })).rejects.toThrow();
    expect(await apply(order, { event })).toBe("applied");
    const state = async () =>
      (
        await db.query(
          `select o.status, q.payment_status, q.authorization_check_at,
                e.event_id, e.received_at, x.next_check_at,
                x.next_check_at = e.received_at + interval '336 hours' as full_window
           from stripe_order_checkout q join orders o on o.id = q.order_id
           join stripe_order_checkout_events e using (order_id)
           join checkout_intake_expiries x using (order_id)
          where q.order_id = $1`,
          [order],
        )
      ).rows;
    const first = await state();
    expect(first).toEqual([
      expect.objectContaining({
        status: "paid",
        payment_status: "paid",
        authorization_check_at: null,
        event_id: event,
        full_window: true,
      }),
    ]);
    expect(await apply(order, { event })).toBe("duplicate");
    await db.query(
      "select reconcile_checkout_authorization('test',$1,$2,$3,$4,19900,'paid',null,false)",
      binding,
    );
    expect(await state()).toEqual(first);
    expect(await claimEmail(order)).toMatchObject({ kind: "payment" });
    expect(await claimEmail(order)).toBeUndefined();
  },
);

it("reconciles a capture that wins the race with release without canceling the paid order", async () => {
  const account = "acct_capture";
  const order = await reserve("capture-race", "test", account);
  const binding = [account, order, "cs_test_" + order, "pi_" + order];
  await db.query("select record_checkout_authorization('test',$1,$2,$3,$4,19900,$5)", [
    ...binding,
    "evt_" + order,
  ]);
  expect(await claimEmail(order)).toBeUndefined();
  const reconcile = async (state: string) =>
    (
      await db.query<{ state: string }>(
        "select reconcile_checkout_authorization('test',$1,$2,$3,$4,19900,$5,null,false) state",
        [...binding, state],
      )
    ).rows[0].state;
  await db.query(
    "update stripe_order_checkout set authorized_at=now()-interval '5 days' where order_id=$1",
    [order],
  );
  expect(
    (await db.query("select checkout_intake_deadline($1,$2) deadline", [order, account])).rows,
  ).toEqual([{ deadline: null }]);
  expect(await reconcile("paid")).toBe("paid");
  const { rows } = await db.query(
    "select next_check_at between now()+interval '336 hours'-interval '10 seconds' and now()+interval '336 hours' as full_window from checkout_intake_expiries where order_id=$1",
    [order],
  );
  expect(rows).toEqual([{ full_window: true }]);
  expect(await reconcile("released")).toBe("unavailable");
  expect(
    (await db.query("select status,payment_status from order_overviews where id=$1", [order])).rows,
  ).toEqual([{ status: "paid", payment_status: "paid" }]);
  expect(await claimEmail(order)).toMatchObject({ kind: "payment" });
  expect(await claimEmail(order)).toBeUndefined();
});
