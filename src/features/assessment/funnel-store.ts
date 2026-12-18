export type FunnelStep = 1 | 2 | 3;

const KEY = "legacyrx-funnel";
const LEGACY_PROMO_KEY = "legacyrx-promo";

export function purgeLegacyPromo() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(LEGACY_PROMO_KEY);
  } catch {
    // Browser storage may be unavailable.
  }
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { coupon?: unknown };
      if ("coupon" in parsed) {
        delete parsed.coupon;
        sessionStorage.setItem(KEY, JSON.stringify(parsed));
      }
    }
  } catch {
    // Browser storage may be unavailable.
  }
}
