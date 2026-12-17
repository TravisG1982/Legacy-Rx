# LegacyRX

LegacyRX is a TanStack Start application with a React frontend and Supabase for authentication and persistence. FuseHealth serves the existing public checkout. Stripe and Beluga support the staged replacement.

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
- For QA, use a Stripe Sandbox key, the verified `STRIPE_TEST_ALLOWED_EMAIL`, the Beluga staging credential and a test catalog and receiver. Run Sandbox cancellations and refunds under **Admin → Orders → Stripe Sandbox orders** with MFA and refund permission.
- Verify the live Stripe connection, Beluga production credential, live catalog and live receiver together in a controlled release environment. Deploy that configuration publicly only at the approved cutover. Available live offers switch to Stripe when this configuration is active.
- Enable catalog offers with a branded `priceId` after deploying the application that supports them. Restore the earlier catalog configuration before rolling back to an application version from before branded pricing.
- Before replacing a configured med and plan, review paid orders that still need an intake. Keep their verified previous pharmacy and patient preference under `previousOffers` in the same-mode checkout catalog and verify that an older paid order can continue.
- See [day-one Stripe reconciliation](STRIPE_RECONCILIATION.md) for the order references export and the Stripe report columns used for accounting.

### Branded monthly checkout

Assign a stable, opaque UUID under `monthlyOffers` in the server-only `BELUGA_CHECKOUT_CATALOG` for each approved first order. Start at `/qualify?med=branded&offer=<uuid>`. The selection survives assessment and sign-in. The application has no default dose. Each reservation retains the provider details, eligible states and the amount accepted from `branded_monthly_prices`. A change to coverage before payment requires a fresh quote. After payment, the server checks the latest assessment against the saved coverage before creating or retrying a visit. A monthly order without verifiable coverage requires support review. An existing visit can still be looked up by its original ID.

- In Sandbox, configure the UUID with `med: "branded"`, `priceId`, a staging `pharmacyId` and one staging `patientPreference`. Test both an included and an excluded state by narrowing the `states` list.
- At cutover, a live entry with only `priceId` resolves the [verified TPH Favorite](src/features/catalog/tph-monthly.server.ts). Optional `states` can only narrow the intersection of prescribing and shipping states. Older full live branded entries under `offers` or `monthlyOffers` require explicit states and an exact match to the Favorite.
- On December 17, 2026, all 22 first-order entries matched the LegacyRX Favorites fields for Medicine Id, medication, strength, quantity, refills and days. Each has visit type `weightloss` and zero refills. Use TPH pharmacy ID `271328` for these brands. Both Airtable state lists included all 50 states and DC for each ID.
- Preserve the API parameters from Favorites. All tablets and the Wegovy 0.5 mg injection use 30 days. The other 11 injections use 28 days. Airtable shows 30 days throughout and different device labels for Wegovy HD and Zepbound KwikPen. Review any changes against both sources by Medicine Id before activation. The selection and price when the prescribed dose changes remain a separate checkout decision.

### Beluga consultation booking

A valid `scheduleLink` returned by Beluga confirms the booking step. For recovery when creation times out, set `syncStates` on the specific server-side offer only for confirmed sync coverage (e.g. `"syncStates": ["WV", "KS"]` for the verified staging sample). This is independent of shipping eligibility. The order snapshot keeps that selection. Omit it for unconfirmed offers. In that case a state alone cannot authorize a calendar. An explicit empty list means the offer is form-only unless Beluga returns a valid booking link.

The five states named by Beluga are WV, KS, NM, LA and MS. Neither Favorites nor the two Airtable coverage fields indicate whether a particular dose needs a synchronous consultation. Set `syncStates` from confirmed offer rules. Only states covered by the selected monthly offer are retained. When the creation response is lost and the requirement is unknown, the patient sees a support message until booking eligibility can be confirmed.

Before each calendar handoff, the server checks ownership, payment and the current visit. A confirmed open sync visit can use the same `masterId` to schedule after leaving the calendar or after `BOOKING_CANCELLED`. The December 17 WV staging test verified rescheduling, cancellation and a second booking at the same link. A canceled consultation, a closed visit or a pending refund blocks access. No meeting details or booking URLs are stored.

The checkout checks paid orders once per minute while visible and again on tab return. Pending payments and refunds initially refresh every two seconds. A verified customer opening their account claims unowned orders with the same normalized email. Sandbox orders stay out of that list.

## Local checks

Run `npx tsc --noEmit`, `npx vitest run` and `npm run build` from the repository root.

For checkout emails, apply the application migrations to local Supabase and set
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `VITE_SITE_URL` for the local stack. Run
`npm run qa:checkout-email -- --order-id <local-sandbox-order-id>` to dispatch its queued messages
to local Mailpit. Pass `--mailpit` for a different local Mailpit port.

Repeat the command to check that each accepted email appears once. The delivery table records
attempts and provider acceptance. Reconcile unconfirmed attempts before resending. The Vercel reminder
cron queues messages, and customer delivery requires a transactional mail transport.
