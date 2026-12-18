import { refundPolicyVersion } from "./refund-policy";
import { runWithStartContext } from "@tanstack/start-storage-context";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { tphMonthlyOffer } from "@/features/catalog/tph-monthly.server";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  authorization: vi.fn<() => string | null>(),
  begin: vi.fn(),
  quote: vi.fn(),
  getPayment: vi.fn(),
  visit: vi.fn(),
  reconcile: vi.fn(),
  getProgress: vi.fn(),
  bookingRows: vi.fn(),
  fetch: vi.fn(),
  contact: vi.fn(),
  mode: vi.fn<() => "test" | "live">(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: { getUser: mocks.getUser },
    from(table: string) {
      const q = {
        select: () => q,
        in: (field: string) => (field === "order_id" ? mocks.bookingRows(table) : q),
        eq: () => q,
      };
      return q;
    },
  },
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
vi.mock("./stripe-order-checkout.server", async (original) => ({
  ...(await original<typeof import("./stripe-order-checkout.server")>()),
  startStripeOrderCheckout: mocks.begin,
  readBrandedCheckoutQuote: mocks.quote,
  loadCheckoutForViewer: mocks.getPayment,
  loadStripeCheckoutProgress: mocks.getProgress,
}));
vi.mock("@/integrations/beluga/beluga-visits.server", () => ({
  continueBelugaOrderVisit: mocks.visit,
  reconcileBelugaOrderVisit: mocks.reconcile,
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
const reviewFor = (quotedAmount: number) => ({
  accepted: true,
  version: refundPolicyVersion,
  quotedAmount,
});
const start = () =>
  request(() =>
    handlers.startCheckout_createServerFn_handler({
      data: { med: "sema", plan: "3", email, review: reviewFor(50670) },
    }),
  );
const intake = () =>
  request(() => handlers.openCheckoutIntake_createServerFn_handler({ data: { orderId } }));
const read = () =>
  request(() => handlers.readCheckout_createServerFn_handler({ data: { orderId } }));
const book = () =>
  request(() => handlers.openCheckoutBooking_createServerFn_handler({ data: { orderId } }));
const masterId = "legacyrx_" + orderId;
const bookingURL = "https://bookingstaging.belugahealth.com?uuid=" + masterId;
const syncVisit = {
  master_id: masterId,
  order_id: orderId,
  environment: "test",
  booking_requirement: "required",
};
const visitData = (syncVisitMetaData?: unknown, resolvedStatus = "open") =>
  Response.json({
    status: 200,
    masterId,
    visitStatus: "holding",
    resolvedStatus,
    data: { formObj: { intakeResults: [], syncVisitMetaData } },
  });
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
  status: "paid",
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
  mocks.bookingRows.mockResolvedValue({ data: [], error: null });
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.reconcile.mockResolvedValue({ intake: "unknown", booking: null });
  mocks.begin.mockResolvedValue("https://checkout.stripe.com/example");
  mocks.contact.mockResolvedValue(assessmentContact);
  vi.stubEnv("STRIPE_TEST_ALLOWED_EMAIL", email);
  vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic-test-key");
  vi.stubEnv("BELUGA_CHECKOUT_CATALOG", catalog("test"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  undefined,
  {},
  { ...reviewFor(50670), accepted: false },
  { ...reviewFor(50670), accepted: "true" },
  { ...reviewFor(50670), version: "previous" },
  { ...reviewFor(50670), quotedAmount: undefined },
  reviewFor(4899),
  reviewFor(50670.5),
])("rejects invalid checkout acknowledgement %j before reserving an order", async (review) => {
  const result = await request(() =>
    handlers.startCheckout_createServerFn_handler({
      data: { med: "sema", plan: "3", email, review },
    }),
  );
  expect(result.error).toBeTruthy();
  expect(mocks.begin).not.toHaveBeenCalled();
});

it("does not trust a client-supplied fee or acceptance time", async () => {
  const review = { ...reviewFor(50670), fee: 1, acceptedAt: "2020-01-01" };
  const result = await request(() =>
    handlers.startCheckout_createServerFn_handler({
      data: { med: "sema", plan: "3", email, review },
    }),
  );
  expect(result.error).toBeUndefined();
  expect(mocks.begin.mock.calls[0][1].review).toEqual(reviewFor(50670));
});

it("requests review only on an owned pending order without a current receipt", async () => {
  const pending = { ...payment, payment_status: "pending", amount_cents: 50670 };
  mocks.getPayment.mockResolvedValueOnce(pending);
  expect((await read()).result).toMatchObject({
    status: "pending_payment",
    reviewAmountCents: 50670,
  });
  mocks.getPayment.mockResolvedValueOnce({
    ...pending,
    consultation_fee_cents: 4900,
    refund_policy_accepted_at: "2026-12-17T12:00:00Z",
    refund_policy_version: refundPolicyVersion,
  });
  expect((await read()).result).toMatchObject({
    status: "pending_payment",
    reviewAmountCents: null,
  });
  expect((await read()).result).toMatchObject({ status: "paid", reviewAmountCents: null });
});

it("rejects a forged review on resume and checks ownership before continuing", async () => {
  const resume = (review: unknown) =>
    request(() => handlers.resumeCheckout_createServerFn_handler({ data: { orderId, review } }));
  expect((await resume({ ...reviewFor(50670), accepted: false })).error).toBeTruthy();
  expect(mocks.getPayment).not.toHaveBeenCalled();
  mocks.getPayment.mockRejectedValueOnce(new Error("Order is unavailable."));
  expect((await resume(reviewFor(50670))).error).toEqual(new Error("Order is unavailable."));
  expect(mocks.getPayment).toHaveBeenCalledWith(orderId, "test", { id: "owner", email });
});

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
  const { checkoutOfferKey, brandedProviderOffer } = await import("./beluga-checkout.server");
  const priceId = "wegovy-injection-0.25";
  const terms = brandedProviderOffer.parse({
    ...offer,
    priceId,
    states: tphMonthlyOffer(priceId)!.states,
  });
  const offerKey = checkoutOfferKey(terms);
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
      data: { ...data, review: reviewFor(34900), quotedOffer: offerKey },
    }),
  );
  expect(start.result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenCalledWith(
    { mode: "test" },
    expect.objectContaining({
      review: reviewFor(34900),
      branded: terms,
    }),
  );
});

function useMockLiveCheckout() {
  mocks.mode.mockReturnValue("live");
  vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "synthetic-live-key");
  vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
  vi.stubEnv("BELUGA_WEBHOOK_SECRET", "synthetic-webhook-secret-for-tests");
}

it("quotes only the activated TPH Favorite and rechecks server-side coverage after a quote", async () => {
  const { checkoutOfferKey, brandedProviderOffer } = await import("./beluga-checkout.server");
  const offerId = "809444ac-5671-47dc-9df6-a14ce63eae4d";
  const priceId = "foundayo-tablet-0.8";
  const data = { med: "branded", plan: "1", email, offerId };
  const selected = brandedProviderOffer.parse({ ...tphMonthlyOffer(priceId), offerId });
  const quote = {
    productName: "Foundayo tablet 0.8 mg",
    amountCents: 29900,
    offerKey: checkoutOfferKey(selected),
  };
  useMockLiveCheckout();
  mocks.authorization.mockReturnValue(null);
  const configure = (states?: string[]) =>
    vi.stubEnv(
      "BELUGA_CHECKOUT_CATALOG",
      JSON.stringify({
        mode: "live",
        monthlyOffers: { [offerId]: { priceId, states } },
      }),
    );
  configure();
  mocks.quote.mockResolvedValue(quote);
  expect(
    (await request(() => handlers.getCheckoutQuote_createServerFn_handler({ data }))).result,
  ).toEqual(quote);
  expect(mocks.quote).toHaveBeenCalledWith(
    expect.objectContaining({ med: "branded", offer: selected }),
  );
  const pay = () =>
    request(() =>
      handlers.startCheckout_createServerFn_handler({
        data: {
          ...data,
          state: "Kansas",
          review: reviewFor(quote.amountCents),
          quotedOffer: quote.offerKey,
        },
      }),
    );
  configure(["KS"]);
  expect((await pay()).error).toEqual(new Error("This plan is unavailable in your state."));
  expect(mocks.begin).not.toHaveBeenCalled();
  configure(["FL"]);
  expect((await pay()).error).toEqual(
    new Error("Your checkout offer changed. Refresh this page to review it before paying."),
  );
  expect(mocks.begin).not.toHaveBeenCalled();
  configure();
  expect((await pay()).result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenCalledExactlyOnceWith(
    { mode: "live" },
    expect.objectContaining({
      review: reviewFor(quote.amountCents),
      branded: selected,
    }),
  );
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it("keeps checkout coverage and old quote metadata separate from booking eligibility", async () => {
  const { belugaCheckoutOffer, belugaCheckoutIntake, OfferUnavailableInState } =
    await import("./beluga-checkout.server");
  useMockLiveCheckout();
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const states = ["KS", "FL"];
  const offers = [
    { priceId: "wegovy-injection-0.5", states, syncStates: ["KS", "WV"] },
    { priceId: "zepbound-injection-5", states, syncStates: [] },
    { priceId: "foundayo-tablet-0.8", states },
  ];
  vi.stubEnv(
    "BELUGA_CHECKOUT_CATALOG",
    JSON.stringify({
      mode: "live",
      monthlyOffers: Object.fromEntries(offers.map((offer, i) => [ids[i], offer])),
    }),
  );
  const selections = ids.map((id) => belugaCheckoutOffer("live", "branded", "1", id)!);
  expect(selections.map((selection) => selection.syncStates)).toEqual([
    ["KS", "WV"],
    [],
    undefined,
  ]);
  for (const selection of selections) {
    expect(selection.states).toEqual(["FL", "KS"]);
    const load = () => belugaCheckoutIntake("live", "branded", "1", email, selection);
    mocks.contact.mockResolvedValueOnce({ ...assessmentContact, state: "Kansas" });
    expect(await load()).not.toHaveProperty("syncStates");
    mocks.contact.mockResolvedValueOnce({ ...assessmentContact, state: "West Virginia" });
    await expect(load()).rejects.toThrow(OfferUnavailableInState);
  }
});

it("keeps a paid snapshot readable without letting its obsolete empty list disable booking", async () => {
  const { belugaCheckoutOffer, brandedProviderOffer, checkoutOfferKey } =
    await import("./beluga-checkout.server");
  const { buildBelugaIntake } = await import("@/integrations/beluga/beluga-api.server");
  const { requiresSyncVisit } = await import("@/integrations/beluga/beluga-booking.server");
  const offerId = "809444ac-5671-47dc-9df6-a14ce63eae4d";
  const priceId = "foundayo-tablet-0.8";
  useMockLiveCheckout();
  function configure(syncStates: string[]) {
    vi.stubEnv(
      "BELUGA_CHECKOUT_CATALOG",
      JSON.stringify({ mode: "live", monthlyOffers: { [offerId]: { priceId, syncStates } } }),
    );
    return belugaCheckoutOffer("live", "branded", "1", offerId);
  }
  expect(configure(["CA"])).toBeNull();
  const selected = brandedProviderOffer.parse(configure([]));
  expect(selected.syncStates).toEqual([]);
  const changed = brandedProviderOffer.parse(configure(["WV"]));
  expect(checkoutOfferKey(selected)).not.toBe(checkoutOfferKey(changed));
  mocks.contact.mockResolvedValue({ ...assessmentContact, state: "Kansas" });
  mocks.getPayment.mockResolvedValue({
    ...payment,
    medication: "branded",
    plan_id: "1",
    checkout_offer: selected,
  });
  mocks.visit.mockImplementation(async (_order, _mode, loadContact) => {
    const { formObj, visitType } = buildBelugaIntake(masterId, await loadContact());
    const hasBookingStep = requiresSyncVisit(formObj.state, { stage: "initial", visitType });
    return { status: "created", hasBookingStep, formLink };
  });
  expect((await intake()).result).toEqual({ state: "sync", url: formLink });
});

it.each(["offers", "monthlyOffers"] as const)(
  "requires verified coverage before a live %s branded quote or payment",
  async (source) => {
    const { checkoutOfferKey, brandedProviderOffer } = await import("./beluga-checkout.server");
    const med = "sema";
    const offerId = source === "monthlyOffers" ? "8b0d8fd1-872b-42bf-ae98-c63557693243" : undefined;
    const data = { med, plan: "1", email, offerId };
    const entry = tphMonthlyOffer("wegovy-injection-0.25")!;
    const selected = brandedProviderOffer.parse({ ...entry, offerId, states: ["FL"] });
    const quoted = {
      amountCents: 34900,
      productName: "Wegovy injection 0.25 mg",
      offerKey: checkoutOfferKey(selected),
    };
    const quote = () => request(() => handlers.getCheckoutQuote_createServerFn_handler({ data }));
    const pay = () =>
      request(() =>
        handlers.startCheckout_createServerFn_handler({
          data: { ...data, review: reviewFor(quoted.amountCents), quotedOffer: quoted.offerKey },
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
    useMockLiveCheckout();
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
        review: reviewFor(quoted.amountCents),
        branded: selected,
      }),
    );
  },
);

it("quotes either monthly variant from the same assessment path and enforces its state and checkout identity", async () => {
  const { checkoutOfferKey, brandedProviderOffer } = await import("./beluga-checkout.server");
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
      offerKey: checkoutOfferKey(terms),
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
            review: reviewFor(34900),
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
            review: reviewFor(35900),
            quotedOffer: quotes[1].offerKey,
          },
        }),
      )
    ).error,
  ).toEqual(new Error("This plan is unavailable in your state."));
  expect(mocks.begin).not.toHaveBeenCalled();
  const accepted = await request(() =>
    handlers.startCheckout_createServerFn_handler({
      data: {
        ...data,
        offerId: secondId,
        review: reviewFor(35900),
        quotedOffer: quotes[1].offerKey,
      },
    }),
  );
  expect(accepted.result).toEqual({ url: "https://checkout.stripe.com/example" });
  expect(mocks.begin).toHaveBeenLastCalledWith(
    { mode: "test" },
    expect.objectContaining({
      review: reviewFor(35900),
      branded: brandedProviderOffer.parse({ ...second, offerId: secondId }),
    }),
  );
});

it("requires a fresh confirmation when a same-price offer changes before payment", async () => {
  const { checkoutOfferKey, brandedProviderOffer } = await import("./beluga-checkout.server");
  const original = brandedProviderOffer.parse({ ...offer, priceId: "wegovy-injection-0.25" });
  const data = {
    med: "sema",
    plan: "1",
    email,
    review: reviewFor(34900),
    quotedOffer: checkoutOfferKey(original),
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
  useMockLiveCheckout();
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

it("offers both steps for sync visits and discloses the booking URL only on an owned click", async () => {
  mocks.visit.mockResolvedValue({ status: "created", hasBookingStep: true, formLink });
  expect((await intake()).result).toEqual({ state: "sync", url: formLink });
  mocks.bookingRows.mockResolvedValue({ data: [syncVisit], error: null });
  mocks.reconcile.mockResolvedValue({ intake: "unknown", booking: "available" });
  const before = (await read()).result;
  expect(before).toMatchObject({ canContinueIntake: true, bookingStatus: "available" });
  expect(JSON.stringify(before)).not.toContain(bookingURL);
  mocks.getProgress.mockResolvedValue({ ...paidProgress, intake_submitted: true });
  expect((await read()).result).toMatchObject({
    canContinueIntake: false,
    bookingStatus: "available",
  });
  mocks.fetch.mockResolvedValueOnce(visitData());
  expect((await book()).result).toEqual({ state: "ready", url: bookingURL });
  expect(mocks.getPayment).toHaveBeenLastCalledWith(orderId, "test", { id: "owner", email });
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

it("rechecks the same appointment on every click without consuming the invitation", async () => {
  mocks.bookingRows.mockResolvedValue({ data: [syncVisit], error: null });
  mocks.fetch
    .mockResolvedValueOnce(visitData())
    .mockResolvedValueOnce(visitData())
    .mockResolvedValueOnce(
      visitData({ triggerEvent: "BOOKING_CREATED", scheduledDate: "2026-12-18T14:00:00.000Z" }),
    )
    .mockResolvedValueOnce(visitData({ triggerEvent: "BOOKING_CANCELLED", videoLink: "private" }));
  for (const expected of [
    { state: "ready", url: bookingURL },
    { state: "ready", url: bookingURL },
    { state: "scheduled" },
    { state: "ready", url: bookingURL },
  ]) {
    expect((await book()).result).toEqual(expected);
  }
  expect(mocks.fetch).toHaveBeenCalledTimes(4);
  for (const [url, init] of mocks.fetch.mock.calls) {
    expect(url).toBe("https://api-staging.belugahealth.com/visit/externalFetch/" + masterId);
    expect(init.method ?? "GET").toBe("GET");
  }
});

it("reopens only the same open visit after a canceled appointment and checks again on every click", async () => {
  const cancellation = { triggerEvent: "BOOKING_CANCELLED" };
  mocks.bookingRows.mockResolvedValue({ data: [syncVisit], error: null });
  mocks.getProgress.mockResolvedValue({ ...paidProgress, intake_submitted: true });
  mocks.reconcile.mockResolvedValue({ intake: "submitted", booking: "cancelled" });
  expect((await read()).result).toMatchObject({
    bookingStatus: "cancelled",
    canContinueIntake: false,
  });
  mocks.fetch
    .mockResolvedValueOnce(visitData(cancellation))
    .mockResolvedValueOnce(
      visitData({ triggerEvent: "BOOKING_CREATED", scheduledDate: "2026-12-19T14:00:00.000Z" }),
    )
    .mockResolvedValueOnce(visitData(cancellation, "closed"))
    .mockImplementationOnce(async () => {
      mocks.getProgress.mockResolvedValue({ ...paidProgress, cancellation_requested: true });
      return visitData(cancellation);
    });
  expect((await book()).result).toEqual({ state: "ready", url: bookingURL });
  expect((await book()).result).toEqual({ state: "scheduled" });
  expect((await book()).result).toBeNull();
  expect((await book()).result).toBeNull();
  expect(mocks.visit).not.toHaveBeenCalled();
  expect(mocks.begin).not.toHaveBeenCalled();
});

it("can recover a confirmed sync calendar after intake without an original URL", async () => {
  mocks.getProgress.mockResolvedValue({ ...paidProgress, intake_submitted: true });
  mocks.bookingRows.mockResolvedValue({ data: [syncVisit], error: null });
  mocks.fetch.mockResolvedValueOnce(visitData());
  expect((await book()).result).toEqual({ state: "ready", url: bookingURL });
});

it("builds a live URL only for a confirmed visit with a matching live lookup", async () => {
  useMockLiveCheckout();
  mocks.bookingRows.mockResolvedValue({
    data: [{ ...syncVisit, environment: "live" }],
    error: null,
  });
  mocks.fetch.mockResolvedValueOnce(visitData());
  expect((await book()).result).toEqual({
    state: "ready",
    url: "https://booking.belugahealth.com?uuid=" + masterId,
  });
  expect(mocks.fetch.mock.calls[0][0]).toBe(
    "https://api.belugahealth.com/visit/externalFetch/" + masterId,
  );
});

it("recovers from a transient lookup failure without returning a link on the failed attempt", async () => {
  mocks.bookingRows.mockResolvedValue({ data: [syncVisit], error: null });
  mocks.fetch.mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce(visitData());
  expect((await book()).result).toBeNull();
  expect((await book()).result).toEqual({ state: "ready", url: bookingURL });
});

it.each([
  undefined,
  {},
  { formObj: {} },
  { formObj: { intakeResults: null } },
  { formObj: { intakeResults: [{}] } },
  { formObj: { intakeResults: [], syncVisitMetaData: null } },
  { formObj: { intakeResults: [], syncVisitMetaData: {} } },
  { formObj: { intakeResults: [], syncVisitMetaData: { triggerEvent: "NO_SHOW" } } },
  { formObj: { intakeResults: null, syncVisitMetaData: { triggerEvent: "BOOKING_CANCELLED" } } },
])("withholds the link for incomplete or malformed readback %o", async (data) => {
  mocks.bookingRows.mockResolvedValue({ data: [syncVisit], error: null });
  mocks.fetch.mockResolvedValueOnce(
    Response.json({ status: 200, masterId, visitStatus: "holding", resolvedStatus: "open", data }),
  );
  expect((await book()).result).toBeNull();
});

it.each([
  ["WV", "weightloss", true],
  ["KS", "weightloss", true],
  ["NM", "weightloss", true],
  ["MS", "weightloss", true],
  ["LA", "weightloss", true],
  ["FL", "weightloss", false],
  ["KS", "weightlossfollowup", false],
  ["LA", "weightlossfollowup", false],
  ["WV", "unknown", false],
  ["NM", undefined, false],
  [undefined, "weightloss", false],
  ["XX", "weightloss", false],
] as const)(
  "rechecks a legacy hint against visit state %s and type %s",
  async (state, visitType, available) => {
    mocks.bookingRows.mockResolvedValue({
      data: [{ ...syncVisit, booking_requirement: "check" }],
      error: null,
    });
    mocks.fetch.mockResolvedValueOnce(
      Response.json({
        status: 200,
        masterId,
        visitStatus: "holding",
        resolvedStatus: "open",
        data: { visitType, formObj: { state, intakeResults: [] } },
      }),
    );
    expect((await book()).result).toEqual(available ? { state: "ready", url: bookingURL } : null);
  },
);

it("withholds the calendar for a follow-up even if an old visit was marked required", async () => {
  mocks.bookingRows.mockResolvedValue({ data: [syncVisit], error: null });
  mocks.fetch.mockResolvedValueOnce(
    Response.json({
      status: 200,
      masterId,
      visitStatus: "holding",
      resolvedStatus: "open",
      data: {
        visitType: "weightlossfollowup",
        formObj: {
          state: "WV",
          intakeResults: [],
          syncVisitMetaData: { triggerEvent: "BOOKING_CANCELLED" },
        },
      },
    }),
  );
  expect((await book()).result).toBeNull();
});

it("never grants access on the state hint alone or a mismatched readback", async () => {
  mocks.bookingRows
    .mockResolvedValueOnce({ data: [{ ...syncVisit, booking_requirement: "check" }], error: null })
    .mockResolvedValue({ data: [syncVisit], error: null });
  mocks.fetch.mockResolvedValueOnce(visitData()).mockResolvedValueOnce(
    Response.json({
      status: 200,
      masterId: "legacyrx_other",
      visitStatus: "holding",
      resolvedStatus: "open",
      data: { formObj: { intakeResults: [] } },
    }),
  );
  expect((await book()).result).toBeNull();
  expect((await book()).result).toBeNull();
});

it("recovers a lost calendar from an actual canceled booking, never from a state hint alone", async () => {
  mocks.bookingRows.mockResolvedValue({
    data: [{ ...syncVisit, booking_requirement: "check" }],
    error: null,
  });
  mocks.fetch
    .mockResolvedValueOnce(visitData())
    .mockResolvedValueOnce(visitData({ triggerEvent: "BOOKING_CANCELLED" }));
  expect((await book()).result).toBeNull();
  expect((await book()).result).toEqual({ state: "ready", url: bookingURL });
});

it("rejects unowned or unpaid bookings before reading visit data", async () => {
  mocks.getPayment.mockRejectedValueOnce(new Error("not owned"));
  expect((await book()).error).toBeTruthy();
  mocks.getPayment.mockResolvedValueOnce({ ...payment, payment_status: "pending" });
  expect((await book()).result).toBeNull();
  expect(mocks.bookingRows).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it("shows a confirmed booking instead of another scheduling action, independently of intake", async () => {
  mocks.reconcile.mockResolvedValue({ intake: "unknown", booking: "scheduled" });
  expect((await read()).result).toMatchObject({
    bookingStatus: "scheduled",
    canContinueIntake: true,
  });
  mocks.getProgress.mockResolvedValue({ ...paidProgress, intake_submitted: true });
  expect((await read()).result).toMatchObject({
    bookingStatus: "scheduled",
    canContinueIntake: false,
  });
});

it.each([
  { cancellation_requested: true },
  { consultation_completed: true },
  { prescription_written: true },
  { full_refund_requested: true },
  { refund_status: "pending" },
  { payment_status: "refunded" },
  { status: "cancelled" },
])("blocks a booking if the order changes during the lookup (%o)", async (update) => {
  mocks.bookingRows.mockResolvedValue({ data: [syncVisit], error: null });
  mocks.fetch.mockImplementationOnce(async () => {
    mocks.getProgress.mockResolvedValue({ ...paidProgress, ...update });
    return visitData();
  });
  expect((await book()).result).toBeNull();
  expect((await read()).result).toMatchObject({ bookingStatus: null });
  expect((await book()).result).toBeNull();
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

it.each(["BOOKING_CREATED", "BOOKING_RESCHEDULED"])(
  "keeps an existing %s private and prevents another appointment",
  async (triggerEvent) => {
    mocks.bookingRows.mockResolvedValue({ data: [syncVisit], error: null });
    mocks.fetch.mockResolvedValueOnce(
      visitData({
        triggerEvent,
        scheduledDate: "2026-12-18T14:00:00.000Z",
        videoLink: "private",
        docEmail: "private",
      }),
    );
    expect((await book()).result).toEqual({ state: "scheduled" });
  },
);

it("does not send patients to a closed or unverifiable calendar", async () => {
  mocks.bookingRows.mockResolvedValue({ data: [syncVisit], error: null });
  mocks.fetch
    .mockResolvedValueOnce(visitData(undefined, "closed"))
    .mockResolvedValueOnce(visitData({ triggerEvent: "unknown" }))
    .mockResolvedValueOnce(
      visitData({ triggerEvent: "BOOKING_CREATED", scheduledDate: "invalid" }),
    );
  expect((await book()).result).toBeNull();
  expect((await book()).result).toBeNull();
  expect((await book()).result).toBeNull();
});

it("does not offer a link for an ordinary visit or another order or environment", async () => {
  expect((await read()).result).toMatchObject({ bookingStatus: null, canContinueIntake: true });
  expect((await book()).result).toBeNull();
  mocks.bookingRows.mockResolvedValue({
    data: [
      { ...syncVisit, master_id: "unrelated" },
      { ...syncVisit, environment: "live" },
      { ...syncVisit, booking_requirement: null },
    ],
    error: null,
  });
  expect((await book()).result).toBeNull();
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it.each(["branded", "sema"] as const)(
  "enforces the paid %s coverage after assessment recovery even when the catalog expands",
  async (med) => {
    const { checkoutOfferKey, brandedProviderOffer } = await import("./beluga-checkout.server");
    const branded = med === "branded";
    const offerId = "809444ac-5671-47dc-9df6-a14ce63eae4d";
    const priceId = "foundayo-tablet-0.8";
    const configure = (states: string[]) =>
      vi.stubEnv(
        "BELUGA_CHECKOUT_CATALOG",
        JSON.stringify({
          mode: "test",
          ...(branded
            ? { monthlyOffers: { [offerId]: { ...offer, med, states, priceId } } }
            : { offers: { sema: { "3": { ...offer, states } } } }),
        }),
      );
    configure(["FL"]);
    const terms = brandedProviderOffer.parse({ ...offer, priceId, offerId, states: ["FL"] });
    const checkout = branded
      ? await request(() =>
          handlers.startCheckout_createServerFn_handler({
            data: {
              med,
              plan: "1",
              email,
              offerId,
              quotedOffer: checkoutOfferKey(terms),
              review: reviewFor(29900),
              states: ["KS"],
            },
          }),
        )
      : await start();
    expect(checkout.result).toEqual({ url: "https://checkout.stripe.com/example" });
    const reservation = mocks.begin.mock.calls[0][1];
    const snapshot = reservation.branded ?? reservation.legacyOffer;
    mocks.getPayment.mockResolvedValue({
      ...payment,
      medication: med,
      plan_id: reservation.plan,
      checkout_offer: snapshot,
    });
    configure(["FL", "KS"]);
    const create = vi.fn();
    mocks.visit.mockImplementation(async (_order, _mode, load) => {
      create(await load());
      return { status: "created", formLink };
    });
    mocks.contact.mockResolvedValueOnce(null);
    expect((await intake()).result).toEqual({ state: "assessment_required", med });
    mocks.contact.mockResolvedValueOnce({ ...assessmentContact, state: "Kansas" });
    expect((await intake()).result).toEqual({ state: "review" });
    expect(create).not.toHaveBeenCalled();
    expect(snapshot.states).toEqual(["FL"]);
    expect((await intake()).result).toEqual({ state: "ready", url: formLink });
    expect(create).toHaveBeenCalledExactlyOnceWith({ ...assessmentContact, ...offer });
  },
);

it("uses only the saved monthly selection after payment, including after assessment recovery", async () => {
  const original = { ...payment, medication: "branded", plan_id: "1" };
  const selected = {
    ...offer,
    priceId: "foundayo-tablet-0.8",
    offerId: "809444ac-5671-47dc-9df6-a14ce63eae4d",
    states: ["FL"],
  };
  mocks.visit.mockImplementation(async (_order, _mode, loadContact) => {
    expect(await loadContact()).toEqual({ ...assessmentContact, ...offer });
    return { status: "created", formLink };
  });
  for (const snapshot of [
    null,
    offer,
    { ...selected, offerId: undefined },
    { ...selected, states: undefined },
    { ...selected, states: [] },
    { ...selected, states: ["ZZ"] },
  ]) {
    mocks.getPayment.mockResolvedValue({ ...original, checkout_offer: snapshot });
    expect((await intake()).result).toEqual({ state: "review" });
  }
  expect(mocks.contact).not.toHaveBeenCalled();
  mocks.getPayment.mockResolvedValue({ ...original, checkout_offer: selected });
  mocks.contact.mockRejectedValueOnce(new Error("expired"));
  expect((await intake()).result).toEqual({ state: "assessment_required", med: "branded" });
  expect((await intake()).result).toEqual({ state: "ready", url: formLink });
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
  mocks.visit.mockImplementationOnce(async (_order, _mode, loadContact) => loadContact());
  expect((await intake()).result).toEqual({ state: "review" });
  mocks.getPayment.mockResolvedValue({
    ...original,
    checkout_offer: { ...branded, states: ["FL"] },
  });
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
  expect(mocks.reconcile).toHaveBeenCalledWith(orderId, "test", true);
});

it.each(["consultation_completed", "prescription_written"])(
  "does not reopen intake after %s without a submission receipt",
  async (milestone) => {
    mocks.getProgress.mockResolvedValue({ ...paidProgress, [milestone]: true });
    expect((await read()).result).toMatchObject({
      intakeSubmitted: false,
      canContinueIntake: false,
      consultationCompleted: milestone === "consultation_completed",
      prescriptionWritten: milestone === "prescription_written",
    });
    expect((await intake()).result).toEqual({ state: "review" });
    expect(mocks.visit).not.toHaveBeenCalled();
  },
);

it("reconciles submission when the owner returns to the paid order", async () => {
  mocks.reconcile.mockResolvedValue({ intake: "submitted", booking: null });
  expect((await read()).result).toMatchObject({
    status: "paid",
    intakeSubmitted: true,
    canContinueIntake: false,
  });
  expect(mocks.reconcile).toHaveBeenCalledWith(orderId, "test", false);
  expect(mocks.visit).not.toHaveBeenCalled();
  expect(mocks.contact).not.toHaveBeenCalled();
});

it.each(["unknown", "retry_exhausted", "review"])(
  "honors FORM_SUBMITTED received while reconciliation returns %s",
  async (outcome) => {
    mocks.reconcile.mockImplementationOnce(async () => {
      mocks.getProgress.mockResolvedValue({ ...paidProgress, intake_submitted: true });
      return { intake: outcome, booking: null };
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
      return { intake: "retry_exhausted", booking: "available" };
    });
    expect((await read()).result).toMatchObject({
      ...expected,
      intakeNeedsReview: false,
      canContinueIntake: false,
      bookingStatus: null,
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

it("withholds booking and intake actions when creation cannot be retried", async () => {
  mocks.reconcile.mockResolvedValueOnce({ intake: "retry_exhausted", booking: "available" });
  expect((await read()).result).toMatchObject({
    status: "paid",
    intakeNeedsReview: true,
    canContinueIntake: false,
    bookingStatus: null,
  });
  mocks.visit.mockResolvedValueOnce({ status: "retry_exhausted", formLink: null });
  expect((await intake()).result).toEqual({ state: "retry_exhausted" });
});

it("hides the form action for a closed visit without claiming the form was submitted", async () => {
  mocks.reconcile.mockResolvedValueOnce({ intake: "review", booking: null });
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
