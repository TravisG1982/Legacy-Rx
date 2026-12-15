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

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create function public.set_updated_at() returns trigger language plpgsql as $$
    begin new.updated_at = now(); return new; end $$;
  `);
  for (const file of [
    "20261016091748_create_orders.sql",
    "20261016091800_add_order_fulfillment_fields.sql",
    "20261016091809_add_subscriptions_coupons_accounts.sql",
    "20261117120000_beluga_webhook_receiver.sql",
    "20261215120000_create_stripe_order_checkout.sql",
  ]) {
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  }
});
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
