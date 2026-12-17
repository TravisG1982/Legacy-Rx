import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

const { rpc, insert, from, stripeConnection, createRefund } = vi.hoisted(() => ({
  rpc: vi.fn(),
  insert: vi.fn(),
  from: vi.fn(),
  stripeConnection: vi.fn(),
  createRefund: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc, from },
}));
vi.mock("@/features/checkout/stripe-checkout-config.server", () => ({
  stripeWebhookConnection: stripeConnection,
}));
import { Route } from "./beluga";
import {
  MAX_BELUGA_BODY_BYTES,
  reserveBelugaVisit,
} from "@/integrations/beluga/beluga-webhook.server";
import { refundReferredBelugaVisit } from "@/features/checkout/beluga-referred-refund.server";

const handler = (
  Route.options.server!.handlers as {
    ANY: (args: { request: Request }) => Promise<Response>;
  }
).ANY;
const SECRET = "synthetic_" + "a".repeat(40);
const WRONG_SECRET = "other_" + "b".repeat(40);
const base = { masterId: "legacyrx_synthetic", event: "FORM_SUBMITTED" };
const booking = {
  masterId: base.masterId,
  event: "BOOKING_CREATED",
  scheduledDate: "2026-12-18T14:00:00Z",
  docName: "Synthetic Provider",
  location: "https://example.test/private-meeting",
};
const shipment = { masterId: base.masterId, orderId: "vendor_order_123" };
const shipped = {
  ...shipment,
  event: "PHARMACY_ORDER_SHIPPED",
  info: { carrier: "Synthetic carrier", tracking: "tracking_123" },
};
const delivered = {
  ...shipment,
  event: "PACKAGE_DELIVERED",
  info: {
    ...shipped.info,
    trackerStatus: "delivered",
    trackerId: "tracker_123",
    trackingUrl: "https://example.test/tracking/123",
    deliveredDate: "2026-12-16T13:00:00Z",
  },
};
const rx = {
  masterId: base.masterId,
  event: "RX_WRITTEN",
  docName: "Synthetic Doctor",
  medsPrescribed: [
    {
      name: "Synthetic",
      strength: "test",
      refills: "0",
      quantity: "1",
      medId: "synthetic",
      rxId: "N/A",
      pharmacyNotes: "",
    },
  ],
};
function request(
  payload: unknown = base,
  options: { method?: string; secret?: string; headers?: HeadersInit; raw?: string } = {},
) {
  const method = options.method ?? "POST";
  return new Request("https://example.test/api/public/webhooks/beluga", {
    method,
    headers: {
      authorization: `Bearer ${options.secret ?? SECRET}`,
      "content-type": "application/json",
      ...options.headers,
    },
    ...(method === "GET" || method === "HEAD"
      ? {}
      : { body: options.raw ?? JSON.stringify(payload) }),
  });
}
const send = (req: Request) => handler({ request: req });

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: "stored", error: null });
  insert.mockReset().mockResolvedValue({ error: null });
  from.mockReset().mockReturnValue({ insert });
  stripeConnection.mockReset();
  createRefund.mockReset();
  vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
  vi.stubEnv("BELUGA_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Beluga receiver", () => {
  it.each([
    base,
    { ...base, event: "CONSULT_CANCELED" },
    rx,
    { ...base, event: "CONSULT_CONCLUDED", visitOutcome: "prescribed" },
    { ...shipment, event: "PHARMACY_ORDER_IN_FULFILLMENT" },
    shipped,
    { ...shipment, event: "PHARMACY_ORDER_DELIVERED" },
    { ...shipment, event: "PACKAGE_IN_TRANSIT", info: { trackerId: "tracker_123" } },
    { ...shipment, event: "PACKAGE_OUT_FOR_DELIVERY" },
    delivered,
    { ...shipment, event: "PACKAGE_DELIVERY_FAILED", info: { trackerStatus: "failed" } },
  ])("durably receives the documented payload $event", async (payload) => {
    const response = await send(request(payload));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(rpc).toHaveBeenCalledWith("receive_beluga_webhook", {
      p_environment: "test",
      p_payload: payload,
      p_fingerprint: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
    });
  });

  it.each([
    booking,
    { ...booking, event: "BOOKING_RESCHEDULED", scheduledDate: "2026-12-18T10:00:00-05:00" },
    { ...base, event: "BOOKING_CANCELLED" },
    { ...base, event: "NO_SHOW" },
  ])("accepts $event as a private visit receipt only", async (payload) => {
    const { masterId, event } = payload;
    const body = { ...payload, environment: "live", videoLink: "private", patient: "private" };
    expect((await send(request(body, { secret: WRONG_SECRET }))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
    const response = await send(request(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("receive_beluga_webhook", {
      p_environment: "test",
      p_payload: { masterId, event },
      p_fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(from).not.toHaveBeenCalled();
    expect(stripeConnection).not.toHaveBeenCalled();
    expect(createRefund).not.toHaveBeenCalled();
  });

  it("recognizes the same slot across time zones and distinguishes later reschedules", async () => {
    const rescheduled = { ...booking, event: "BOOKING_RESCHEDULED" };
    for (const body of [
      booking,
      rescheduled,
      { ...rescheduled, scheduledDate: "2026-12-19T14:00:00Z" },
      { ...rescheduled, scheduledDate: "2026-12-18T09:00:00-05:00", location: "rotated" },
    ]) {
      expect((await send(request(body))).status).toBe(200);
    }
    const [created, first, second, lateRepeat] = rpc.mock.calls.map(([, p]) => p.p_fingerprint);
    expect(new Set([created, first, second]).size).toBe(3);
    expect(lateRepeat).toBe(first);
  });

  it("keys the appointment fingerprint without changing the stored receipt on secret rotation", async () => {
    for (const secret of [SECRET, WRONG_SECRET]) {
      vi.stubEnv("BELUGA_WEBHOOK_SECRET", secret);
      expect((await send(request(booking, { secret }))).status).toBe(200);
    }
    const [before, after] = rpc.mock.calls.map(([, params]) => params);
    expect(before.p_payload).toEqual(after.p_payload);
    expect(before.p_fingerprint).not.toBe(after.p_fingerprint);
  });

  it.each(["test", "live"])(
    "uses the same secret and explicit %s mode, never payload mode/environment",
    async (mode) => {
      vi.stubEnv("BELUGA_WEBHOOK_MODE", mode);
      const other = mode === "test" ? "live" : "test";
      const response = await send(request({ ...base, mode: other, environment: other }));
      expect(response.status).toBe(200);
      expect(rpc).toHaveBeenCalledWith("receive_beluga_webhook", {
        p_environment: mode,
        p_payload: base,
        p_fingerprint: createHash("sha256").update(JSON.stringify(base)).digest("hex"),
      });
    },
  );

  it("does not read or store an unauthorized body", async () => {
    for (const authorization of ["", `Basic ${SECRET}`, "Bearer wrong", `Bearer ${WRONG_SECRET}`]) {
      const req = request(base, { headers: { authorization } });
      const getReader = vi.spyOn(req.body!, "getReader");
      const response = await send(req);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "Unauthorized" });
      expect(getReader).not.toHaveBeenCalled();
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "false", "TRUE", "1"])(
    "stays disabled unless the enable switch is exactly true (%s)",
    async (value) => {
      vi.stubEnv("BELUGA_WEBHOOK_ENABLED", value);
      const req = request();
      const getReader = vi.spyOn(req.body!, "getReader");
      const response = await send(req);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "Webhook temporarily unavailable" });
      expect(getReader).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, "", "prod", "TEST", "live "])(
    "fails closed for missing or invalid mode (%s)",
    async (value) => {
      vi.stubEnv("BELUGA_WEBHOOK_MODE", value);
      const req = request();
      const getReader = vi.spyOn(req.body!, "getReader");
      expect((await send(req)).status).toBe(503);
      expect(getReader).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, "", "short", " ".repeat(40), "x".repeat(257)])(
    "fails closed for a missing or invalid shared secret (%s)",
    async (value) => {
      vi.stubEnv("BELUGA_WEBHOOK_SECRET", value);
      expect((await send(request())).status).toBe(503);
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("does not enable reception through the removed per-environment variables", async () => {
    vi.stubEnv("BELUGA_WEBHOOK_ENABLED", undefined);
    vi.stubEnv("BELUGA_WEBHOOK_SECRET", undefined);
    vi.stubEnv("BELUGA_WEBHOOK_MODE", undefined);
    vi.stubEnv("BELUGA_WEBHOOK_TEST_ENABLED", "true");
    vi.stubEnv("BELUGA_WEBHOOK_TEST_SECRET", SECRET);
    vi.stubEnv("BELUGA_WEBHOOK_LIVE_ENABLED", "true");
    vi.stubEnv("BELUGA_WEBHOOK_LIVE_SECRET", SECRET);
    expect((await send(request())).status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"])(
    "rejects %s with Allow: POST",
    async (method) => {
      const response = await send(request(base, { method }));
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("distinguishes content type, JSON and schema errors", async () => {
    expect((await send(request(base, { headers: { "content-type": "text/plain" } }))).status).toBe(
      415,
    );
    expect((await send(request(base, { headers: { "content-encoding": "gzip" } }))).status).toBe(
      415,
    );
    expect((await send(request(base, { raw: "{" }))).status).toBe(400);
    for (const payload of [
      null,
      [],
      {},
      { ...base, masterId: "" },
      { ...base, event: "unknown" },
      { ...base, event: "BOOKING_CANCELED" },
      { ...base, event: "NO_SHOW", masterId: "invalid id" },
      { ...booking, scheduledDate: undefined },
      { ...booking, scheduledDate: "2026-12-18T14:00:00" },
      { ...booking, scheduledDate: "2026-12-18T14:00:00+99:99" },
      { ...booking, scheduledDate: "2026-02-31T14:00:00Z" },
      { ...booking, event: "BOOKING_RESCHEDULED", docName: null },
      { ...booking, location: undefined },
      { ...base, event: "CONSULT_CONCLUDED", visitOutcome: "permanent_denial" },
      { ...rx, docName: undefined },
      { ...rx, medsPrescribed: [{ medId: "missing_fields" }] },
      { ...shipped, orderId: undefined },
      { ...shipped, orderId: " \t" },
      { ...delivered, orderId: 123 },
      { ...delivered, info: [] },
      { ...shipped, info: { tracking: 123 } },
    ]) {
      expect((await send(request(payload))).status).toBe(422);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("bounds actual streamed bytes even without or with an understated Content-Length", async () => {
    const raw = " ".repeat(MAX_BELUGA_BODY_BYTES + 1);
    const variations: HeadersInit[] = [{}, { "content-length": "1" }];
    for (const headers of variations) {
      expect((await send(request(base, { raw, headers }))).status).toBe(413);
    }
    expect(
      (
        await send(
          request(base, { headers: { "content-length": String(MAX_BELUGA_BODY_BYTES + 1) } }),
        )
      ).status,
    ).toBe(413);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("strips unknown fields and gives reordered JSON the same fingerprint", async () => {
    await send(
      request({
        event: base.event,
        masterId: base.masterId,
        unknown: "do not retain",
        eventId: "unagreed",
        environment: "live",
      }),
    );
    await send(request(base));
    expect(rpc.mock.calls[0][1]).toEqual(rpc.mock.calls[1][1]);
  });

  it("retains only documented tracking fields and ignores caller-supplied mode and identity", async () => {
    await send(
      request({
        info: { address: "synthetic private detail", ...delivered.info },
        eventId: "unagreed-id",
        event: delivered.event,
        orderId: delivered.orderId,
        masterId: delivered.masterId,
        environment: "live",
      }),
    );
    await send(request(delivered));
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[0][1]).toEqual(rpc.mock.calls[1][1]);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_environment: "test", p_payload: delivered });
  });

  it("rejects invalid UTF-8, empty bodies and oversized multibyte content", async () => {
    const headers = { authorization: `Bearer ${SECRET}`, "content-type": "application/json" };
    const invalid = new Request("https://example.test/api/public/webhooks/beluga", {
      method: "POST",
      headers,
      body: new Uint8Array([0xff]),
    });
    expect((await send(invalid)).status).toBe(400);
    const empty = new Request("https://example.test/api/public/webhooks/beluga", {
      method: "POST",
      headers,
    });
    expect((await send(empty)).status).toBe(400);
    expect(
      (await send(request(base, { raw: "é".repeat(MAX_BELUGA_BODY_BYTES / 2 + 1) }))).status,
    ).toBe(413);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("keeps acknowledging separately stored possible repeats without claiming deduplication", async () => {
    rpc.mockResolvedValue({ data: "possible_duplicate", error: null });
    expect(await (await send(request())).json()).toEqual({ received: true });
  });

  it("returns 200 only after the storage operation completes", async () => {
    let finish!: (value: unknown) => void;
    rpc.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    let completed = false;
    const pending = send(request()).then((r) => {
      completed = true;
      return r;
    });
    await vi.waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(completed).toBe(false);
    finish({ data: "stored", error: null });
    expect((await pending).status).toBe(200);
  });

  it("handles unknown visits and storage failures without exposing or logging details", async () => {
    rpc.mockResolvedValueOnce({ data: "visit_unavailable", error: null });
    const response = await send(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Visit not available" });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const marker = "synthetic medical and credential details";
    rpc.mockResolvedValueOnce({ data: null, error: { message: marker } });
    expect(await (await send(request())).json()).toEqual({
      error: "Webhook temporarily unavailable",
    });
    rpc.mockRejectedValueOnce(new Error(marker));
    expect((await send(request())).status).toBe(503);
    rpc.mockResolvedValueOnce({ data: "unexpected", error: null });
    expect((await send(request())).status).toBe(503);
    expect(logged).not.toHaveBeenCalled();
  });

  it("sanitizes unexpected failures", async () => {
    const req = request();
    const get = req.headers.get.bind(req.headers);
    vi.spyOn(req.headers, "get").mockImplementation((key) => {
      if (key === "authorization") throw new Error("private details");
      return get(key);
    });
    const response = await send(req);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});

describe("referral receipts and the disconnected refund operation", () => {
  const orderId = "39bbd423-8f6e-415a-9b37-b6dbad575ad0";
  const accountId = "acct_synthetic";
  const referred = { ...base, event: "CONSULT_CONCLUDED", visitOutcome: "referred" };
  const refund = {
    id: "re_synthetic",
    amount: 19900,
    currency: "usd",
    status: "succeeded",
    payment_intent: "pi_synthetic",
    metadata: { order_id: orderId, flow: "legacyrx_order_checkout" },
  };

  function setupPaidVisit(mode: "test" | "live" = "test") {
    const account = {
      mode,
      accountId: vi.fn().mockResolvedValue(accountId),
      stripe: { refunds: { create: createRefund } },
    };
    stripeConnection.mockReturnValue(account);
    createRefund.mockResolvedValue(refund);

    const visit = { order_id: orderId as string | null, creation_status: "created" };
    const payment = {
      order_id: orderId,
      payment_status: "paid",
      refund_requested_at: null as string | null,
      refund_status: null as string | null,
      refund_id: null,
      amount_cents: refund.amount,
      orders: { stripe_payment_intent_id: refund.payment_intent },
    };
    const visitQuery = {
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: visit, error: null }),
    };
    const eventQuery = {
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const paymentQuery = {
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: payment, error: null }),
    };
    const queries = {
      beluga_visits: visitQuery,
      beluga_webhook_events: eventQuery,
      stripe_order_checkout: paymentQuery,
    };
    from.mockImplementation((table: keyof typeof queries) => queries[table]);
    let receipts = 0;
    rpc.mockImplementation((name: string) => {
      if (name === "receive_beluga_webhook")
        return { data: receipts++ === 0 ? "stored" : "possible_duplicate", error: null };
      if (name === "claim_stripe_order_refund") {
        payment.refund_requested_at ??= new Date().toISOString();
        return { error: null };
      }
      if (name === "save_stripe_order_refund") {
        payment.payment_status = "refunded";
        payment.refund_status = "succeeded";
        return { error: null };
      }
      throw new Error("Unexpected RPC");
    });
    return { account, visit, payment, visitQuery, paymentQuery, eventQuery };
  }

  it("does not start a refund when the referral receipt cannot be stored", async () => {
    setupPaidVisit();
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Synthetic storage failure" } });
    expect((await send(request(referred))).status).toBe(503);
    expect(from).not.toHaveBeenCalled();
    expect(createRefund).not.toHaveBeenCalled();
  });

  it.each(["test", "live"] as const)(
    "stores and acknowledges referred events and repeats without initiating Stripe refunds in %s",
    async (mode) => {
      setupPaidVisit(mode);
      vi.stubEnv("BELUGA_WEBHOOK_MODE", mode);
      for (const _ of [1, 2]) {
        const response = await send(request(referred));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ received: true });
      }
      expect(rpc.mock.calls.map(([name]) => name)).toEqual([
        "receive_beluga_webhook",
        "receive_beluga_webhook",
      ]);
      expect(rpc).toHaveBeenCalledWith(
        "receive_beluga_webhook",
        expect.objectContaining({ p_environment: mode, p_payload: referred }),
      );
      expect(from).not.toHaveBeenCalled();
      expect(stripeConnection).not.toHaveBeenCalled();
      expect(createRefund).not.toHaveBeenCalled();
    },
  );

  const runRefundPrototype = () => refundReferredBelugaVisit(referred.masterId, "test");

  it("still supports one full refund for a paid visit when called explicitly", async () => {
    const { visitQuery, paymentQuery } = setupPaidVisit();
    await runRefundPrototype();
    await runRefundPrototype();
    expect(visitQuery.eq).toHaveBeenCalledWith("master_id", referred.masterId);
    expect(visitQuery.eq).toHaveBeenCalledWith("environment", "test");
    expect(paymentQuery.eq).toHaveBeenCalledWith("order_id", orderId);
    expect(paymentQuery.eq).toHaveBeenCalledWith("payment_mode", "test");
    expect(createRefund).toHaveBeenCalledExactlyOnceWith(
      {
        payment_intent: refund.payment_intent,
        amount: refund.amount,
        metadata: refund.metadata,
      },
      { idempotencyKey: "legacyrx-order-refund:" + orderId },
    );
    expect(rpc).toHaveBeenCalledWith(
      "save_stripe_order_refund",
      expect.objectContaining({
        p_order_id: orderId,
        p_mode: "test",
        p_refund_status: "succeeded",
      }),
    );
  });

  it("retries a lost Stripe response with the same Stripe request", async () => {
    setupPaidVisit();
    createRefund.mockRejectedValueOnce(
      new Error("Synthetic timeout after Stripe accepted the refund"),
    );
    await expect(runRefundPrototype()).rejects.toThrow("Synthetic timeout");
    await runRefundPrototype();
    expect(createRefund).toHaveBeenCalledTimes(2);
    expect(createRefund.mock.calls[0]).toEqual(createRefund.mock.calls[1]);
  });

  it("shares one refund idempotency key across concurrent identical calls", async () => {
    setupPaidVisit();
    let finish!: (value: typeof refund) => void;
    const providerResult = new Promise<typeof refund>((resolve) => {
      finish = resolve;
    });
    createRefund.mockReturnValue(providerResult);
    const requests = Promise.all([runRefundPrototype(), runRefundPrototype()]);
    try {
      await vi.waitFor(() => expect(createRefund).toHaveBeenCalledTimes(2));
      expect(createRefund.mock.calls[0]).toEqual(createRefund.mock.calls[1]);
    } finally {
      finish(refund);
      await requests;
    }
  });

  it("keeps cancellation and other outcomes receipt-only and rejects an unauthorized referral", async () => {
    setupPaidVisit();
    expect((await send(request({ ...base, event: "CONSULT_CANCELED" }))).status).toBe(200);
    expect((await send(request({ ...referred, visitOutcome: "prescribed" }))).status).toBe(200);
    expect((await send(request(referred, { secret: WRONG_SECRET }))).status).toBe(401);
    expect(from).not.toHaveBeenCalled();
    expect(createRefund).not.toHaveBeenCalled();
  });

  it("skips unlinked visits and recorded contradictory outcomes", async () => {
    const { visit, eventQuery } = setupPaidVisit();
    visit.order_id = null;
    await runRefundPrototype();
    visit.order_id = orderId;
    eventQuery.limit.mockResolvedValue({ data: [{ id: "synthetic-prescription" }], error: null });
    await runRefundPrototype();
    expect(stripeConnection).not.toHaveBeenCalled();
  });

  it("rejects an unconfirmed payment or a Stripe mode mismatch", async () => {
    const { account, payment } = setupPaidVisit();
    payment.payment_status = "pending";
    await expect(runRefundPrototype()).rejects.toThrow("The Stripe payment is unconfirmed.");
    payment.payment_status = "paid";
    stripeConnection.mockReturnValue({ ...account, mode: "live" });
    await expect(runRefundPrototype()).rejects.toThrow("Stripe is unavailable");
    expect(account.accountId).not.toHaveBeenCalled();
    expect(createRefund).not.toHaveBeenCalled();
  });
});

describe("internal visit reservation", () => {
  it("generates an opaque id and stores correlation before any external API request", async () => {
    const id = await reserveBelugaVisit({ environment: "test", testReference: "synthetic_qa_1" });
    expect(id).toMatch(/^legacyrx_[a-f0-9-]{36}$/);
    expect(insert).toHaveBeenCalledWith({
      master_id: id,
      environment: "test",
      order_id: null,
      test_reference: "synthetic_qa_1",
    });
  });
  it("requires a real local order reference for live reservations and hides database errors", async () => {
    await expect(reserveBelugaVisit({ environment: "live", testReference: "qa" })).rejects.toThrow(
      "Invalid Beluga visit reservation.",
    );
    expect(insert).not.toHaveBeenCalled();
    insert.mockResolvedValueOnce({ error: { message: "private details" } });
    await expect(reserveBelugaVisit({ environment: "test", testReference: "qa" })).rejects.toThrow(
      "Beluga visit reservation unavailable.",
    );
  });
});
