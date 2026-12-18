import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dateOfBirthStatus } from "./date-of-birth";
import {
  assessmentProgressSchema,
  assessmentStep1Schema,
  assessmentStep2Schema,
  passesAssessmentStep2,
} from "./assessment-rules";

const coverage = vi.hoisted(() => vi.fn());
vi.mock("@/features/catalog/monthly-plans.server", () => ({ requireMonthlyCoverage: coverage }));
const sessions = vi.hoisted(() => new Map<string, Record<string, unknown>>());
vi.mock("@tanstack/react-start/server", () => ({
  useSession: ({ name }: { name: string }) => ({
    get data() {
      return sessions.get(name) ?? {};
    },
    update: async (next: Record<string, unknown>) => {
      sessions.set(name, next);
    },
    clear: async () => {
      sessions.delete(name);
    },
  }),
}));

import {
  assessmentProgress,
  completedBelugaContact,
  beginAssessment,
  clearAssessment,
  finishAssessment,
  requireCompletedAssessment,
} from "./assessment.server";

const DOB = "2000-02-29";

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-only-secret-at-least-thirty-two-characters-long");
  sessions.clear();
  coverage.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("assessment server gate", () => {
  it("uses the completed weight loss assessment for branded checkout only", async () => {
    const email = "guest@example.com";
    const contact = {
      firstName: "Test",
      lastName: "Person",
      phone: "2025550101",
      state: "District of Columbia",
    };
    await beginAssessment("glp1", email, DOB, contact);
    await expect(completedBelugaContact("branded", email)).rejects.toThrow();
    await finishAssessment("glp1");
    await expect(completedBelugaContact("branded", email)).resolves.toEqual({
      ...contact,
      email,
      dateOfBirth: DOB,
    });
    await expect(completedBelugaContact("branded", "other@example.com")).rejects.toThrow();
    await expect(requireCompletedAssessment("sema", email)).rejects.toThrow();
    await beginAssessment("trt", email);
    await finishAssessment("trt");
    await expect(completedBelugaContact("branded", email)).rejects.toThrow();
  });

  it("rejects checkout without both completed steps", async () => {
    await expect(requireCompletedAssessment("sema", "guest@example.com")).rejects.toThrow(
      "Complete the assessment",
    );
    await beginAssessment("glp1", "guest@example.com", DOB);
    expect(await assessmentProgress("glp1")).toBe(2);
    await expect(requireCompletedAssessment("sema", "guest@example.com")).rejects.toThrow(
      "Complete the assessment",
    );
  });

  it("binds completed screening to the same email and product track", async () => {
    await beginAssessment("glp1", "Guest@Example.com ", DOB);
    await finishAssessment("glp1");
    expect(await assessmentProgress("glp1")).toBe(3);
    await expect(requireCompletedAssessment("sema", "guest@example.com")).resolves.toBe(DOB);
    await expect(requireCompletedAssessment("sema", "other@example.com")).rejects.toThrow(
      "Complete the assessment",
    );
    await expect(requireCompletedAssessment("trt_inj", "guest@example.com")).rejects.toThrow(
      "Complete the assessment",
    );
  });

  it("rejects expired or invalidated assessments", async () => {
    await beginAssessment("glp1", "guest@example.com", DOB);
    await finishAssessment("glp1");
    sessions.get("legacyrx-assessment")!["expiresAt"] = Date.now() - 1;
    expect(await assessmentProgress("glp1")).toBe(1);
    await expect(requireCompletedAssessment("sema", "guest@example.com")).rejects.toThrow(
      "Complete the assessment",
    );
    await clearAssessment();
    expect(await assessmentProgress("glp1")).toBe(1);
  });

  it("requires a valid DOB for weight loss, including older sessions", async () => {
    const email = "guest@example.com";
    await beginAssessment("glp1", email, DOB);
    await finishAssessment("glp1");

    delete sessions.get("legacyrx-assessment")!.dateOfBirth;
    expect(await assessmentProgress("glp1")).toBe(1);
    await expect(requireCompletedAssessment("sema", email)).rejects.toThrow(
      "Complete the assessment",
    );
    await expect(beginAssessment("glp1", email)).rejects.toThrow("date of birth");
    await expect(beginAssessment("glp1", email, "2020-01-01")).rejects.toThrow("date of birth");
    await expect(beginAssessment("glp1", email, "2000-02-30")).rejects.toThrow("date of birth");
    await beginAssessment("glp1", email, DOB);
    await finishAssessment("glp1");
    await expect(requireCompletedAssessment("sema", email)).resolves.toBe(DOB);
    await expect(requireCompletedAssessment("sema", "other@example.com")).rejects.toThrow(
      "Complete the assessment",
    );
    await beginAssessment("trt", email);
    expect(sessions.get("legacyrx-assessment")!.dateOfBirth).toBeNull();
    expect(await assessmentProgress("trt")).toBe(2);
  });
});

describe("date-of-birth validation shared by the form and server", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  it.each([
    ["2008-11-30", "adult"],
    ["2008-12-01", "underage"],
    ["2026-12-01", "invalid"],
    ["2006-02-29", "invalid"],
    ["2004-02-29", "adult"],
    ["01/01/2000", "invalid"],
    ["", "invalid"],
  ])("checks the calendar date %s", (value, status) => {
    expect(dateOfBirthStatus(value, now)).toBe(status);
  });

  it("treats a leap-day birthday as March 1 in a non-leap year", () => {
    expect(dateOfBirthStatus("2008-02-29", new Date("2026-02-28T12:00:00Z"))).toBe("underage");
    expect(dateOfBirthStatus("2008-02-29", new Date("2026-03-01T12:00:00Z"))).toBe("adult");
  });
});

describe("required answers", () => {
  const step1 = {
    track: "glp1",
    state: "Georgia",
    firstName: "Test",
    lastName: "Person",
    email: "test@example.com",
    phone: "(555) 123-4567",
    age18: "yes",
    dateOfBirth: DOB,
    onGlp1: "no",
    emailConsent: true,
    emailMarketingConsent: false,
    smsConsent: false,
  };

  it("requires adult status and mandatory answers at the server boundary", () => {
    expect(assessmentStep1Schema.safeParse(step1).success).toBe(true);
    expect(assessmentStep1Schema.safeParse({ ...step1, dateOfBirth: undefined }).success).toBe(
      false,
    );
    expect(assessmentStep1Schema.safeParse({ ...step1, dateOfBirth: "2020-01-01" }).success).toBe(
      false,
    );
    expect(
      assessmentStep1Schema.safeParse({ ...step1, track: "trt", dateOfBirth: undefined }).success,
    ).toBe(false);
    expect(assessmentStep1Schema.safeParse({ ...step1, age18: "no" }).success).toBe(false);
    expect(assessmentStep1Schema.safeParse({ ...step1, onGlp1: null }).success).toBe(false);
    expect(assessmentStep1Schema.safeParse({ ...step1, state: "unknown" }).success).toBe(false);
    const dc = { ...step1, state: "District of Columbia" };
    expect(assessmentStep1Schema.safeParse(dc).success).toBe(true);
    expect(assessmentStep1Schema.safeParse({ ...dc, track: "trt" }).success).toBe(false);
    expect(assessmentStep1Schema.safeParse({ ...step1, emailConsent: false }).success).toBe(false);
    expect(assessmentStep1Schema.safeParse({ ...step1, emailMarketingConsent: true }).success).toBe(
      true,
    );
  });

  it("requires no selected contraindications", () => {
    const glp1 = assessmentStep2Schema.parse({ track: "glp1", none: true, conditions: [] });
    expect(passesAssessmentStep2(glp1)).toBe(true);
    expect(passesAssessmentStep2({ ...glp1, none: false })).toBe(false);
    expect(passesAssessmentStep2({ ...glp1, conditions: [0] })).toBe(false);
  });

  it.each(["trt", "hrt", "aa", "sh"])(
    "rejects %s even with a valid legacy questionnaire",
    (track) => {
      expect(assessmentProgressSchema.safeParse({ track }).success).toBe(false);
      expect(assessmentStep1Schema.safeParse({ ...step1, track }).success).toBe(false);
      expect(
        assessmentStep2Schema.safeParse({ track, none: true, conditions: [], labs: "yes" }).success,
      ).toBe(false);
    },
  );
});

describe("public monthly screening", () => {
  const contact = { firstName: "Test", lastName: "Patient", state: "Florida", phone: "2025550101" };
  const email = "test@example.test";
  const product = "wegovy-tablet" as const;
  it("ties each step to the original form without authorizing checkout", async () => {
    await beginAssessment("glp1", email, DOB, contact, product);
    expect(coverage).toHaveBeenCalledWith(product, "Florida");
    expect(sessions.get("legacyrx-monthly-assessment")).toEqual({
      product,
      track: "glp1",
      step: 2,
      screeningState: "Florida",
      expiresAt: expect.any(Number),
    });
    expect(await assessmentProgress("glp1", product)).toBe(2);
    expect(await assessmentProgress("glp1", "wegovy-injection")).toBe(1);
    expect(await assessmentProgress("glp1")).toBe(1);
    await expect(finishAssessment("glp1", "wegovy-injection")).rejects.toThrow();
    await finishAssessment("glp1", product);
    expect(coverage).toHaveBeenCalledTimes(2);
    expect(await assessmentProgress("glp1", product)).toBe(3);
    await expect(completedBelugaContact("branded", email)).rejects.toThrow();
    await expect(requireCompletedAssessment("sema", email)).rejects.toThrow();
    await beginAssessment("glp1", email, DOB, contact, product);
    expect(await assessmentProgress("glp1", product)).toBe(2);
    await clearAssessment(true);
    expect(await assessmentProgress("glp1", product)).toBe(1);
  });
  it("never imports an existing GLP-1 screening and rechecks coverage after the first step", async () => {
    await beginAssessment("glp1", email, DOB, contact);
    await finishAssessment("glp1");
    expect(await assessmentProgress("glp1", product)).toBe(1);
    await expect(finishAssessment("glp1", product)).rejects.toThrow();
    coverage.mockRejectedValueOnce(new Error("disabled"));
    await expect(beginAssessment("glp1", email, DOB, contact, product)).rejects.toThrow("disabled");
    await beginAssessment("glp1", email, DOB, contact, product);
    coverage.mockRejectedValueOnce(new Error("new coverage"));
    await expect(finishAssessment("glp1", product)).rejects.toThrow("new coverage");
    expect(await assessmentProgress("glp1", product)).toBe(2);
    await clearAssessment(true);
    expect(await assessmentProgress("glp1")).toBe(3);
    await expect(completedBelugaContact("branded", email)).resolves.toMatchObject(contact);
  });
  it("does not accept a skipped, underage or expired monthly screening", async () => {
    await expect(finishAssessment("glp1", product)).rejects.toThrow();
    await expect(beginAssessment("glp1", email, "2020-01-01", contact, product)).rejects.toThrow();
    await beginAssessment("glp1", email, DOB, contact, product);
    sessions.get("legacyrx-monthly-assessment")!.expiresAt = Date.now() - 1;
    expect(await assessmentProgress("glp1", product)).toBe(1);
    await expect(finishAssessment("glp1", product)).rejects.toThrow();
  });
  it("does not accept another program or a dose-specific value", async () => {
    await expect(beginAssessment("trt", email, DOB, contact, product)).rejects.toThrow();
    expect(
      assessmentStep2Schema.safeParse({
        product: "wegovy-tablet-4",
        track: "glp1",
        none: true,
        conditions: [],
      }).success,
    ).toBe(false);
    expect(
      assessmentStep2Schema.safeParse({
        track: "trt",
        product,
        none: true,
        labs: "yes",
        conditions: [],
      }).success,
    ).toBe(false);
  });
});

describe("assessment entry", () => {
  it("checks one selection at a time and rejects other programs", () => {
    const product = "wegovy-tablet";
    const offerId = crypto.randomUUID();
    const track = "glp1";
    for (const data of [{ track }, { track, product }, { track, offerId }]) {
      expect(assessmentProgressSchema.parse(data)).toEqual(data);
    }
    for (const data of [
      { track, product, offerId },
      { track: "trt", product },
      { track: "sh", offerId },
      { track, product: "sema" },
    ]) {
      expect(assessmentProgressSchema.safeParse(data).success).toBe(false);
    }
  });
});
