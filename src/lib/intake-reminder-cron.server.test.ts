import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queueIntakeReminders } from "./intake-reminder-cron.server";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc } }));

const secret = "local-cron-test-secret";
const request = (authorization?: string) =>
  new Request("http://localhost/api/cron/intake-reminders", {
    headers: authorization ? { authorization } : undefined,
  });

beforeEach(() => {
  rpc.mockReset();
  vi.stubEnv("CRON_SECRET", secret);
});
afterEach(() => vi.unstubAllEnvs());

describe("intake reminder cron", () => {
  it("rejects requests without the configured bearer secret before querying Supabase", async () => {
    for (const req of [request(), request("Bearer incorrect")]) {
      const result = await queueIntakeReminders(req);
      expect(result.status).toBe(401);
      expect(result.headers.get("cache-control")).toBe("no-store");
    }
    vi.stubEnv("CRON_SECRET", "");
    expect((await queueIntakeReminders(request(`Bearer ${secret}`))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns the number queued without disclosing order or patient details", async () => {
    rpc.mockResolvedValue({ data: 2, error: null });
    const result = await queueIntakeReminders(request(`Bearer ${secret}`));
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({ queued: 2 });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("queue_checkout_intake_reminders");
  });

  it("returns a retryable response without database error details", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Private query context" } });
    const result = await queueIntakeReminders(request(`Bearer ${secret}`));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: "Could not prepare reminders" });
  });
});
