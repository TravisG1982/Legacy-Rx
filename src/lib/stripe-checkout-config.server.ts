import Stripe from "stripe";

export type StripeMode = "test" | "live";

type Connection = {
  key: string;
  stripe: Stripe;
  account?: Promise<string>;
};
const connections: Partial<Record<StripeMode, Connection>> = {};

function stripeConnection(key: string | undefined, webhookSecret: string | undefined) {
  const mode: StripeMode | null = key?.startsWith("sk_test_")
    ? "test"
    : key?.startsWith("sk_live_")
      ? "live"
      : null;
  if (!mode || !key || !webhookSecret?.startsWith("whsec_")) return null;
  let connection = connections[mode];
  if (connection?.key !== key) {
    connection = { key, stripe: new Stripe(key, { timeout: 10_000, maxNetworkRetries: 1 }) };
    connections[mode] = connection;
  }
  const current = connection;
  return {
    mode,
    stripe: current.stripe,
    webhookSecret,
    accountId() {
      current.account ??= current.stripe.accounts
        .retrieveCurrent()
        .then((account) => account.id)
        .catch((error) => {
          delete current.account;
          throw error;
        });
      return current.account;
    },
  };
}

function configuredStripe() {
  return stripeConnection(process.env["STRIPE_SECRET_KEY"], process.env["STRIPE_WEBHOOK_SECRET"]);
}

function legacyTestStripe() {
  const connection = stripeConnection(
    process.env["STRIPE_TEST_SECRET_KEY"],
    process.env["STRIPE_TEST_WEBHOOK_SECRET"],
  );
  return connection?.mode === "test" ? connection : null;
}

export function stripeWebhookConnection(legacyTestEndpoint: boolean) {
  const connection = configuredStripe();
  if (!legacyTestEndpoint) return connection;
  // Keep accepting sandbox deliveries at the original destination during cutover.
  return legacyTestStripe() ?? (connection?.mode === "test" ? connection : null);
}

function checkoutConnection() {
  return process.env["STRIPE_SECRET_KEY"]
    ? configuredStripe()
    : process.env["STRIPE_TEST_PAYMENTS_ENABLED"] === "true"
      ? legacyTestStripe()
      : null;
}

export function stripeCheckoutMode() {
  return checkoutConnection()?.mode ?? null;
}

export async function activeStripeCheckout(expectedMode: StripeMode) {
  const connection = checkoutConnection();
  if (!connection || connection.mode !== expectedMode) {
    throw new Error("Stripe Checkout is unavailable.");
  }
  const accountId = await connection.accountId();
  return {
    mode: connection.mode,
    accountId,
    stripe: connection.stripe,
    origin: stripeCheckoutReturnOrigin(connection.mode, Boolean(process.env["STRIPE_SECRET_KEY"])),
  };
}

function stripeCheckoutReturnOrigin(mode: StripeMode, hasNewConfig: boolean): string {
  const configured =
    process.env[hasNewConfig ? "STRIPE_RETURN_ORIGIN" : "STRIPE_TEST_RETURN_ORIGIN"];
  if (!configured) throw new Error("Payment return URL is not configured.");
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error("Payment return URL is invalid.");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (
    (url.protocol !== "https:" && !(mode === "test" && local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("Payment return URL is invalid.");
  }
  return url.origin;
}

export async function verifyStripeEvent(request: Request, stripe: Stripe, secret: string) {
  const signature = request.headers.get("stripe-signature");
  if (!signature) return null;
  try {
    return stripe.webhooks.constructEvent(await request.text(), signature, secret);
  } catch {
    return null;
  }
}
