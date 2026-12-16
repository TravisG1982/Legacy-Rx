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

## Local checks

Run `npx tsc --noEmit`, `npx vitest run` and `npm run build` from the repository root.

For checkout emails, apply the application migrations to local Supabase and set
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `VITE_SITE_URL` for the local stack. Run
`npm run qa:checkout-email -- --order-id <local-sandbox-order-id>` to dispatch its queued messages
to local Mailpit. Pass `--mailpit` for a different local Mailpit port.

Repeat the command to check that each accepted email appears once. The delivery table records
attempts and provider acceptance. Reconcile unconfirmed attempts before resending. The Vercel reminder
cron queues messages, and customer delivery requires a transactional mail transport.
