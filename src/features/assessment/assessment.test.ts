import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dateOfBirthStatus } from "./date-of-birth";
import {
  assessmentStep1Schema,
  assessmentStep2Schema,
  passesAssessmentStep2,
} from "./assessment-rules";

const sessionState = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock("@tanstack/react-start/server", () => ({
  useSession: () => ({
    get data() {
      return sessionState.data;
    },
    update: async (next: Record<string, unknown>) => {
      sessionState.data = next;
    },
    clear: async () => {
      sessionState.data = {};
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
  sessionState.data = {};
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
    sessionState.data["expiresAt"] = Date.now() - 1;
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

    delete sessionState.data.dateOfBirth;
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
    expect(sessionState.data.dateOfBirth).toBeNull();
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
    ).toBe(true);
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

  it("requires no selected contraindications and blood-work answer where shown", () => {
    const glp1 = assessmentStep2Schema.parse({ track: "glp1", none: true, conditions: [] });
    expect(passesAssessmentStep2(glp1)).toBe(true);
    expect(passesAssessmentStep2({ ...glp1, conditions: [0] })).toBe(false);
    const trt = assessmentStep2Schema.parse({ track: "trt", none: true, conditions: [] });
    expect(passesAssessmentStep2(trt)).toBe(false);
    expect(passesAssessmentStep2({ ...trt, labs: "no" })).toBe(true);
  });
});
