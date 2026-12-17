import { isMedKey, type MedKey } from "@/features/catalog/legacyrx-data";
import { isCheckoutMed, type CheckoutMed } from "@/features/catalog/checkout-med";
import { isAdminSectionPath, type AdminSectionPath } from "@/features/admin/admin-navigation";
import { checkoutOfferId } from "@/features/checkout/checkout-offer";

const KEY = "legacyrx:auth-return";
const PENDING_KEY = "legacyrx:auth-return-pending";
const MAX_PENDING_MS = 10 * 60 * 1000;

export const accountSettingsPath = "/account/settings";
const accountSettingsSignIn = `/auth?next=${encodeURIComponent(accountSettingsPath)}`;

export function isAccountSettingsPath(pathname: string): boolean {
  return pathname === accountSettingsPath || pathname === `${accountSettingsPath}/`;
}

export function accountSignInPath(pathname: string): string {
  return isAccountSettingsPath(pathname) ? accountSettingsSignIn : "/auth";
}

export type AuthReturnRoute =
  | "/admin"
  | AdminSectionPath
  | "/account"
  | typeof accountSettingsPath
  | `/checkout/${MedKey}`
  | `/checkout/${CheckoutMed}?offer=${string}`
  | `/checkout/result?order=${string}`;

export function authRedirectUrl(origin: string): string {
  return `${origin}/auth`;
}

export function allowedAuthReturn(value: string | null): AuthReturnRoute {
  const med = value?.match(/^\/checkout\/([a-z_]+)$/)?.[1];
  if (med && isMedKey(med)) return `/checkout/${med}`;
  const explicit = value?.match(/^\/checkout\/([a-z_]+)\?offer=([0-9a-f-]{36})$/);
  if (explicit && isCheckoutMed(explicit[1]) && checkoutOfferId.safeParse(explicit[2]).success) {
    return `/checkout/${explicit[1]}?offer=${explicit[2]}`;
  }
  const order = value?.match(/^\/checkout\/result\?order=([0-9a-f-]{36})$/i)?.[1];
  if (order) return `/checkout/result?order=${order}`;
  if (value && isAccountSettingsPath(value)) return accountSettingsPath;
  return value === "/admin" || isAdminSectionPath(value) ? value : "/account";
}

/** A plain /auth visit discards an abandoned intent; an Auth callback keeps it. */
export function prepareAuthReturn(search: string, hash: string, storage: Storage): void {
  const params = new URLSearchParams(search);
  if (params.has("next")) {
    const route = allowedAuthReturn(params.get("next"));
    if (route === "/account") {
      storage.removeItem(KEY);
      storage.removeItem(PENDING_KEY);
    } else storage.setItem(KEY, route);
    return;
  }
  const callback =
    params.has("code") ||
    params.has("error") ||
    params.has("error_description") ||
    new URLSearchParams(hash.replace(/^#/, "")).has("access_token") ||
    new URLSearchParams(hash.replace(/^#/, "")).has("error_description");
  const pendingSince = Number(storage.getItem(PENDING_KEY));
  const pending =
    Number.isFinite(pendingSince) && pendingSince > 0 && Date.now() - pendingSince < MAX_PENDING_MS;
  if (!callback && !pending) {
    storage.removeItem(KEY);
    storage.removeItem(PENDING_KEY);
  }
}

/** Supabase may remove the OAuth code from the URL before React mounts. */
export function markAuthCallbackPending(storage: Storage): void {
  storage.setItem(PENDING_KEY, String(Date.now()));
}

export function cancelAuthCallbackPending(storage: Storage): void {
  storage.removeItem(PENDING_KEY);
}

export function consumeAuthReturn(storage: Storage): AuthReturnRoute {
  const route = allowedAuthReturn(storage.getItem(KEY));
  storage.removeItem(KEY);
  storage.removeItem(PENDING_KEY);
  return route;
}
