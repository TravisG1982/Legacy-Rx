import type Stripe from "stripe";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { StripeMode } from "@/features/checkout/stripe-checkout-config.server";
import { orderCsv } from "./admin-order-csv";
import type { StripeFinancialFilter } from "./stripe-financial-export";

const MAX_ROWS = 5_000;
const DAY_SECONDS = 86_400;
const ORDER_QUERY_BATCH_SIZE = 50;

const columns = [
  "LegacyRX order number",
  "Transaction date (UTC)",
  "Stripe transaction ID",
  "Stripe balance transaction ID",
  "Payment Intent ID",
  "Original charge ID",
  "Transaction type",
  "Stripe reporting category",
  "Transaction status",
  "Balance status",
  "Gross amount (minor units)",
  "Stripe fees (minor units)",
  "Net amount (minor units)",
  "Currency",
  "Refund amount (minor units)",
  "Refund currency",
  "Refund movement",
  "Dispute status",
  "Stripe payout ID",
  "Expected payout date (UTC)",
  "Payout status",
];

type OrderReferences = (paymentIntentIds: string[]) => Promise<Map<string, string>>;

export class StripeFinancialExportTooLarge extends Error {}
export class StripePayoutReconciliationUnavailable extends Error {}

function stripeId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : (value?.id ?? "");
}

function transactionRow(entry: Stripe.BalanceTransaction) {
  const source = typeof entry.source === "object" ? entry.source : null;
  const category = entry.reporting_category;
  const refund = source?.object === "refund" ? source : null;
  const refundReversal =
    entry.type === "refund_failure" || entry.id === stripeId(refund?.failure_balance_transaction);
  const refundDebit =
    refund &&
    !refundReversal &&
    (refund.balance_transaction
      ? entry.id === stripeId(refund.balance_transaction)
      : category === "refund" && entry.amount < 0);
  const kind =
    source?.object === "dispute" || category.startsWith("dispute")
      ? "dispute"
      : refund || refundReversal || category.startsWith("refund")
        ? "refund"
        : source?.object === "payout" || category.startsWith("payout")
          ? "payout"
          : category === "charge" || category === "payment"
            ? "payment"
            : "adjustment";
  const paymentSource =
    source?.object === "charge" || source?.object === "refund" || source?.object === "dispute"
      ? source
      : null;
  const status =
    paymentSource?.status ?? (source?.object === "payout" ? source.status : entry.status);
  return {
    entry,
    kind,
    status,
    sourceId: stripeId(entry.source),
    paymentIntentId: stripeId(paymentSource?.payment_intent),
    originalChargeId:
      paymentSource?.object === "charge" ? paymentSource.id : stripeId(paymentSource?.charge),
    refundAmount: refund && (refundReversal ? -refund.amount : refundDebit ? refund.amount : ""),
    refundCurrency: refund?.currency ?? "",
    refundMovement: refundReversal ? "reversal" : refundDebit ? "refund" : "",
    disputeStatus: source?.object === "dispute" ? source.status : "",
    payout: source?.object === "payout" ? source : null,
  } as const;
}

function dateTime(seconds: number) {
  return new Date(seconds * 1000).toISOString();
}

function utcStart(date: string) {
  return Date.parse(date + "T00:00:00Z") / 1000;
}

export async function readStripeTransactionCsv(
  stripe: Pick<Stripe, "balanceTransactions" | "payouts">,
  filter: StripeFinancialFilter,
  findOrders: OrderReferences,
) {
  const payout = filter.payoutId ? await stripe.payouts.retrieve(filter.payoutId) : null;
  if (
    payout &&
    (!payout.automatic ||
      payout.reconciliation_status !== "completed" ||
      payout.livemode === filter.sandbox)
  ) {
    throw new StripePayoutReconciliationUnavailable();
  }
  const entries = await stripe.balanceTransactions
    .list({
      ...(payout
        ? { payout: payout.id }
        : { created: { gte: utcStart(filter.from), lt: utcStart(filter.through) + DAY_SECONDS } }),
      limit: 100,
      expand: ["data.source"],
    })
    .autoPagingToArray({ limit: MAX_ROWS + 1 });
  if (entries.length > MAX_ROWS) throw new StripeFinancialExportTooLarge();
  const rows = entries
    .map(transactionRow)
    .filter(
      (row) =>
        (filter.kind === "all" || row.kind === filter.kind) &&
        (filter.status === "all" || row.status === filter.status),
    );
  const intents = [...new Set(rows.map((row) => row.paymentIntentId).filter(Boolean))];
  const orders = intents.length ? await findOrders(intents) : new Map<string, string>();
  return orderCsv([
    columns,
    ...rows.map((row) => {
      const { entry } = row;
      const associatedPayout = row.payout ?? payout;
      return [
        orders.get(row.paymentIntentId) ?? "",
        dateTime(entry.created),
        row.sourceId,
        entry.id,
        row.paymentIntentId,
        row.originalChargeId,
        row.kind,
        entry.reporting_category,
        row.status,
        entry.status,
        entry.amount,
        entry.fee,
        entry.net,
        entry.currency,
        row.refundAmount ?? "",
        row.refundCurrency,
        row.refundMovement,
        row.disputeStatus,
        associatedPayout?.id ?? "",
        associatedPayout ? dateTime(associatedPayout.arrival_date).slice(0, 10) : "",
        associatedPayout?.status ?? "",
      ];
    }),
  ]);
}

export async function findStripeExportOrders(
  accountId: string,
  mode: StripeMode,
  paymentIntentIds: string[],
) {
  const orderNumbers = new Map<string, string>();
  for (let offset = 0; offset < paymentIntentIds.length; offset += ORDER_QUERY_BATCH_SIZE) {
    const { data, error } = await supabaseAdmin
      .from("stripe_order_checkout")
      .select("orders!inner(order_number,stripe_payment_intent_id)")
      .eq("stripe_account_id", accountId)
      .eq("payment_mode", mode)
      .eq("orders.environment", `stripe_${mode}`)
      .in(
        "orders.stripe_payment_intent_id",
        paymentIntentIds.slice(offset, offset + ORDER_QUERY_BATCH_SIZE),
      );
    if (error) throw new Error("Could not match Stripe payments to orders.");
    for (const { orders } of data) {
      if (orders.stripe_payment_intent_id)
        orderNumbers.set(orders.stripe_payment_intent_id, orders.order_number);
    }
  }
  return orderNumbers;
}
