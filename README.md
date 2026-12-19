# LegacyRX

LegacyRX is a TanStack Start application with a React frontend and Supabase for authentication and persistence. The monthly weight-loss flow uses Stripe and Beluga. FuseHealth is disconnected from new orders. Historical orders and their signed webhook are retained until the final cutover.

## Source layout

| Path                  | Responsibility                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/routes`          | URL definitions, layouts, route loaders and HTTP entry points. See the [route conventions](src/routes/README.md).                     |
| `src/features`        | Product areas such as assessment, checkout, account, admin, orders, and notifications. Keep each area's UI, logic and tests together. |
| `src/integrations`    | Supabase clients and schema types, Beluga API and webhooks, and the FuseHealth integration.                                           |
| `src/components`      | Shared branding and loading components, page shells in `layout`, and reusable UI controls in `ui`.                                    |
| `src/lib`             | Utilities shared across product areas.                                                                                                |
| `supabase/migrations` | Ordered database migrations.                                                                                                          |

Keep server-only modules in `*.server.ts` and TanStack server functions in `*.functions.ts`. `vite.config.ts` retains the published IDs of server functions moved from `src/lib`. If any of those modules move again, keep their original IDs when updating that configuration.

## Checkout deployment

- Use [`.env.example`](.env.example) for the current configuration. Stripe derives its mode from `STRIPE_SECRET_KEY`. Configure `STRIPE_WEBHOOK_SECRET` for `/api/public/webhooks/stripe` in that same mode and set `STRIPE_RETURN_ORIGIN` to the exact application origin.
- For QA use the verified account at `STRIPE_TEST_ALLOWED_EMAIL` with Stripe Sandbox, `BELUGA_STAGING_API_KEY` and `BELUGA_WEBHOOK_MODE=test`. Configure the matching receiver for webhook tests. Only the verified QA account can start a test payment.
- Live checkout is off by default. Leave `STRIPE_LIVE_CHECKOUT_ENABLED=false` until the initial charge, consent for a changed price and fulfillment safeguards are approved and implemented (#28). At cutover (#16) verify the Stripe account and webhook, production Beluga key, live receiver and refund activation in a controlled release. Enable new live checkouts only after approval. Switching this flag off stops new live checkouts and retries through the app. Reconcile open Stripe sessions separately. Keep receiving payment and clinical events.
- See [day-one Stripe reconciliation](STRIPE_RECONCILIATION.md) for the order references export and the Stripe report columns used for accounting.

### Refunds and cancellations

- Apply the seven migrations from `20261217150000` through `20261217152500` in order before deploying the payment actions. Confirm `public.live_refund_activation` is empty on first deployment. Sandbox operations remain available.
- During the rollout, only the new admin app can initiate a Beluga cancellation. Refresh older admin tabs after deployment. The prior app can still record responses for requests already sent. Verify those orders in the cancellation queue after deployment.
- Verify `CRON_SECRET` and the five-minute schedule for `/api/cron/checkout-refunds`. The worker requires matching Stripe, Beluga API and Beluga webhook modes. Verify automatic and manual refunds in Sandbox before cutover.
- At the approved #16 cutover, verify the LegacyRX Stripe account ID and matching production Beluga configuration. Before the first live payment, enable the single row in `public.live_refund_activation` for that account via a privileged database session. Verify that `public.refund_actions_enabled` returns true in live mode only for that account. Live manual actions require an Owner with MFA.
- To pause new refund actions, set that row's `enabled` to false. This does not stop Checkout or undo requests already sent. Pause new sales separately if needed. Keep receiving signed receipts, reconcile in-flight operations, and review payments and clinical events received during the pause. The queues do not backfill those events automatically.

### Verifying the test release

- Use the verified tester email configured above. An admin role grants dashboard access with MFA. It does not authorize a Sandbox payment by itself. Use synthetic details only.
- Open an offer from the homepage and repeat from Get started. Verify the same medication, form, strength and price on the assessment, checkout, Stripe Sandbox and the Beluga Staging visit. Test the two forms of Wegovy separately.
- Keep the Sandbox result link. Test orders appear under Sandbox in admin and stay out of customer order history and sales totals. Confirm a pre-consultation cancellation and its refund on a separate test order.
- Old program links lead to the catalog. The assessment, checkout, pricing admin and public server functions do not offer FuseHealth. Preserve the old webhook and historical records during the transition. Remove the dormant adapter and its credentials in the separately approved cleanup after launch.

### Branded monthly checkout

- The [TPH catalog](src/features/catalog/tph-monthly.server.ts) supplies all 22 editable monthly prices for public display and selects one starting offer per form for assessment and checkout. Only that offer is payable upfront. Its stable ID links the selected price to the provider mapping. Changing an admin price never changes the medication. Keep a separate ID for each new offer.
- Beluga Staging accepted four synthetic Texas visits with TPH pharmacy 271328. Readback matched the Medicine Id, name, strength, quantity, supply and refills for Wegovy injection 0.25 mg, Wegovy tablet 1.5 mg, Zepbound injection 2.5 mg and Foundayo tablet 0.8 mg. This verified intake creation only.
- The clinician determines the final medication and dose. A price change after consultation needs a separate approval and settlement flow under #28. An order retains its original amount, provider details and approved states. A visit already created can be reopened. If an older paid order has no saved offer and still needs a visit, send it for support review.
- On December 17, 2026, all 22 first-order entries matched the LegacyRX Favorites fields for Medicine Id, medication, strength, quantity, refills and days. Each has visit type `weightloss` and zero refills. Use TPH pharmacy ID `271328` for these brands. Both Airtable state lists included all 50 states and DC for each ID.
- Preserve the API parameters from Favorites. All tablets and the Wegovy 0.5 mg injection use 30 days. The other 11 injections use 28 days. Airtable shows 30 days throughout and different device labels for Wegovy HD and Zepbound KwikPen. Review any changes against both sources by Medicine Id before activation. The selection and price when the prescribed dose changes remain a separate checkout decision.

### Beluga consultation booking

Beluga confirmed the booking rules on December 17, 2026. WV, KS and NM require a synchronous consultation for every initial visit. MS and LA require one for initial weight-loss visits. All 22 monthly offers use the initial `weightloss` visit type, so the same five states apply to every strength and brand. Follow-ups are asynchronous in every state. Shipping and prescribing coverage are checked separately.

The server records the requirement before sending the creation request. After a lost response it can recover the calendar for the same open visit. For older `check` records, a matched Visit data response can confirm eligibility using `data.visitType` and `data.formObj.state`. An ambiguous hint alone cannot open the calendar. The legacy `syncStates` field is accepted for compatibility with existing checkout snapshots and has no effect on scheduling. Omit it on new offers.

Before each calendar handoff, the server checks ownership, payment and the current visit. A confirmed open sync visit can use the same `masterId` to schedule after leaving the calendar or after `BOOKING_CANCELLED`. The December 17 WV staging test verified rescheduling, cancellation and a second booking at the same link. A canceled consultation, a closed visit or a pending refund blocks access. No meeting details or booking URLs are stored.

Apply migration `20261217140000` before deploying the booking webhook changes. The existing Beluga endpoint accepts `BOOKING_CREATED`, `BOOKING_RESCHEDULED`, `BOOKING_CANCELLED` and `NO_SHOW`. The receipt payload contains only `masterId` and `event`. The fingerprint distinguishes scheduled slots. Repeated and late deliveries remain in the receipt history. They never authorize a booking, cancel a visit or trigger a refund.

Checkout reads current booking status from Beluga Visit data (`externalFetch`). It checks paid orders once per minute while visible and again on tab return. Pending payments and refunds initially refresh every two seconds. A verified customer opening their account claims unowned orders with the same normalized email. Sandbox orders stay out of that list.

## Local checks

Run `npx tsc --noEmit`, `npx vitest run` and `npm run build` from the repository root.

For checkout emails, apply the application migrations to local Supabase and set
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `VITE_SITE_URL` for the local stack. Run
`npm run qa:checkout-email -- --order-id <local-sandbox-order-id>` to dispatch its queued messages
to local Mailpit. Pass `--mailpit` for a different local Mailpit port.

Repeat the command to check that each accepted email appears once. The delivery table records
attempts and provider acceptance. Reconcile unconfirmed attempts before resending. The Vercel reminder
cron queues messages, and customer delivery requires a transactional mail transport.
