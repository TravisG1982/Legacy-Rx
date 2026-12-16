import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/integrations/supabase/types";
import { belugaVisitClient, buildBelugaIntake, type BelugaIntake } from "./beluga-api.server";
import { createOrRecoverBelugaVisit, continueBelugaOrderVisit } from "./beluga-visits.server";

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
            beluga_created_at: null,
            form_link: null,
            created_at: new Date().toISOString(),
          });
          return { error: null };
        },
      };
      return query;
    },
  },
}));

const id = "legacyrx_synthetic_1";
const link = "https://forms.example.test/synthetic";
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
const found = () =>
  Response.json({ status: 200, masterId: id, visitStatus: "active", data: { private: "discard" } });
const missing = () => Response.json({ status: 400, error: "Visit not found" });

beforeEach(() => {
  rows.clear();
  rows.set(id, {
    master_id: id,
    environment: "test",
    creation_status: "pending",
    creation_attempted_at: null,
    creation_error_code: null,
    form_link: null,
    order_id: null,
    test_reference: "synthetic",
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
  it("maps the assessment DOB and actual state, and stores the validated form link", async () => {
    fetchMock.mockImplementationOnce(async () => {
      expect(rows.get(id)?.creation_status).toBe("uncertain");
      expect(rows.get(id)?.creation_attempted_at).toBeTruthy();
      return created();
    });
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toEqual({
      masterId: id,
      status: "created",
      formLink: link,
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
    await createOrRecoverBelugaVisit(id, input);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid DOB or state before sending a request", async () => {
    await expect(
      createOrRecoverBelugaVisit(id, { ...input, dateOfBirth: "2020-01-01" }),
    ).rejects.toThrow("Invalid");
    expect(() => buildBelugaIntake(id, { ...input, state: "__proto__" })).toThrow("Invalid");
    expect(rows.get(id)?.creation_status).toBe("pending");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resumes a timed-out POST with GET only, even if the first lookup finds nothing", async () => {
    fetchMock
      .mockRejectedValueOnce(new DOMException("synthetic timeout", "TimeoutError"))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(found());
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
      status: "uncertain",
    });
    const attemptedAt = rows.get(id)?.creation_attempted_at;
    expect(attemptedAt).toBeTruthy();
    expect(rows.get(id)?.creation_error_code).toBe("timeout");
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
      status: "created",
      formLink: null,
    });
    expect(rows.get(id)).toMatchObject({
      creation_attempted_at: attemptedAt,
      creation_error_code: "timeout",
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

  it("reconciles a duplicate masterId and projects only the visit status on readback", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ status: 400, error: "Duplicate masterId" }))
      .mockResolvedValueOnce(found())
      .mockResolvedValueOnce(found());
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
      status: "created",
      formLink: null,
    });
    await expect(belugaVisitClient("test").read(id)).resolves.toEqual({
      status: 200,
      masterId: id,
      visitStatus: "active",
    });
  });

  it("keeps the same reservation when the result cannot be saved", async () => {
    refuseResultWrite.value = true;
    fetchMock.mockResolvedValueOnce(created()).mockResolvedValueOnce(found());
    await expect(createOrRecoverBelugaVisit(id, input)).rejects.toThrow("same masterId");
    expect(rows.get(id)?.creation_status).toBe("uncertain");
    refuseResultWrite.value = false;
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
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
      .mockResolvedValueOnce(found());
    const first = createOrRecoverBelugaVisit(id, input);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
      status: "created",
      formLink: null,
    });
    finish(created());
    await expect(first).resolves.toMatchObject({ formLink: link });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("records the POST failure when a concurrent lookup already found the visit without a link", async () => {
    let finish!: (response: Response) => void;
    fetchMock
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(found());
    const first = createOrRecoverBelugaVisit(id, input);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
      status: "created",
      formLink: null,
    });
    finish(new Response("vendor details", { status: 503 }));
    await expect(first).resolves.toMatchObject({ status: "created", formLink: null });
    expect(rows.get(id)?.creation_error_code).toBe("http_error");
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
  ])("stores a safe %s diagnostic and never retries the POST", async (reason, respond) => {
    fetchMock.mockImplementationOnce(respond).mockResolvedValueOnce(missing());
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
      status: "uncertain",
      formLink: null,
    });
    expect(rows.get(id)).toMatchObject({
      creation_error_code: reason,
      creation_attempted_at: expect.any(String),
    });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("keeps creation diagnostics when the follow-up lookup also fails", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("private vendor response", { status: 401 }))
      .mockResolvedValueOnce(new Response("private vendor response", { status: 403 }))
      .mockResolvedValueOnce(missing());
    await expect(createOrRecoverBelugaVisit(id, input)).rejects.toThrow(
      "Beluga visit lookup could not be verified.",
    );
    expect(rows.get(id)).toMatchObject({
      creation_status: "uncertain",
      creation_attempted_at: expect.any(String),
      creation_error_code: "access_denied",
    });
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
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
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
      status: "failed",
    });
    expect(rows.get(id)?.creation_error_code).toBe("request_rejected");
    await createOrRecoverBelugaVisit(id, input);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("requires the production key for live records and never substitutes the staging key", async () => {
    rows.get(id)!.environment = "live";
    await expect(createOrRecoverBelugaVisit(id, input)).rejects.toThrow("credentials");
    expect(rows.get(id)?.creation_status).toBe("pending");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("creates one visit per order under concurrent submissions and can reopen its saved link", async () => {
    const order = "c00743ce-9398-4ff7-9aea-6634228923c4";
    const masterId = `legacyrx_${order}`;
    fetchMock.mockImplementation(async (_, init) =>
      init?.method === "POST" ? created(masterId) : missing(),
    );
    const outcomes = await Promise.all([
      continueBelugaOrderVisit(order, "test", async () => input),
      continueBelugaOrderVisit(order, "test", async () => input),
    ]);
    expect(outcomes.map((result) => result.masterId)).toEqual([masterId, masterId]);
    expect([...rows.values()].filter((row) => row.order_id === order)).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);

    const getIntake = vi.fn().mockRejectedValue(new Error("expired assessment"));
    await expect(continueBelugaOrderVisit(order, "test", getIntake)).resolves.toEqual({
      masterId,
      status: "created",
      formLink: link,
    });
    expect(getIntake).not.toHaveBeenCalled();
  });
});
