import { describe, expect, it } from "vitest";
import {
  accountSignInPath,
  authRedirectUrl,
  consumeAuthReturn,
  markAuthCallbackPending,
  prepareAuthReturn,
} from "./auth-return";

function storage(): Storage {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
    removeItem: (key) => {
      entries.delete(key);
    },
    clear: () => entries.clear(),
    key: (index) => [...entries.keys()][index] ?? null,
    get length() {
      return entries.size;
    },
  };
}

describe("Supabase Auth return route", () => {
  it("uses the same Settings return path when the account URL has a trailing slash", () => {
    const tab = storage();
    const signIn = accountSignInPath("/account/settings/");
    expect(signIn).toBe("/auth?next=%2Faccount%2Fsettings");
    prepareAuthReturn("?next=%2Faccount%2Fsettings%2F", "", tab);
    expect(consumeAuthReturn(tab)).toBe("/account/settings");
  });

  it.each([
    "/qualify",
    "/admin",
    "/admin/orders",
    "/admin/leads",
    "/admin/pricing",
    "/admin/staff",
    "/account/settings",
  ])("returns to %s after a Google OAuth callback and consumes the intent", (route) => {
    const tab = storage();
    prepareAuthReturn(`?next=${encodeURIComponent(route)}`, "", tab);
    markAuthCallbackPending(tab);
    expect(authRedirectUrl("https://legacyrx.net")).toBe("https://legacyrx.net/auth");
    prepareAuthReturn("?code=synthetic-oauth-code", "", tab);
    expect(consumeAuthReturn(tab)).toBe(route);
    expect(consumeAuthReturn(tab)).toBe("/account");
  });
  it("returns to account for an invalid route or a callback on another device", () => {
    const tab = storage();
    prepareAuthReturn("?next=https://attacker.example", "", tab);
    expect(consumeAuthReturn(tab)).toBe("/account");
    const otherDevice = storage();
    prepareAuthReturn("?code=synthetic-email-code", "", otherDevice);
    expect(consumeAuthReturn(otherDevice)).toBe("/account");
  });
  it.each([
    "/checkout/trt_inj",
    "/checkout/nad",
    "/checkout/sildenafil",
    "/checkout/sema",
    "/checkout/tirz",
    "/checkout/sema?offer=8b0d8fd1-872b-42bf-ae98-c63557693243",
  ])("rejects a retired checkout return at %s", (route) => {
    const tab = storage();
    prepareAuthReturn(`?next=${encodeURIComponent(route)}`, "", tab);
    expect(consumeAuthReturn(tab)).toBe("/account");
  });
  it.each([
    "/checkout/branded?offer=8b0d8fd1-872b-42bf-ae98-c63557693243",
    "/checkout/result?order=08c023a5-852b-4f22-b42e-fa5f19f081ec",
  ])("returns to the same checkout after authentication at %s", (route) => {
    const tab = storage();
    prepareAuthReturn(`?next=${encodeURIComponent(route)}`, "", tab);
    expect(consumeAuthReturn(tab)).toBe(route);
  });
  it("drops an abandoned intent on an ordinary repeat visit to /auth", () => {
    const tab = storage();
    prepareAuthReturn("?next=%2Fadmin", "", tab);
    prepareAuthReturn("", "", tab);
    expect(consumeAuthReturn(tab)).toBe("/account");
  });
  it("keeps a recent OAuth intent when Supabase has already removed the code from the URL", () => {
    const tab = storage();
    prepareAuthReturn("?next=%2Fadmin", "", tab);
    markAuthCallbackPending(tab);
    prepareAuthReturn("", "", tab);
    expect(consumeAuthReturn(tab)).toBe("/admin");
  });
  it("keeps the intent after an OAuth error so the same tab can retry", () => {
    const tab = storage();
    prepareAuthReturn("?next=%2Fadmin%2Fstaff", "", tab);
    prepareAuthReturn("?error=access_denied", "", tab);
    expect(consumeAuthReturn(tab)).toBe("/admin/staff");
  });
  it("rejects the retired admin URL", () => {
    const tab = storage();
    prepareAuthReturn("?next=%2Ftravis", "", tab);
    expect(consumeAuthReturn(tab)).toBe("/account");
  });
});
