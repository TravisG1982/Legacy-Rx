# Day-one Stripe reconciliation

In LegacyRX Admin → Orders, use **Export Stripe transactions CSV** for accounting. The export requires the existing `export_orders` permission and reads Stripe balance transactions for the selected UTC dates. Choose Today, Last 7 days, Last 30 days, or enter both dates. Filter by transaction type or status. Each balance transaction stays on its own row, including separate partial refunds. The export joins the LegacyRX order number by Payment Intent ID from the configured Stripe account and payment mode. Sandbox export is available in the Sandbox orders view with refund permission.

Amounts are in the currency's minor units. The CSV carries Stripe source, balance transaction, Payment Intent and original charge IDs, transaction and balance statuses, and dispute status. A refund debit shows a positive amount in the refund column. A reversal after a failed or canceled refund shows a negative amount in that column so the two rows offset. Customer details, descriptions and metadata are excluded.

For exact payout reconciliation, enter the payout ID from Stripe in **Stripe payout ID**. The export uses Stripe's membership for that automatic payout and includes its ID, expected arrival date and status. This mode covers the entire payout regardless of transaction dates and requires Stripe to have completed reconciliation. A date-range export shows payout details on the payout movements themselves. Verify the bank receipt against the payout in Stripe.

For an independent comparison, download **Stripe order references** in LegacyRX for the order dates you need. It contains the LegacyRX order number and Stripe Payment Intent ID. The regular Orders CSV is for operations and includes product and consultation status.

In the LegacyRX Stripe account, download the **itemized Balance change from activity** CSV for the transaction dates. Select these columns for reconciliation.

| Purpose                       | Stripe columns                                          |
| ----------------------------- | ------------------------------------------------------- |
| Transaction time and identity | `created`, `balance_transaction_id`, `source_id`        |
| Link to the LegacyRX order    | `payment_intent_id`, matched against the references CSV |
| Original payment for a refund | `charge_id`                                             |
| Transaction type and amounts  | `reporting_category`, `gross`, `fee`, `net`, `currency` |
| Automatic payout              | `automatic_payout_id`, `automatic_payout_effective_at`  |

Choose the date range and time zone in Stripe. Use `reporting_category` to filter payments, refunds, disputes and adjustments. Compare each refund row with the original payment by Payment Intent ID or open the Stripe refund by its source ID to see the original charge. If a refund or dispute relates to an older order, widen the **order date** range of the references export. Account-level adjustments can have no order reference. Keep each balance transaction ID as a distinct row when joining.

For bank deposits, Stripe's **itemized Payout reconciliation** report groups transactions by automatic payout. Use the Payouts view for payout status and the Payments or Disputes view for payment, refund and dispute status. The itemized Balance CSV includes the original charge ID when available. The native status views are the comparison source for the statuses in the LegacyRX export.

Use the listed columns and exclude customer fields, metadata and free-text descriptions. The Timeless HealthRx Sandbox verified the order-number join, separate refund movements for the same charge, the reversal of a failed refund, and the link from a synthetic dispute to its original payment. There were no payouts in the sampled December activity. Verify automatic payout configuration and reconcile a real payout and its bank deposit before signing off on day-one accounting.

[Stripe Balance reports](https://docs.stripe.com/reports/balance) · [Stripe Payout reconciliation](https://docs.stripe.com/reports/payout-reconciliation) · [Stripe refund failures](https://docs.stripe.com/refunds#failed-refunds) · [Report date and time-zone controls](https://docs.stripe.com/reports/options)
