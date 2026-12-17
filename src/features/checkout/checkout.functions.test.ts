import { runWithStartContext } from "@tanstack/start-storage-context";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  authorization: vi.fn<() => string | null>(),
  begin: vi.fn(),
  quote: vi.fn(),
  getPayment: vi.fn(),
  visit: vi.fn(),
  reconcile: vi.fn(),
  getProgress: vi.fn(),
  contact: vi.fn(),
  mode: vi.fn<() => "test" | "live">(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { auth: { getUser: mocks.getUser } },
}));
vi.mock("@tanstack/react-start/server", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start/server")>()),
  setResponseHeader: vi.fn(),
  getRequest: () => ({ headers: { get: mocks.authorization } }),
}));
vi.mock("./stripe-checkout-config.server", () => ({
  stripeCheckoutMode: mocks.mode,
  activeStripeCheckout: (mode: string) => ({ mode }),
}));
vi.mock("./stripe-order-checkout.server", () => ({
  CheckoutQuoteChanged: class CheckoutQuoteChanged extends Error {},
  startStripeOrderCheckout: mocks.begin,
  readBrandedCheckoutQuote: mocks.quote,
  loadCheckoutForViewer: mocks.getPayment,
  loadStripeCheckoutProgress: mocks.getProgress,
}));
vi.mock("@/integrations/beluga/beluga-visits.server", () => ({
  continueBelugaOrderVisit: mocks.visit,
  reconcileBelugaOrderIntake: mocks.reconcile,
}));
vi.mock("@/features/assessment/assessment.server", () => ({
  completedBelugaContact: mocks.contact,
}));

// @ts-expect-error Vite's server-function module has no declaration.
import * as handlers from "./checkout.functions.ts?tss-serverfn-split";

const orderId = "08c023a5-852b-4f22-b42e-fa5f19f081ec";
const email = "sandbox@example.test";
const formLink = "https://forms.example.test/intake?id=one&key=two";
const request = (callback: () => unknown) =>
  runWithStartContext(
    { contextAfterGlobalMiddlewares: {}, request: new Request("http://localhost") } as never,
    callback,
  ) as Promise<{ result?: unknown; error?: unknown }>;
const start = () =>
  request(() =>
    handlers.startCheckout_createServerFn_handler({ data: { med: "sema", plan: "3", email } }),
  );
const intake = () =>
  request(() => handlers.openCheckoutIntake_createServerFn_handler({ data: { orderId } }));
const read = () =>
  request(() => handlers.readCheckout_createServerFn_handler({ data: { orderId } }));
const offer = {
  pharmacyId: "synthetic",
  patientPreference: [
    { name: "Synthetic", strength: "N/A", quantity: "1", refills: "0", medId: "synthetic" },
  ],
};
const assessmentContact = {
  firstName: "Synthetic",
  lastName: "Tester",
  dateOfBirth: "1990-01-01",
  state: "Florida",
  phone: "2025550101",
  email,
};
const catalog = (mode: "test" | "live") =>
  JSON.stringify({ mode, offers: { sema: { "3": offer } } });
const payment = {
  order_id: orderId,
  payment_status: "paid",
  medication: "sema",
  plan_id: "3",
  email,
};
const paidProgress = {
  payment_status: "paid",
  refund_status: null,
  refund_failed: false,
  refunded_amount_cents: 0,
  full_refund_requested: false,
  cancellation_requested: false,
  intake_submitted: false,
  consultation_completed: false,
  prescription_written: false,
};

beforeAll(async () => {
  await import("./beluga-checkout.server");
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorization.mockReturnValue("Bearer synthetic");
  mocks.mode.mockReturnValue("test");
  mocks.getUser.mockResolvedValue({
    data: { user: { id: "owner", email, email_confirmed_at: "2026-12-01" } },
  });
  mocks.getPayment.mockResolvedValue(payment);
  mocks.getProgress.mockResolvedValue(paidProgress);
  mocks.reconcile.mockResolvedValue("unknown");
  mocks.begin.mockResolvedValue("https://checkout.stripe.com/example");
  mocks.contact.mockResolvedValue(assessmentContact);
  vi.stubEnv("STRIPE_TEST_ALLOWED_EMAIL", email);
  vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic-test-key");
  vi.stubEnv("BELUGA_CHECKOUT_CATALOG", catalog("test"));
});
afterEach(() => vi.unstubAllEnvs());

it("requires a verified Sandbox account and validates the configured intake before payment", async () => {
  mocks.getUser.mockResolvedValueOnce({ data: { user: { id: "owner", email } } });
  expect((await start()).error).toBeTruthy();
  mocks.contact.mockRejectedValueOnce(new Error("expired assessment"));
  expect((await start()).error).toBeTruthy();
  expect(mocks.begin).not.toHaveBeenCalled();
  expect((await start()).result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenCalledWith(
    { mode: "test" },
    expect.objectContaining({ userId: "owner", email }),
  );
});

it("quotes the configured monthly price and passes only the accepted offer to checkout", async () => {
  const { brandedOfferKey, brandedProviderOffer } = await import("./beluga-checkout.server");
  const priceId = "wegovy-injection-0.25";
  const terms = brandedProviderOffer.parse({ ...offer, priceId });
  const offerKey = brandedOfferKey(terms);
  const data = { med: "sema", plan: "1", email };
  vi.stubEnv(
    "BELUGA_CHECKOUT_CATALOG",
    JSON.stringify({
      mode: "test",
      offers: { sema: { "1": { ...offer, priceId } } },
    }),
  );
  const quoted = { amountCents: 34900, productName: "Wegovy injection 0.25 mg", offerKey };
  mocks.quote.mockResolvedValue(quoted);
  const quote = await request(() => handlers.getCheckoutQuote_createServerFn_handler({ data }));
  expect(quote.result).toEqual(quoted);
  expect(mocks.quote).toHaveBeenCalledWith({
    med: "sema",
    email,
    mode: "test",
    userId: "owner",
    offer: terms,
  });
  expect(
    (await request(() => handlers.startCheckout_createServerFn_handler({ data }))).error,
  ).toBeTruthy();
  expect(mocks.begin).not.toHaveBeenCalled();
  const start = await request(() =>
    handlers.startCheckout_createServerFn_handler({
      data: { ...data, quotedAmount: 34900, quotedOffer: offerKey },
    }),
  );
  expect(start.result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenCalledWith(
    { mode: "test" },
    expect.objectContaining({
      branded: { expectedAmount: 34900, offer: terms },
    }),
  );
});

it.each(["offers", "monthlyOffers"] as const)(
  "requires verified coverage before a live %s branded quote or payment",
  async (source) => {
    const { brandedOfferKey, brandedProviderOffer } = await import("./beluga-checkout.server");
    const med = "sema";
    const offerId = source === "monthlyOffers" ? "8b0d8fd1-872b-42bf-ae98-c63557693243" : undefined;
    const data = { med, plan: "1", email, offerId };
    const entry = { ...offer, priceId: "wegovy-injection-0.25" };
    const selected = brandedProviderOffer.parse({ ...entry, offerId });
    const quoted = {
      amountCents: 34900,
      productName: "Wegovy injection 0.25 mg",
      offerKey: brandedOfferKey(selected),
    };
    const quote = () => request(() => handlers.getCheckoutQuote_createServerFn_handler({ data }));
    const pay = () =>
      request(() =>
        handlers.startCheckout_createServerFn_handler({
          data: { ...data, quotedAmount: quoted.amountCents, quotedOffer: quoted.offerKey },
        }),
      );
    function configure(states?: string[]) {
      vi.stubEnv(
        "BELUGA_CHECKOUT_CATALOG",
        JSON.stringify({
          mode: "live",
          ...(offerId
            ? { monthlyOffers: { [offerId]: { ...entry, med, states } } }
            : { offers: { [med]: { "1": { ...entry, states } } } }),
        }),
      );
    }
    mocks.mode.mockReturnValue("live");
    vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "synthetic-live-key");
    vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
    vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
    vi.stubEnv("BELUGA_WEBHOOK_SECRET", "synthetic-webhook-secret-for-tests");
    mocks.quote.mockResolvedValue(quoted);

    configure();
    expect(
      (await request(() => handlers.getCheckoutMode_createServerFn_handler({ data }))).result,
    ).toEqual({ mode: "live", available: false });
    expect((await quote()).error).toEqual(new Error("This plan is unavailable."));
    expect((await pay()).error).toBeTruthy();
    configure(["NY"]);
    expect((await quote()).error).toEqual(new Error("This plan is unavailable in your state."));
    expect((await pay()).error).toEqual(new Error("This plan is unavailable in your state."));
    expect(mocks.quote).not.toHaveBeenCalled();
    expect(mocks.begin).not.toHaveBeenCalled();

    configure(["FL"]);
    expect((await quote()).result).toEqual(quoted);
    expect((await pay()).result).toEqual({ url: "https://checkout.stripe.com/example" });
    expect(mocks.begin).toHaveBeenCalledExactlyOnceWith(
      { mode: "live" },
      expect.objectContaining({
        branded: { expectedAmount: quoted.amountCents, offer: selected },
      }),
    );
  },
);

it("quotes either monthly variant from the same assessment path and enforces its state and checkout identity", async () => {
  const { brandedOfferKey, brandedProviderOffer } = await import("./beluga-checkout.server");
  const firstId = "8b0d8fd1-872b-42bf-ae98-c63557693243";
  const secondId = "d8ab4acf-e554-4f6e-b2be-4877b7a79919";
  const first = { ...offer, med: "sema", priceId: "wegovy-injection-0.25", states: ["FL"] };
  const second = {
    ...first,
    priceId: "wegovy-injection-0.5",
    patientPreference: [{ ...offer.patientPreference[0], medId: "synthetic-second" }],
  };
  vi.stubEnv(
    "BELUGA_CHECKOUT_CATALOG",
    JSON.stringify({
      mode: "test",
      monthlyOffers: { [firstId]: first, [secondId]: second },
    }),
  );
  const data = { med: "sema", plan: "1", email };
  const quotes = [first, second].map((entry, index) => {
    const terms = brandedProviderOffer.parse({ ...entry, offerId: [firstId, secondId][index] });
    return {
      amountCents: index === 0 ? 34900 : 35900,
      productName: entry.priceId,
      offerKey: brandedOfferKey(terms),
    };
  });
  mocks.quote.mockResolvedValueOnce(quotes[0]).mockResolvedValueOnce(quotes[1]);
  for (const [index, offerId] of [firstId, secondId].entries()) {
    expect(
      (
        await request(() =>
          handlers.getCheckoutQuote_createServerFn_handler({
            data: { ...data, offerId },
          }),
        )
      ).result,
    ).toEqual(quotes[index]);
  }
  expect(
    (
      await request(() =>
        handlers.startCheckout_createServerFn_handler({
          data: {
            ...data,
            offerId: secondId,
            quotedAmount: 34900,
            quotedOffer: quotes[0].offerKey,
          },
        }),
      )
    ).error,
  ).toBeTruthy();
  mocks.contact.mockResolvedValueOnce({
    state: "New York",
    firstName: "Synthetic",
    lastName: "Tester",
    dateOfBirth: "1990-01-01",
    phone: "2025550101",
    email,
  });
  expect(
    (
      await request(() =>
        handlers.startCheckout_createServerFn_handler({
          data: {
            ...data,
            offerId: secondId,
            quotedAmount: 35900,
            quotedOffer: quotes[1].offerKey,
          },
        }),
      )
    ).error,
  ).toEqual(new Error("This plan is unavailable in your state."));
  expect(mocks.begin).not.toHaveBeenCalled();
  const accepted = await request(() =>
    handlers.startCheckout_createServerFn_handler({
      data: { ...data, offerId: secondId, quotedAmount: 35900, quotedOffer: quotes[1].offerKey },
    }),
  );
  expect(accepted.result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenLastCalledWith(
    { mode: "test" },
    expect.objectContaining({
      branded: {
        expectedAmount: 35900,
        offer: brandedProviderOffer.parse({ ...second, offerId: secondId }),
      },
    }),
  );
});

it("requires a fresh confirmation when a same-price offer changes before payment", async () => {
  const { brandedOfferKey, brandedProviderOffer } = await import("./beluga-checkout.server");
  const original = brandedProviderOffer.parse({ ...offer, priceId: "wegovy-injection-0.25" });
  const data = {
    med: "sema",
    plan: "1",
    email,
    quotedAmount: 34900,
    quotedOffer: brandedOfferKey(original),
  };
  for (const changed of [
    { ...original, priceId: "wegovy-injection-0.5" },
    { ...original, pharmacyId: "new-pharmacy" },
    offer,
  ]) {
    vi.stubEnv(
      "BELUGA_CHECKOUT_CATALOG",
      JSON.stringify({
        mode: "test",
        offers: { sema: { "1": changed } },
      }),
    );
    const response = await request(() => handlers.startCheckout_createServerFn_handler({ data }));
    expect(response.error).toEqual(
      new Error("Your checkout offer changed. Refresh this page to review it before paying."),
    );
  }
  expect(mocks.begin).not.toHaveBeenCalled();
});

it("uses the same checkout in live mode only with a live catalog and receiver", async () => {
  mocks.mode.mockReturnValue("live");
  vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "synthetic-live-key");
  vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
  vi.stubEnv("BELUGA_WEBHOOK_SECRET", "synthetic-webhook-secret-for-tests");
  vi.stubEnv("STRIPE_TEST_ALLOWED_EMAIL", "other@example.test");
  expect((await start()).error).toBeTruthy();
  expect(mocks.begin).not.toHaveBeenCalled();
  vi.stubEnv("BELUGA_CHECKOUT_CATALOG", catalog("live"));
  expect((await start()).result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenCalledWith({ mode: "live" }, expect.any(Object));
  mocks.authorization.mockReturnValue(null);
  expect((await start()).result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenLastCalledWith(
    { mode: "live" },
    expect.objectContaining({ userId: null, email }),
  );
});

it("requires an owned paid order and returns the full form link", async () => {
  mocks.getPayment.mockRejectedValueOnce(new Error("not owned"));
  expect((await intake()).error).toBeTruthy();
  mocks.getPayment.mockResolvedValueOnce({ ...payment, payment_status: "pending" });
  expect((await intake()).error).toBeTruthy();
  mocks.getPayment.mockResolvedValueOnce({ ...payment, refund_requested_at: "now" });
  expect((await intake()).error).toBeTruthy();
  expect(mocks.visit).not.toHaveBeenCalled();
  expect(mocks.getProgress).not.toHaveBeenCalled();
  mocks.visit.mockImplementation(async (_order, _mode, loadContact) => {
    expect(await loadContact()).toMatchObject({ dateOfBirth: "1990-01-01", ...offer });
    return { status: "created", formLink };
  });
  expect((await intake()).result).toEqual({ state: "ready", url: formLink });
  expect(mocks.getPayment).toHaveBeenLastCalledWith(orderId, "test", { id: "owner", email });
  expect(mocks.visit).toHaveBeenCalledWith(orderId, "test", expect.any(Function));
});

it("continues a frozen branded order and never switches an older order to a newly configured treatment", async () => {
  const branded = { ...offer, priceId: "wegovy-injection-0.25" };
  vi.stubEnv(
    "BELUGA_CHECKOUT_CATALOG",
    JSON.stringify({
      mode: "test",
      offers: { sema: { "1": { ...branded, pharmacyId: "new-pharmacy" } } },
    }),
  );
  const original = { ...payment, plan_id: "1" };
  mocks.getPayment.mockResolvedValue(original);
  mocks.visit.mockImplementationOnce(async (_order, _mode, loadContact) => loadContact());
  expect((await intake()).result).toEqual({ state: "review" });
  expect(mocks.contact).not.toHaveBeenCalled();

  mocks.visit.mockResolvedValueOnce({ status: "created", formLink });
  expect((await intake()).result).toEqual({ state: "ready", url: formLink });
  vi.stubEnv(
    "BELUGA_CHECKOUT_CATALOG",
    JSON.stringify({
      mode: "test",
      monthlyOffers: {
        "8b0d8fd1-872b-42bf-ae98-c63557693243": {
          ...branded,
          med: "sema",
          pharmacyId: "new-pharmacy",
        },
      },
      previousOffers: { sema: { "1": { ...offer, pharmacyId: "verified-legacy-pharmacy" } } },
    }),
  );
  mocks.visit.mockImplementationOnce(async (_order, _mode, loadContact) => {
    expect(await loadContact()).toMatchObject({ ...offer, pharmacyId: "verified-legacy-pharmacy" });
    return { status: "created", formLink };
  });
  expect((await intake()).result).toEqual({ state: "ready", url: formLink });
  mocks.getPayment.mockResolvedValue({ ...original, checkout_offer: branded });
  mocks.visit.mockImplementationOnce(async (_order, _mode, loadContact) => {
    expect(await loadContact()).toMatchObject(offer);
    return { status: "created", formLink };
  });
  expect((await intake()).result).toEqual({ state: "ready", url: formLink });
});

it("keeps a paid order visible but withholds its intake link after a cancellation request", async () => {
  mocks.getProgress.mockResolvedValue({ ...paidProgress, cancellation_requested: true });
  expect((await read()).result).toMatchObject({
    status: "paid",
    cancellationRequested: true,
    canContinueIntake: false,
  });
  expect((await intake()).result).toEqual({ state: "cancellation_requested" });
  expect(mocks.getProgress).toHaveBeenCalledTimes(2);
  expect(mocks.getProgress).toHaveBeenLastCalledWith(orderId, "test");
  expect(mocks.visit).not.toHaveBeenCalled();
});

it("exposes payment status without a customer-facing Sandbox refund action", async () => {
  const { result } = await read();
  expect(result).toMatchObject({
    status: "paid",
    canContinueIntake: true,
  });
  expect(result).not.toHaveProperty("sandboxFullRefundAvailable");
  expect(handlers).not.toHaveProperty("requestSandboxRefund_createServerFn_handler");
});

it("reports a failed attempt alongside a confirmed partial refund", async () => {
  mocks.getProgress.mockResolvedValue({
    ...paidProgress,
    refund_status: "succeeded",
    refund_failed: true,
    refunded_amount_cents: 500,
  });
  expect((await read()).result).toMatchObject({
    status: "paid",
    refundStatus: "succeeded",
    refundFailed: true,
    refundedAmountCents: 500,
    canContinueIntake: true,
  });

  // A ledger update between the payment lookup and progress lookup should win.
  mocks.getProgress.mockResolvedValue({
    ...paidProgress,
    payment_status: "refunded",
    refund_status: "succeeded",
    refunded_amount_cents: 19900,
  });
  expect((await read()).result).toMatchObject({ status: "refunded", canContinueIntake: false });
});

it("blocks intake during an active staff refund or an existing full refund request", async () => {
  mocks.getProgress.mockResolvedValue({ ...paidProgress, refund_status: "pending" });
  expect((await read()).result).toMatchObject({
    refundStatus: "pending",
    canContinueIntake: false,
  });
  expect((await intake()).result).toEqual({ state: "review" });
  expect(mocks.visit).not.toHaveBeenCalled();

  mocks.getProgress.mockResolvedValue(paidProgress);
  mocks.getPayment.mockResolvedValue({ ...payment, refund_requested_at: "now" });
  expect((await read()).result).toMatchObject({ canContinueIntake: false });
  mocks.getProgress.mockResolvedValue({ ...paidProgress, refund_status: "failed" });
  expect((await read()).result).toMatchObject({
    refundStatus: "failed",
    canContinueIntake: false,
  });
});

it("returns to the same intake after assessment expiry or an ambiguous Beluga reply", async () => {
  mocks.contact.mockRejectedValueOnce(new Error("expired assessment"));
  mocks.visit.mockImplementationOnce(async (_order, _mode, loadContact) => loadContact());
  expect((await intake()).result).toEqual({ state: "assessment_required", med: "sema" });
  mocks.visit.mockResolvedValueOnce({ status: "uncertain", formLink: null });
  expect((await intake()).result).toEqual({ state: "pending" });
  mocks.visit.mockResolvedValueOnce({ status: "created", formLink: null });
  expect((await intake()).result).toEqual({ state: "review" });
  expect(mocks.begin).not.toHaveBeenCalled();
});

it("shows a confirmed submission and suppresses the form action", async () => {
  mocks.getProgress.mockResolvedValue({ ...paidProgress, intake_submitted: true });
  expect((await read()).result).toMatchObject({
    intakeSubmitted: true,
    canContinueIntake: false,
  });
  expect((await intake()).result).toEqual({ state: "submitted" });
  expect(mocks.visit).not.toHaveBeenCalled();
  expect(mocks.reconcile).not.toHaveBeenCalled();
});

it.each(["consultation_completed", "prescription_written"])(
  "does not reopen intake after %s without a submission receipt",
  async (milestone) => {
    mocks.getProgress.mockResolvedValue({ ...paidProgress, [milestone]: true });
    expect((await read()).result).toMatchObject({
      intakeSubmitted: false,
      canContinueIntake: false,
    });
    expect((await intake()).result).toEqual({ state: "review" });
    expect(mocks.visit).not.toHaveBeenCalled();
  },
);

it("reconciles submission when the owner returns to the paid order", async () => {
  mocks.reconcile.mockResolvedValue("submitted");
  expect((await read()).result).toMatchObject({
    status: "paid",
    intakeSubmitted: true,
    canContinueIntake: false,
  });
  expect(mocks.reconcile).toHaveBeenCalledWith(orderId, "test");
  expect(mocks.visit).not.toHaveBeenCalled();
  expect(mocks.contact).not.toHaveBeenCalled();
});

it.each(["unknown", "retry_exhausted", "review"])(
  "honors FORM_SUBMITTED received while reconciliation returns %s",
  async (outcome) => {
    mocks.reconcile.mockImplementationOnce(async () => {
      mocks.getProgress.mockResolvedValue({ ...paidProgress, intake_submitted: true });
      return outcome;
    });
    expect((await read()).result).toMatchObject({
      status: "paid",
      intakeSubmitted: true,
      intakeNeedsReview: false,
      canContinueIntake: false,
    });
    expect(mocks.reconcile).toHaveBeenCalledTimes(1);
    expect(mocks.visit).not.toHaveBeenCalled();
  },
);

it.each([
  [{ cancellation_requested: true }, { cancellationRequested: true }],
  [{ refund_status: "pending" }, { refundStatus: "pending" }],
  [{ full_refund_requested: true, refund_status: "failed" }, { refundStatus: "failed" }],
  [
    { payment_status: "refunded", refund_status: "succeeded", refunded_amount_cents: 19900 },
    { status: "refunded", refundStatus: "succeeded", refundedAmountCents: 19900 },
  ],
])(
  "uses the latest payment and cancellation state after a visit lookup (%o)",
  async (update, expected) => {
    mocks.reconcile.mockImplementationOnce(async () => {
      mocks.getProgress.mockResolvedValue({ ...paidProgress, ...update });
      return "retry_exhausted";
    });
    expect((await read()).result).toMatchObject({
      ...expected,
      intakeNeedsReview: false,
      canContinueIntake: false,
    });
  },
);

it("skips reconciliation for unauthorized access and orders with a refund in flight", async () => {
  mocks.getPayment.mockRejectedValueOnce(new Error("Order is unavailable."));
  expect((await read()).error).toBeTruthy();
  mocks.getProgress.mockResolvedValueOnce({ ...paidProgress, refund_status: "pending" });
  expect((await read()).result).toMatchObject({
    refundStatus: "pending",
    canContinueIntake: false,
  });
  expect(mocks.reconcile).not.toHaveBeenCalled();
});

it("returns a support state when creation cannot be retried", async () => {
  mocks.reconcile.mockResolvedValueOnce("retry_exhausted");
  expect((await read()).result).toMatchObject({
    status: "paid",
    intakeNeedsReview: true,
    canContinueIntake: false,
  });
  mocks.visit.mockResolvedValueOnce({ status: "retry_exhausted", formLink: null });
  expect((await intake()).result).toEqual({ state: "retry_exhausted" });
});

it("hides the form action for a closed visit without claiming the form was submitted", async () => {
  mocks.reconcile.mockResolvedValueOnce("review");
  expect((await read()).result).toMatchObject({
    intakeSubmitted: false,
    intakeNeedsReview: true,
    canContinueIntake: false,
  });
});

it("suppresses the link if intake is confirmed during a recovery request", async () => {
  mocks.visit.mockResolvedValueOnce({ status: "created", formLink: null, intakeSubmitted: true });
  expect((await intake()).result).toEqual({ state: "submitted" });

  mocks.visit.mockResolvedValueOnce({ status: "created", formLink });
  mocks.getProgress
    .mockResolvedValueOnce(paidProgress)
    .mockResolvedValueOnce({ ...paidProgress, intake_submitted: true });
  expect((await intake()).result).toEqual({ state: "submitted" });
});

it.each([
  [{ intake_submitted: true }, "submitted"],
  [{ cancellation_requested: true }, "cancellation_requested"],
  [{ refund_status: "pending" }, "review"],
  [{ payment_status: "refunded" }, "review"],
] as const)(
  "stops before a retry if the order changes during lookup (%o)",
  async (update, state) => {
    const post = vi.fn();
    mocks.visit.mockImplementationOnce(async (_order, _mode, loadContact) => {
      mocks.getProgress.mockResolvedValue({ ...paidProgress, ...update });
      post(await loadContact());
      return { status: "created", formLink };
    });
    expect((await intake()).result).toEqual({ state });
    expect(post).not.toHaveBeenCalled();
  },
);

it.each(["uncertain", "retry_exhausted", "timeout"])(
  "prioritizes a concurrent submission over %s when opening the medical form",
  async (status) => {
    mocks.visit.mockImplementationOnce(async () => {
      mocks.getProgress.mockResolvedValue({ ...paidProgress, intake_submitted: true });
      if (status === "timeout") throw new Error("Beluga visit lookup could not be verified.");
      return { status, formLink: null };
    });
    expect((await intake()).result).toEqual({ state: "submitted" });
    expect(mocks.visit).toHaveBeenCalledTimes(1);
  },
);
