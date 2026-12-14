import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../integrations/supabase/types";
import { buildBelugaIntake, type BelugaIntake } from "./beluga-api.server";
import {
  createOrRecoverBelugaVisit,
  getBelugaStagingSlot,
  readBelugaVisit,
  reserveBelugaStagingSlot,
} from "./beluga-visits.server";

type Row = Database["public"]["Tables"]["beluga_visits"]["Row"];
const { rows, refuseResultWrite, fetchMock } = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  refuseResultWrite: { value: false },
  fetchMock: vi.fn<typeof fetch>(),
}));

vi.mock("../integrations/supabase/client.server.ts", () => ({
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
          if ([...rows.values()].some((row) => row.test_reference === value.test_reference)) {
            return { error: new Error("duplicate staging slot") };
          }
          rows.set(value.master_id, {
            ...value,
            creation_status: "pending",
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
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
      status: "created",
      formLink: null,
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
    await expect(readBelugaVisit(id)).resolves.toEqual({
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

  it.each([
    created("wrong_id"),
    created(id, "http://forms.example.test/insecure"),
    Response.json({ status: 400, error: "Something went wrong, please check all data" }),
  ])("does not save an unverified create response", async (response) => {
    fetchMock.mockResolvedValueOnce(response).mockResolvedValueOnce(missing());
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
      status: "uncertain",
      formLink: null,
    });
  });

  it("records explicit validation errors returned in a successful HTTP response", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status: 400, error: "State not valid" }));
    await expect(createOrRecoverBelugaVisit(id, input)).resolves.toMatchObject({
      status: "failed",
    });
    await createOrRecoverBelugaVisit(id, input);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("requires the production key for live records and never substitutes the staging key", async () => {
    rows.get(id)!.environment = "live";
    await expect(createOrRecoverBelugaVisit(id, input)).rejects.toThrow("credentials");
    expect(rows.get(id)?.creation_status).toBe("pending");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reuses each of the two staging slots even on concurrent reservations", async () => {
    const [first, same, second] = await Promise.all([
      reserveBelugaStagingSlot("synthetic_batch", 1),
      reserveBelugaStagingSlot("synthetic_batch", 1),
      reserveBelugaStagingSlot("synthetic_batch", 2),
    ]);
    expect(first).toBe(same);
    expect(first).not.toBe(second);
    expect(await reserveBelugaStagingSlot("synthetic_batch", 2)).toBe(second);
  });

  it("checks an existing staging slot without sending another creation request", async () => {
    const first = await reserveBelugaStagingSlot("web_test_batch", 1);
    await expect(getBelugaStagingSlot("web_test_batch", 1, true)).resolves.toMatchObject({
      status: "pending",
    });
    await expect(getBelugaStagingSlot("web_test_batch", 2, true)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    rows.get(first)!.creation_status = "uncertain";
    fetchMock.mockResolvedValueOnce(
      Response.json({ status: 200, masterId: first, visitStatus: "active" }),
    );
    await expect(getBelugaStagingSlot("web_test_batch", 1, true)).resolves.toEqual({
      masterId: first,
      status: "created",
      formLink: null,
    });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      `https://api-staging.belugahealth.com/visit/externalFetch/${first}`,
      expect.any(Object),
    );
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBeUndefined();
  });
});
