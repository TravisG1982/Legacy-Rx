import { runWithStartContext } from "@tanstack/start-storage-context";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BelugaStagingAssessment } from "./beluga-staging.functions";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getSlot: vi.fn(),
  reserve: vi.fn(),
  create: vi.fn(),
  setResponseHeader: vi.fn(),
}));
const context = { supabase: { auth: { getUser: mocks.getUser } } };

vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: {
    options: { server: ({ next }: { next: (value: unknown) => unknown }) => next({ context }) },
  },
}));
vi.mock("@tanstack/react-start/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start/server")>()),
  setResponseHeader: mocks.setResponseHeader,
}));
vi.mock("./beluga-visits.server", () => ({
  getBelugaStagingSlot: mocks.getSlot,
  reserveBelugaStagingSlot: mocks.reserve,
  createOrRecoverBelugaVisit: mocks.create,
}));

// @ts-expect-error Vite virtual server-function module has no declaration.
import * as fns from "./beluga-staging.functions.ts?tss-serverfn-split";

const masterId = "legacyrx_test_visit";
const visit = {
  masterId,
  status: "created",
  formLink: "https://form.example.test/intake?id=one&key=two",
};
const assessment: BelugaStagingAssessment = {
  contact: {
    track: "glp1",
    firstName: "Synthetic",
    lastName: "Tester",
    state: "Florida",
    email: "patient@example.test",
    phone: "(202) 555-0101",
    age18: "yes",
    dateOfBirth: "2000-02-29",
    onGlp1: "no",
    emailConsent: true,
    emailMarketingConsent: false,
    smsConsent: false,
  },
  screening: { track: "glp1", none: true, conditions: [] },
};

async function run(name: string, data?: unknown) {
  const response = await runWithStartContext(
    { contextAfterGlobalMiddlewares: context, request: new Request("http://localhost") } as never,
    () => fns[`${name}_createServerFn_handler`]({ data, context }),
  );
  if (response.error) throw response.error;
  return response.result;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("BELUGA_STAGING_WEB_ALLOWED_EMAIL", "qa@example.test");
  vi.stubEnv("BELUGA_STAGING_WEB_BATCH", "test_batch");
  vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic-test-key");
  vi.stubEnv(
    "BELUGA_STAGING_WEB_PREFERENCE",
    '{"name":"Sample Medication","strength":"N/A","quantity":"1","refills":"0"}',
  );
  mocks.getUser.mockResolvedValue({
    data: { user: { email: "QA@example.test", email_confirmed_at: "2026-01-01" } },
    error: null,
  });
  mocks.getSlot.mockResolvedValue(null);
  mocks.reserve.mockResolvedValue(masterId);
  mocks.create.mockResolvedValue(visit);
});

afterEach(() => vi.unstubAllEnvs());

describe("Beluga staging visit from the assessment", () => {
  it("uses the approved server catalog, the assessment details and a dedicated staging slot", async () => {
    await expect(
      run("startBelugaStagingVisit", {
        ...assessment,
        slot: 2,
        environment: "live",
        masterId: "other",
        pharmacyId: "other",
      }),
    ).resolves.toEqual(visit);
    expect(mocks.reserve).toHaveBeenCalledWith("web_test_batch", 2);
    expect(mocks.create).toHaveBeenCalledWith(masterId, {
      firstName: "Synthetic",
      lastName: "Tester",
      email: "patient@example.test",
      phone: "(202) 555-0101",
      state: "Florida",
      dateOfBirth: "2000-02-29",
      pharmacyId: "vsdigital",
      patientPreference: [
        {
          name: "Sample Medication",
          strength: "N/A",
          quantity: "1",
          refills: "0",
          medId: "l0QYPQnryXaATIUwIEuOycBdGeQLpoFw",
        },
      ],
    });
    expect(mocks.setResponseHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
  });

  it.each([
    { email: "other@example.test", email_confirmed_at: "2026-01-01" },
    { email: "qa@example.test", email_confirmed_at: null },
    null,
  ])(
    "denies unauthorized accounts access to both the form link and visit creation",
    async (user) => {
      mocks.getUser.mockResolvedValue({ data: { user } });
      await expect(run("getBelugaStagingVisits")).rejects.toThrow("not available");
      await expect(run("refreshBelugaStagingVisit", 1)).rejects.toThrow("not available");
      await expect(run("startBelugaStagingVisit", { ...assessment, slot: 1 })).rejects.toThrow(
        "not available",
      );
      expect(mocks.getSlot).not.toHaveBeenCalled();
      expect(mocks.reserve).not.toHaveBeenCalled();
    },
  );

  it("does not create a reservation with staging switched off or with missing Beluga settings", async () => {
    vi.stubEnv("BELUGA_STAGING_WEB_BATCH", "");
    await expect(run("startBelugaStagingVisit", { ...assessment, slot: 1 })).rejects.toThrow(
      "not available",
    );
    vi.stubEnv("BELUGA_STAGING_WEB_BATCH", "test_batch");
    vi.stubEnv("BELUGA_STAGING_API_KEY", "");
    await expect(run("startBelugaStagingVisit", { ...assessment, slot: 1 })).rejects.toThrow(
      "settings",
    );
    vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic-test-key");
    vi.stubEnv("BELUGA_STAGING_WEB_PREFERENCE", '{"name":"Fake"}');
    await expect(run("startBelugaStagingVisit", { ...assessment, slot: 1 })).rejects.toThrow(
      "settings",
    );
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("checks weight-loss screening, DOB, and the slot before creating the visit", async () => {
    await expect(run("startBelugaStagingVisit", { ...assessment, slot: 3 })).rejects.toThrow();
    await expect(
      run("startBelugaStagingVisit", {
        ...assessment,
        slot: 1,
        contact: { ...assessment.contact, dateOfBirth: "2020-01-01" },
      }),
    ).rejects.toThrow();
    await expect(
      run("startBelugaStagingVisit", {
        ...assessment,
        slot: 1,
        screening: { ...assessment.screening, none: false },
      }),
    ).rejects.toThrow("Complete the weight-loss assessment");
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("loads the two existing slots and refreshes using the server-owned reference", async () => {
    mocks.getSlot.mockResolvedValueOnce(visit);
    await expect(run("getBelugaStagingVisits")).resolves.toEqual({ 1: visit, 2: null });
    expect(mocks.getSlot.mock.calls.slice(0, 2)).toEqual([
      ["web_test_batch", 1],
      ["web_test_batch", 2],
    ]);
    mocks.getSlot.mockResolvedValueOnce(visit);
    await expect(run("refreshBelugaStagingVisit", 1)).resolves.toEqual(visit);
    expect(mocks.getSlot).toHaveBeenLastCalledWith("web_test_batch", 1, true);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
