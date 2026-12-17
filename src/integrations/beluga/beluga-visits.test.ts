import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/integrations/supabase/types";
import { belugaVisitClient, buildBelugaIntake, type BelugaIntake } from "./beluga-api.server";
import { continueBelugaOrderVisit, reconcileBelugaOrderVisit } from "./beluga-visits.server";
import { hostedBelugaBookingLink } from "./beluga-links.server";
import { requiresSyncVisit } from "./beluga-booking.server";
import { belugaStateCodes } from "@/features/catalog/beluga-states";

type Row = Database["public"]["Tables"]["beluga_visits"]["Row"];
const { rows, refuseResultWrite, fetchMock } = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  refuseResultWrite: { value: false },
  fetchMock: vi.fn<typeof fetch>(),
}));

vi.mock("@/integrations/supabase/client.server.ts", () => ({
  supabaseAdmin: {
    from(table: string) {
      if (table !== "beluga_visits") throw new Error("Unexpected table");
      const filters: [keyof Row, unknown][] = [];
      let patch: Partial<Row> | undefined;
      const query = {
        select: () => query,
        eq(key: keyof Row, value: unknown) {
          filters.push([key, value]);
          return query;
        },
        is(key: keyof Row, value: null) {
          filters.push([key, value]);
          return query;
        },
        update(value: Partial<Row>) {
          patch = value;
          return query;
        },
        async maybeSingle() {
          const row = [...rows.values()].find((r) =>
            filters.every(([key, value]) => r[key] === value),
          );
          if (!row) return { data: null, error: null };
          if (patch?.creation_status === "created" && refuseResultWrite.value) {
            return { data: null, error: new Error("synthetic storage failure") };
          }
          const result = { ...row, ...patch };
          if (patch) rows.set(row.master_id, result);
          return { data: result, error: null };
        },
        async insert(
          value: Pick<Row, "master_id" | "environment" | "order_id" | "test_reference">,
        ) {
          if (rows.has(value.master_id)) {
            return { error: new Error("duplicate masterId") };
          }
          rows.set(value.master_id, {
            ...value,
            creation_status: "pending",
            creation_attempted_at: null,
            creation_error_code: null,
            creation_retry_attempted: false,
            intake_confirmed_at: null,
            beluga_created_at: null,
            form_link: null,
            booking_requirement: null,
            created_at: new Date().toISOString(),
          });
          return { error: null };
        },
      };
      return query;
    },
  },
}));

const orderId = "c00743ce-9398-4ff7-9aea-6634228923c4";
const id = `legacyrx_${orderId}`;
const recoveredLink = `https://legacyrxweightlossstaging.belugahealth.com/?visit=${id}`;
const link = `${recoveredLink}&source=synthetic`;
const bookingLink = `https://bookingstaging.belugahealth.com?uuid=${id}`;
const syncCreated = (scheduleLink: unknown = bookingLink, formLink: string | null = link) =>
  Response.json({ status: 200, data: { masterId: id, formLink, scheduleLink } });
const syntheticAnswers = [{ question: "Test question", answer: "discard" }];
const input: BelugaIntake = {
  firstName: "Synthetic",
  lastName: "Tester",
  email: "synthetic@example.test",
  phone: "(202) 555-0101",
  state: "Florida",
  dateOfBirth: "2000-02-29",
  pharmacyId: "synthetic",
  patientPreference: [
    { name: "Synthetic", strength: "synthetic", quantity: "1", refills: "0", medId: "synthetic" },
  ],
};
const created = (masterId = id, formLink = link) =>
  Response.json({ status: 200, data: { masterId, formLink } });
const found = (
  answers: unknown = [],
  visitStatus = "holding",
  masterId = id,
  resolvedStatus: "open" | "closed" | null = "open",
) =>
  Response.json({
    status: 200,
    masterId,
    visitStatus,
    resolvedStatus: resolvedStatus ?? undefined,
    data: { formObj: { intakeResults: answers, privateAnswer: "discard" } },
  });
const missing = () => Response.json({ status: 400, error: "Visit not found" });
const open = (data = input) => continueBelugaOrderVisit(orderId, "test", async () => data);
const openSync = () => open({ ...input, state: "Kansas" });
const readIntake = async (environment: "test" | "live" = "test") =>
  (await reconcileBelugaOrderVisit(orderId, environment, false)).intake;

function expireAttempt() {
  rows.get(id)!.creation_attempted_at = new Date(Date.now() - 45_000).toISOString();
}

beforeEach(() => {
  rows.clear();
  rows.set(id, {
    master_id: id,
    environment: "test",
    creation_status: "pending",
    creation_attempted_at: null,
    creation_error_code: null,
    creation_retry_attempted: false,
    intake_confirmed_at: null,
    form_link: null,
    booking_requirement: null,
    order_id: orderId,
    test_reference: null,
    beluga_created_at: null,
    created_at: new Date().toISOString(),
  });
  refuseResultWrite.value = false;
  vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic-test-key");
  vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Beluga outbound workflow", () => {
  it("distinguishes initial visit types and excludes follow-ups in all 50 states and DC", () => {
    for (const code of Object.values(belugaStateCodes)) {
      const initial = (visitType: string) =>
        requiresSyncVisit(code, { stage: "initial", visitType });
      expect(initial("weightloss")).toBe(["WV", "KS", "NM", "MS", "LA"].includes(code));
      expect(initial("other")).toBe(["WV", "KS", "NM"].includes(code));
      expect(requiresSyncVisit(code, { stage: "followup" })).toBe(false);
    }
  });

  it("maps the assessment DOB and actual state, and stores the validated form link", async () => {
    fetchMock.mockImplementationOnce(async () => {
      expect(rows.get(id)?.creation_status).toBe("uncertain");
      expect(rows.get(id)?.creation_attempted_at).toBeTruthy();
      return created();
    });
    await expect(open()).resolves.toEqual({
      masterId: id,
      status: "created",
      formLink: link,
      intakeSubmitted: false,
      hasBookingStep: false,
    });
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api-staging.belugahealth.com/visit/createInitialIntake");
    expect(request?.headers).toMatchObject({ Authorization: "Bearer synthetic-test-key" });
    const body = JSON.parse(String(request?.body));
    expect(body.formObj).toMatchObject({
      dob: "02/29/2000",
      state: "FL",
      phone: "2025550101",
      address: "placeholder",
      city: "placeholder",
      zip: "11111",
    });
    expect(body.formObj).not.toHaveProperty("sex");
    expect(body.formObj.patientPreference[0]).not.toHaveProperty("daysSupply");
    expect(rows.get(id)?.form_link).toBe(link);
    expect(rows.get(id)?.beluga_created_at).toBeTruthy();
    expect(rows.get(id)?.creation_error_code).toBeNull();
    fetchMock.mockResolvedValueOnce(found());
    await expect(open()).resolves.toMatchObject({ formLink: link });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid DOB or state before sending a request", async () => {
    await expect(open({ ...input, dateOfBirth: "2020-01-01" })).rejects.toThrow("Invalid");
    expect(() => buildBelugaIntake(id, { ...input, state: "__proto__" })).toThrow("Invalid");
    expect(rows.get(id)?.creation_status).toBe("pending");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the returned sync link available after the patient submits the questionnaire", async () => {
    fetchMock.mockResolvedValueOnce(syncCreated()).mockResolvedValueOnce(found(syntheticAnswers));
    await expect(openSync()).resolves.toMatchObject({ hasBookingStep: true, formLink: link });
    expect(rows.get(id)).toMatchObject({
      booking_requirement: "required",
      form_link: link,
    });
    await expect(openSync()).resolves.toMatchObject({
      hasBookingStep: true,
      formLink: null,
      intakeSubmitted: true,
    });
    expect(rows.get(id)).toMatchObject({ booking_requirement: "required", form_link: null });
  });

  it("keeps the booking link when only intake needs to be recovered", async () => {
    fetchMock.mockResolvedValueOnce(syncCreated(bookingLink, null)).mockResolvedValueOnce(found());
    await expect(openSync()).resolves.toMatchObject({
      hasBookingStep: true,
      formLink: recoveredLink,
    });
    expect(rows.get(id)?.booking_requirement).toBe("required");
  });

  it("reads booking and intake together and checks the appointment even after intake", async () => {
    fetchMock
      .mockResolvedValueOnce(syncCreated())
      .mockResolvedValueOnce(found())
      .mockResolvedValueOnce(
        Response.json({
          status: 200,
          masterId: id,
          visitStatus: "holding",
          resolvedStatus: "open",
          data: {
            formObj: {
              intakeResults: syntheticAnswers,
              syncVisitMetaData: {
                triggerEvent: "BOOKING_CREATED",
                scheduledDate: "2026-12-18T14:00:00.000Z",
                videoLink: "private",
              },
            },
          },
        }),
      );
    await openSync();
    await expect(reconcileBelugaOrderVisit(orderId, "test", false)).resolves.toEqual({
      intake: "unknown",
      booking: "available",
    });
    await expect(reconcileBelugaOrderVisit(orderId, "test", true)).resolves.toEqual({
      intake: "submitted",
      booking: "scheduled",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(rows.get(id))).not.toContain("private");
    fetchMock.mockResolvedValueOnce(
      Response.json({
        status: 200,
        masterId: id,
        visitStatus: "holding",
        resolvedStatus: "open",
        data: {
          formObj: {
            intakeResults: syntheticAnswers,
            syncVisitMetaData: { triggerEvent: "BOOKING_CANCELLED" },
          },
        },
      }),
    );
    expect((await reconcileBelugaOrderVisit(orderId, "test", true)).booking).toBe("cancelled");
  });

  it("can reopen an unbooked calendar without storing URLs, meeting data or a click flag", async () => {
    fetchMock
      .mockResolvedValueOnce(syncCreated())
      .mockResolvedValueOnce(found())
      .mockResolvedValueOnce(found());
    await openSync();
    const before = rows.get(id);
    const checks = await Promise.all(
      [false, true].map((submitted) => reconcileBelugaOrderVisit(orderId, "test", submitted)),
    );
    expect(checks.map((s) => s.booking)).toEqual(["available", "available"]);
    expect(rows.get(id)).toEqual(before);
    expect(JSON.stringify(before)).not.toContain(bookingLink);
  });

  it("uses only the environment-specific calendar template for the original visit", () => {
    expect(hostedBelugaBookingLink("test", id)).toBe(bookingLink);
    expect(hostedBelugaBookingLink("live", id)).toBe("https://booking.belugahealth.com?uuid=" + id);
  });

  it.each(["West Virginia", "Kansas", "New Mexico", "Louisiana", "Mississippi"])(
    "recovers the initial weight-loss calendar after a timeout without a second visit in %s",
    async (state) => {
      fetchMock
        .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
        .mockResolvedValueOnce(found())
        .mockResolvedValueOnce(found(syntheticAnswers))
        .mockResolvedValueOnce(found(syntheticAnswers));
      const visit = await open({ ...input, state });
      expect(visit).toMatchObject({
        status: "created",
        formLink: recoveredLink,
        hasBookingStep: true,
      });
      expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).not.toHaveProperty("syncStates");
      expect(rows.get(id)?.booking_requirement).toBe("required");
      for (const submitted of [false, true]) {
        expect(await reconcileBelugaOrderVisit(orderId, "test", submitted)).toEqual({
          intake: "submitted",
          booking: "available",
        });
      }
      expect(rows.get(id)?.form_link).toBeNull();
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    },
  );

  it("recovers the calendar if the submission webhook beat a lost create response", async () => {
    fetchMock
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(found(syntheticAnswers));
    await expect(openSync()).rejects.toThrow();
    expect(rows.get(id)?.creation_status).toBe("uncertain");
    expect(await reconcileBelugaOrderVisit(orderId, "test", true)).toEqual({
      intake: "submitted",
      booking: "available",
    });
  });

  it("does not turn an async state into a sync visit even with an unexpected calendar URL", async () => {
    fetchMock.mockResolvedValueOnce(syncCreated());
    expect(await open()).toMatchObject({
      hasBookingStep: false,
    });
    expect(await reconcileBelugaOrderVisit(orderId, "test", true)).toEqual({
      intake: "submitted",
      booking: null,
    });
  });

  it("reconciles an earlier check hint without storing the patient's state or answers", async () => {
    Object.assign(rows.get(id)!, { creation_status: "created", booking_requirement: "check" });
    fetchMock.mockResolvedValueOnce(found(syntheticAnswers)).mockResolvedValueOnce(
      Response.json({
        status: 200,
        masterId: id,
        visitStatus: "holding",
        resolvedStatus: "open",
        data: {
          visitType: "weightloss",
          formObj: { state: "MS", intakeResults: syntheticAnswers },
        },
      }),
    );
    const read = () => reconcileBelugaOrderVisit(orderId, "test", true);
    expect((await read()).booking).toBe("missing_link");
    expect(await read()).toEqual({ intake: "submitted", booking: "available" });
    expect(JSON.stringify(rows.get(id))).not.toMatch(/"MS"|discard/);
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(
      true,
    );
  });

  it("opens the form directly when a legacy hint resolves to an async visit", async () => {
    Object.assign(rows.get(id)!, { creation_status: "created", booking_requirement: "check" });
    fetchMock.mockImplementation(async () =>
      Response.json({
        status: 200,
        masterId: id,
        visitStatus: "holding",
        resolvedStatus: "open",
        data: { visitType: "weightloss", formObj: { state: "FL", intakeResults: [] } },
      }),
    );
    expect((await reconcileBelugaOrderVisit(orderId, "test", false)).booking).toBeNull();
    // Both the recovered and subsequently cached form must agree with the status page.
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await open()).toMatchObject({ formLink: recoveredLink, hasBookingStep: false });
    }
  });

  it("keeps the sync requirement but withholds booking while readback is unavailable", async () => {
    fetchMock
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    await expect(open({ ...input, state: "Kansas" })).rejects.toThrow();
    expect(rows.get(id)).toMatchObject({
      creation_status: "uncertain",
      booking_requirement: "required",
    });
    expect(await reconcileBelugaOrderVisit(orderId, "test", true)).toEqual({
      intake: "submitted",
      booking: "unverified",
    });
  });

  it("keeps a recovered non-sync form free of booking prompts", async () => {
    fetchMock
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
      .mockResolvedValueOnce(found(syntheticAnswers));
    await open();
    expect(await reconcileBelugaOrderVisit(orderId, "test", true)).toEqual({
      intake: "submitted",
      booking: null,
    });
  });

  it("keeps the form usable and recovers the missing calendar only while the visit is open", async () => {
    fetchMock
      .mockResolvedValueOnce(created())
      .mockResolvedValueOnce(found())
      .mockResolvedValueOnce(found([], "resolved", id, "closed"));
    expect(await open({ ...input, state: "Kansas" })).toMatchObject({
      formLink: link,
      hasBookingStep: true,
    });
    expect((await reconcileBelugaOrderVisit(orderId, "test", false)).booking).toBe("available");
    expect((await reconcileBelugaOrderVisit(orderId, "test", true)).booking).toBeNull();
  });

  it("does not prompt for a consultation after Beluga explicitly rejects creation", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status: 400, error: "State not valid" }));
    expect(await open({ ...input, state: "Kansas" })).toMatchObject({
      status: "failed",
      hasBookingStep: false,
    });
    expect(rows.get(id)?.booking_requirement).toBeNull();
  });

  it("does not fetch a submitted ordinary visit again", async () => {
    fetchMock.mockResolvedValueOnce(created());
    await open();
    await expect(reconcileBelugaOrderVisit(orderId, "test", true)).resolves.toEqual({
      intake: "submitted",
      booking: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retains a status check, but never a redirect, on a slow booking lookup after submission", async () => {
    fetchMock
      .mockResolvedValueOnce(syncCreated())
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"));
    await openSync();
    await expect(reconcileBelugaOrderVisit(orderId, "test", true)).resolves.toEqual({
      intake: "submitted",
      booking: "unverified",
    });
  });

  it.each([
    null,
    23,
    bookingLink.replace(id, "different"),
    bookingLink.replace("bookingstaging", "booking"),
    bookingLink.replace("https://", "http://"),
    bookingLink.replace("https://", "https://user@"),
    bookingLink.replace("belugahealth.com", "belugahealth.com.example.com"),
    bookingLink + "&uuid=wrong",
    bookingLink.replace("?uuid=", "/other?uuid="),
    recoveredLink,
  ])("ignores an invalid booking destination without breaking intake (%s)", async (value) => {
    fetchMock.mockResolvedValueOnce(syncCreated(value));
    await expect(open()).resolves.toMatchObject({ hasBookingStep: false, formLink: link });
    expect(rows.get(id)?.booking_requirement).toBeNull();
  });

  it("keeps confirmed sync coverage on an invalid calendar URL and waits for a matching lookup", async () => {
    const invalid = bookingLink.replace(id, "wrong-visit");
    fetchMock
      .mockResolvedValueOnce(syncCreated(invalid))
      .mockResolvedValueOnce(found([], "holding", "wrong-visit"))
      .mockResolvedValueOnce(found())
      .mockResolvedValueOnce(found(syntheticAnswers));

    await expect(openSync()).resolves.toMatchObject({
      hasBookingStep: true,
      formLink: link,
    });
    expect(rows.get(id)?.booking_requirement).toBe("required");
    expect(JSON.stringify(rows.get(id))).not.toContain(invalid);
    const check = () => reconcileBelugaOrderVisit(orderId, "test", false);
    expect((await check()).booking).toBe("unverified");
    expect((await check()).booking).toBe("available");
    expect(await check()).toEqual({ intake: "submitted", booking: "available" });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("preserves a late booking response when a concurrent read already confirmed intake", async () => {
    let finish!: (response: Response) => void;
    fetchMock
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)))
      .mockResolvedValueOnce(found(syntheticAnswers));
    const first = openSync();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(rows.get(id)?.booking_requirement).toBe("required");
    await expect(readIntake()).resolves.toBe("submitted");
    finish(syncCreated());
    await expect(first).resolves.toMatchObject({
      intakeSubmitted: true,
      hasBookingStep: true,
      formLink: null,
    });
    expect(rows.get(id)).toMatchObject({
      form_link: null,
      booking_requirement: "required",
    });
  });

  it.each([
    link.replace("weightlossstaging", "weightloss"),
    link.replace(id, "unrelated"),
    `${link}&visit=unrelated`,
    `https://forms.example.test/?visit=${id}`,
  ])("does not save or return a link for a different destination (%s)", async (url) => {
    fetchMock.mockResolvedValueOnce(created(id, url)).mockResolvedValueOnce(missing());
    await expect(open()).resolves.toMatchObject({ status: "uncertain", formLink: null });
    expect(rows.get(id)?.form_link).toBeNull();
  });

  it("replaces an unrelated saved link only after verifying the open visit", async () => {
    const row = rows.get(id)!;
    row.creation_status = "created";
    row.form_link = link.replace(id, "unrelated");
    fetchMock.mockResolvedValueOnce(found([], "resolved")).mockResolvedValueOnce(found());
    await expect(open()).resolves.toMatchObject({ formLink: null });
    await expect(open()).resolves.toMatchObject({ formLink: recoveredLink });
    expect(rows.get(id)?.form_link).toBe(recoveredLink);
  });

  it("resumes a timed-out POST with GET only, even if the first lookup finds nothing", async () => {
    fetchMock
      .mockRejectedValueOnce(new DOMException("synthetic timeout", "TimeoutError"))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(found());
    await expect(open()).resolves.toMatchObject({
      status: "uncertain",
    });
    const attemptedAt = rows.get(id)?.creation_attempted_at;
    expect(attemptedAt).toBeTruthy();
    expect(rows.get(id)?.creation_error_code).toBe("timeout");
    await expect(open()).resolves.toMatchObject({
      status: "created",
      formLink: recoveredLink,
    });
    expect(rows.get(id)).toMatchObject({
      creation_attempted_at: attemptedAt,
      creation_error_code: null,
    });
    expect(
      fetchMock.mock.calls.map(([url, init]) => [
        String(url).split("/visit/")[1],
        init?.method ?? "GET",
      ]),
    ).toEqual([
      ["createInitialIntake", "POST"],
      [`externalFetch/${id}`, "GET"],
      [`externalFetch/${id}`, "GET"],
    ]);
  });

  it("reconciles a duplicate masterId and discards questionnaire answers on readback", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ status: 400, error: "Duplicate masterId" }))
      .mockResolvedValueOnce(found())
      .mockResolvedValueOnce(found(syntheticAnswers));
    await expect(open()).resolves.toMatchObject({
      status: "created",
      formLink: recoveredLink,
    });
    await expect(belugaVisitClient("test").read(id)).resolves.toEqual({
      intake: "submitted",
      formStatus: "open",
      booking: "not_booked",
    });
  });

  it("keeps the same reservation when the result cannot be saved", async () => {
    refuseResultWrite.value = true;
    fetchMock.mockResolvedValueOnce(created()).mockResolvedValueOnce(found());
    await expect(open()).rejects.toThrow("same masterId");
    expect(rows.get(id)?.creation_status).toBe("uncertain");
    refuseResultWrite.value = false;
    await expect(open()).resolves.toMatchObject({
      status: "created",
    });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("allows one POST while a concurrent caller can recover the same visit", async () => {
    let finish!: (response: Response) => void;
    fetchMock
      .mockImplementationOnce(
        async () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(found())
      .mockResolvedValueOnce(found());
    const first = open();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await expect(open()).resolves.toMatchObject({
      status: "created",
      formLink: recoveredLink,
    });
    finish(created());
    await expect(first).resolves.toMatchObject({ formLink: recoveredLink });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("retains a recovered link if the original POST later reports failure", async () => {
    let finish!: (response: Response) => void;
    fetchMock
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(found())
      .mockResolvedValueOnce(found());
    const first = open();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await expect(open()).resolves.toMatchObject({
      status: "created",
      formLink: recoveredLink,
    });
    finish(new Response("vendor details", { status: 503 }));
    await expect(first).resolves.toMatchObject({ status: "created", formLink: recoveredLink });
    expect(rows.get(id)?.creation_error_code).toBeNull();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it.each([
    ["access_denied", () => Promise.resolve(new Response("vendor details", { status: 401 }))],
    ["access_denied", () => Promise.resolve(new Response("vendor details", { status: 403 }))],
    ["http_error", () => Promise.resolve(new Response("vendor details", { status: 503 }))],
    ["network_error", () => Promise.reject(new TypeError("synthetic network failure"))],
    ["invalid_response", () => Promise.resolve(new Response("vendor details"))],
    ["invalid_response", () => Promise.resolve(created("wrong_id"))],
    ["invalid_response", () => Promise.resolve(created(id, "http://forms.example.test/insecure"))],
    [
      "invalid_response",
      () => Promise.resolve(Response.json({ status: 400, error: "Unrecognized vendor error" })),
    ],
  ])(
    "stores a safe %s diagnostic without retrying in the same request",
    async (reason, respond) => {
      fetchMock.mockImplementationOnce(respond).mockResolvedValueOnce(missing());
      await expect(open()).resolves.toMatchObject({
        status: "uncertain",
        formLink: null,
      });
      expect(rows.get(id)).toMatchObject({
        creation_error_code: reason,
        creation_attempted_at: expect.any(String),
      });
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    },
  );

  it("keeps creation diagnostics when the follow-up lookup also fails", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("private vendor response", { status: 401 }))
      .mockResolvedValueOnce(new Response("private vendor response", { status: 403 }))
      .mockResolvedValueOnce(missing());
    await expect(open()).rejects.toThrow("Beluga visit lookup could not be verified.");
    expect(rows.get(id)).toMatchObject({
      creation_status: "uncertain",
      creation_attempted_at: expect.any(String),
      creation_error_code: "access_denied",
    });
    await expect(open()).resolves.toMatchObject({
      status: "uncertain",
    });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("releases an HTTP error body without reading it", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 503 }));
    await expect(belugaVisitClient("test").create(buildBelugaIntake(id, input))).resolves.toEqual({
      state: "uncertain",
      reason: "http_error",
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("records explicit validation errors returned in a successful HTTP response", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status: 400, error: "State not valid" }));
    await expect(open()).resolves.toMatchObject({
      status: "failed",
    });
    expect(rows.get(id)?.creation_error_code).toBe("request_rejected");
    await open();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("requires the production key for live records and never substitutes the staging key", async () => {
    rows.get(id)!.environment = "live";
    await expect(continueBelugaOrderVisit(orderId, "live", async () => input)).rejects.toThrow(
      "credentials",
    );
    expect(rows.get(id)?.creation_status).toBe("pending");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("creates one visit per order under concurrent submissions and can reopen its saved link", async () => {
    rows.clear();
    fetchMock.mockImplementation(async (_, init) =>
      init?.method === "POST" ? created() : found(),
    );
    const outcomes = await Promise.all([open(), open()]);
    expect(outcomes.map((result) => result.masterId)).toEqual([id, id]);
    expect(rows.size).toBe(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);

    const getIntake = vi.fn().mockRejectedValue(new Error("expired assessment"));
    await expect(continueBelugaOrderVisit(orderId, "test", getIntake)).resolves.toEqual({
      masterId: id,
      status: "created",
      formLink: link,
      intakeSubmitted: false,
      hasBookingStep: false,
    });
    expect(getIntake).not.toHaveBeenCalled();
  });

  it("retries one confirmed missing visit with the same ID, even with parallel requests", async () => {
    fetchMock
      .mockRejectedValueOnce(new DOMException("synthetic timeout", "TimeoutError"))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(missing());
    await open();
    await expect(open()).resolves.toMatchObject({ status: "uncertain" });
    expireAttempt();
    fetchMock.mockImplementation(async (_url, init) =>
      init?.method === "POST"
        ? Response.json({ status: 400, error: "Duplicate masterId" })
        : missing(),
    );
    await Promise.all([open(), open()]);
    expireAttempt();
    await expect(open()).resolves.toMatchObject({ status: "retry_exhausted" });
    const posts = fetchMock.mock.calls.filter(([, request]) => request?.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts.map(([, request]) => JSON.parse(String(request?.body)).masterId)).toEqual([
      id,
      id,
    ]);
    expect(rows.get(id)).toMatchObject({
      creation_retry_attempted: true,
      creation_error_code: "duplicate_master_id",
    });
    fetchMock.mockResolvedValueOnce(found());
    await expect(open()).resolves.toMatchObject({ status: "created", formLink: recoveredLink });
  });

  it("does not treat a duplicate followed by a missing readback as permission to repeat creation", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ status: 400, error: "Duplicate masterId" }))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(found());
    await expect(open()).resolves.toMatchObject({ status: "retry_exhausted" });
    expireAttempt();
    await expect(readIntake()).resolves.toBe("retry_exhausted");
    await expect(open()).resolves.toMatchObject({ status: "retry_exhausted" });
    await expect(open()).resolves.toMatchObject({ status: "created", formLink: recoveredLink });
    expect(fetchMock.mock.calls.filter(([, request]) => request?.method === "POST")).toHaveLength(
      1,
    );
  });

  it("opens the form when the bounded retry creates the visit", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("synthetic network failure"))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(created());
    await open();
    expireAttempt();
    await expect(open()).resolves.toMatchObject({ status: "created", formLink: link });
    expect(rows.get(id)).toMatchObject({
      creation_retry_attempted: true,
      creation_error_code: null,
    });
  });

  it("uses GET only on a status read and confirms submitted intake while the visit is on hold", async () => {
    rows.get(id)!.creation_status = "uncertain";
    expireAttempt();
    fetchMock.mockResolvedValueOnce(missing()).mockResolvedValueOnce(found(syntheticAnswers));
    await expect(readIntake()).resolves.toBe("unknown");
    await expect(readIntake()).resolves.toBe("submitted");
    expect(fetchMock.mock.calls).toHaveLength(2);
    expect(fetchMock.mock.calls.every(([, request]) => !request?.method)).toBe(true);
    expect(rows.get(id)).toMatchObject({
      creation_status: "created",
      intake_confirmed_at: expect.any(String),
      creation_retry_attempted: false,
      form_link: null,
    });
    expect(JSON.stringify(rows.get(id))).not.toContain("discard");
  });

  it("skips a status lookup for a pending reservation or one in a different environment", async () => {
    vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "synthetic-live-key");
    await expect(readIntake()).resolves.toBe("unknown");
    rows.get(id)!.creation_status = "created";
    await expect(readIntake("live")).resolves.toBe("unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves intake unknown if the supplementary status lookup times out", async () => {
    rows.get(id)!.creation_status = "created";
    fetchMock.mockRejectedValueOnce(new DOMException("synthetic timeout", "TimeoutError"));
    await expect(readIntake()).resolves.toBe("unknown");
    expect(rows.get(id)?.intake_confirmed_at).toBeNull();
  });

  it("distinguishes a closed visit from missing status without inferring submission", async () => {
    const row = rows.get(id)!;
    row.creation_status = "created";
    fetchMock
      .mockResolvedValueOnce(found([], "holding", id, null))
      .mockResolvedValueOnce(found([], "holding", id, "closed"))
      .mockResolvedValueOnce(found(syntheticAnswers, "resolved"));
    await expect(readIntake()).resolves.toBe("unknown");
    await expect(readIntake()).resolves.toBe("review");
    expect(rows.get(id)?.intake_confirmed_at).toBeNull();
    await expect(readIntake()).resolves.toBe("submitted");
  });

  it("does not propose creating a visit again after a definitive rejection", async () => {
    rows.get(id)!.creation_status = "failed";
    await expect(readIntake()).resolves.toBe("review");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops suggesting retries only after a settled retry and explicit Visit not found", async () => {
    const row = rows.get(id)!;
    row.creation_status = "uncertain";
    row.creation_retry_attempted = true;
    row.creation_attempted_at = new Date().toISOString();
    fetchMock
      .mockResolvedValueOnce(missing())
      .mockRejectedValueOnce(new TypeError("synthetic error"))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(found());
    await expect(open()).resolves.toMatchObject({ status: "uncertain" });
    row.creation_error_code = "timeout";
    await expect(readIntake()).resolves.toBe("unknown");
    await expect(readIntake()).resolves.toBe("retry_exhausted");
    await expect(open()).resolves.toMatchObject({ status: "retry_exhausted" });
    await expect(open()).resolves.toMatchObject({ status: "created", formLink: recoveredLink });
    expect(fetchMock.mock.calls.every(([, request]) => !request?.method)).toBe(true);
  });

  it("reaches the support state after both POSTs time out and subsequent GETs find no visit", async () => {
    const timeout = () => new DOMException("synthetic timeout", "TimeoutError");
    fetchMock
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(missing())
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(missing());
    await expect(open()).resolves.toMatchObject({ status: "uncertain" });
    expireAttempt();
    await expect(open()).resolves.toMatchObject({ status: "retry_exhausted" });
    await expect(open()).resolves.toMatchObject({ status: "retry_exhausted" });
    expect(fetchMock.mock.calls.filter(([, request]) => request?.method === "POST")).toHaveLength(
      2,
    );
  });

  it("records only submission evidence and never reopens an already submitted form", async () => {
    fetchMock.mockResolvedValueOnce(created()).mockResolvedValueOnce(found(syntheticAnswers));
    await open();
    await expect(open()).resolves.toMatchObject({
      status: "created",
      formLink: null,
      intakeSubmitted: true,
    });
    expect(rows.get(id)).toMatchObject({
      intake_confirmed_at: expect.any(String),
      form_link: null,
    });
    expect(JSON.stringify(rows.get(id))).not.toContain("discard");
    await expect(open()).resolves.toMatchObject({ formLink: null, intakeSubmitted: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps a confirmed submission if an earlier POST returns a link afterward", async () => {
    let finish!: (response: Response) => void;
    fetchMock
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)))
      .mockResolvedValueOnce(found(syntheticAnswers));
    const starting = open();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await expect(open()).resolves.toMatchObject({ formLink: null, intakeSubmitted: true });
    finish(created());
    await expect(starting).resolves.toMatchObject({ formLink: null, intakeSubmitted: true });
    expect(rows.get(id)?.form_link).toBeNull();
  });

  it.each([
    ["malformed answers", () => found("malformed")],
    ["invalid answer entries", () => found([null])],
    ["missing answers", () => found(null)],
    ["missing resolvedStatus", () => found([], "holding", id, null)],
    ["explicitly closed", () => found([], "holding", id, "closed")],
    ["canceled visit", () => found([], "canceled")],
    ["resolved visit", () => found([], "resolved")],
  ])("does not reconstruct a link with %s", async (_label, read) => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(read());
    await expect(open()).resolves.toMatchObject({
      status: "created",
      formLink: null,
      intakeSubmitted: false,
    });
  });

  it("never treats an unrelated HTTP 404 or mismatched visit as proof that creation failed", async () => {
    fetchMock
      .mockRejectedValueOnce(new DOMException("synthetic timeout", "TimeoutError"))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(
        Response.json({ status: 400, error: "Visit not found" }, { status: 404 }),
      )
      .mockResolvedValueOnce(found([], "holding", "unrelated"));
    await open();
    expireAttempt();
    await expect(open()).rejects.toThrow("could not be verified");
    await expect(open()).rejects.toThrow("could not be verified");
    expect(fetchMock.mock.calls.filter(([, request]) => request?.method === "POST")).toHaveLength(
      1,
    );
  });
});
