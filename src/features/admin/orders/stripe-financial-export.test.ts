import type Stripe from "stripe";
import { expect, it, vi } from "vitest";
import {
  readStripeTransactionCsv,
  StripePayoutReconciliationUnavailable,
} from "./stripe-financial-export.server";
import { stripeFinancialFilter, type StripeFinancialFilter } from "./stripe-financial-export";

const period: StripeFinancialFilter = {
  from: "2026-12-01",
  through: "2026-12-16",
  kind: "all",
  status: "all",
  sandbox: true,
};

const charge = {
  id: "ch_paid",
  object: "charge",
  payment_intent: "pi_original",
  status: "succeeded",
};
const refund = (id: string, amount: number) => ({
  id,
  amount,
  currency: "usd",
  object: "refund",
  status: "succeeded",
  charge: "ch_paid",
  payment_intent: "pi_original",
});

function balance(id: string, amount: number, category: string, source: object) {
  return {
    id,
    amount,
    source,
    currency: "usd",
    reporting_category: category,
    status: "available",
    created: 1796601600,
    fee: 0,
    net: amount,
  };
}

function stripeFor(entries: object[], payout?: object) {
  const list = vi.fn((_params: Stripe.BalanceTransactionListParams) => ({
    autoPagingToArray: async () => entries,
  }));
  const retrieve = vi.fn(async () => payout);
  const listPayouts = vi.fn();
  return {
    list,
    retrieve,
    listPayouts,
    stripe: {
      balanceTransactions: { list },
      payouts: { list: listPayouts, retrieve },
    } as unknown as Stripe,
  };
}

const automaticPayout = {
  id: "po_auto",
  automatic: true,
  reconciliation_status: "completed",
  status: "paid",
  arrival_date: 1796860800,
  livemode: false,
};

it("exports separate partial refunds with their original charge, order and Stripe-confirmed automatic payout", async () => {
  const payment = balance("txn_payment", 34900, "charge", {
    ...charge,
    billing_details: { email: "private@example.test" },
  });
  const first = balance("txn_first", -5000, "refund", refund("re_first", 5000));
  const second = balance("txn_second", -8000, "refund", refund("re_second", 8000));
  const { stripe, list, retrieve, listPayouts } = stripeFor(
    [payment, first, second],
    automaticPayout,
  );
  const findOrders = vi.fn(async () => new Map([["pi_original", "LRX-123"]]));
  const filter = stripeFinancialFilter.parse({
    ...period,
    from: "",
    through: "",
    payoutId: "po_auto",
  });
  const csv = await readStripeTransactionCsv(stripe, filter, findOrders);
  const rows = csv.split("\r\n").slice(1);
  expect(rows).toHaveLength(3);
  expect(rows[1]).toContain('"re_first","txn_first","pi_original","ch_paid","refund"');
  expect(rows[1]).toContain('"-5000","0","-5000","usd","5000"');
  expect(rows[2]).toContain('"re_second","txn_second","pi_original","ch_paid","refund"');
  expect(rows.every((row) => row.startsWith('"LRX-123"') && row.includes('"po_auto"'))).toBe(true);
  expect(findOrders).toHaveBeenCalledWith(["pi_original"]);
  expect(retrieve).toHaveBeenCalledExactlyOnceWith("po_auto");
  expect(list).toHaveBeenCalledExactlyOnceWith({
    payout: "po_auto",
    limit: 100,
    expand: ["data.source"],
  });
  expect(listPayouts).not.toHaveBeenCalled();
  expect(csv).not.toContain("private@example.test");
});

it("filters by UTC range, transaction type and status, and keeps unsettled payouts blank", async () => {
  const first = balance("txn_first", -5000, "refund", refund("re_first", 5000));
  const second = balance("txn_second", -8000, "refund", {
    ...refund("re_second", 8000),
    status: "failed",
  });
  const dispute = balance("txn_dispute", -34900, "dispute", {
    id: "dp_review",
    object: "dispute",
    charge: "ch_paid",
    payment_intent: "pi_original",
    status: "under_review",
  });
  const { stripe, list, retrieve, listPayouts } = stripeFor([first, second, dispute]);
  const csv = await readStripeTransactionCsv(
    stripe,
    { ...period, kind: "refund", status: "failed" },
    async () => new Map(),
  );
  const [header, row] = csv.split("\r\n");
  expect(header).toContain("Payout status");
  expect(row).toContain('"re_second","txn_second"');
  expect(row).toMatch(/,"","","",""$/);
  expect(csv).not.toMatch(/re_first|dp_review/);
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({
      created: {
        gte: Date.parse("2026-12-01T00:00:00Z") / 1000,
        lt: Date.parse("2026-12-17T00:00:00Z") / 1000,
      },
    }),
  );
  expect(list).toHaveBeenCalledTimes(1);
  expect(retrieve).not.toHaveBeenCalled();
  expect(listPayouts).not.toHaveBeenCalled();
});

it("offsets an unsuccessful refund with its separate Stripe reversal movement", async () => {
  const failed = {
    ...refund("re_failed", 5000),
    status: "failed",
    balance_transaction: "txn_refund",
    failure_balance_transaction: { id: "txn_reversal" },
  };
  const debit = balance("txn_refund", -5000, "refund", failed);
  const credit = balance("txn_reversal", 5000, "adjustment", failed);
  const { stripe } = stripeFor([debit, credit]);
  const csv = await readStripeTransactionCsv(
    stripe,
    { ...period, kind: "refund", status: "failed" },
    async () => new Map(),
  );
  const [, original, reversal] = csv.split("\r\n");
  expect(original).toContain('"re_failed","txn_refund"');
  expect(original).toContain('"-5000","0","-5000","usd","5000","usd","refund"');
  expect(reversal).toContain('"re_failed","txn_reversal"');
  expect(reversal).toContain('"5000","0","5000","usd","-5000","usd","reversal"');
});

it.each([{ automatic: false }, { reconciliation_status: "in_progress" }, { livemode: true }])(
  "denies payout reconciliation without eligible same-mode Stripe evidence (%o)",
  async (fields) => {
    const { stripe, list } = stripeFor([], { ...automaticPayout, ...fields });
    await expect(
      readStripeTransactionCsv(stripe, { ...period, payoutId: "po_auto" }, async () => new Map()),
    ).rejects.toThrow(StripePayoutReconciliationUnavailable);
    expect(list).not.toHaveBeenCalled();
  },
);
