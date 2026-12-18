import {
  availableRate,
  coversState,
  isPlanId,
  type PlanId,
  type PlanListing,
} from "@/features/catalog/monthly-plans";

const key = "legacyrx:monthly-preference";

const checkoutEmailKey = "legacyrx:checkout-email";

// Only a live guest needs an email to resume checkout in this tab. Never
// read a contact from an old program or persist the assessment answers.
export function rememberCheckoutEmail(email: string | null) {
  try {
    if (email) sessionStorage.setItem(checkoutEmailKey, email);
    else sessionStorage.removeItem(checkoutEmailKey);
  } catch {
    // Checkout will ask for the assessment again if storage is unavailable.
  }
}

export function guestCheckoutEmail() {
  try {
    return sessionStorage.getItem(checkoutEmailKey) ?? undefined;
  } catch {
    return undefined;
  }
}

// A public product preference is separate from a dose-specific checkout offer
// and from the legacy funnel's saved medication and plan.
export function rememberPreference(id: PlanId | null) {
  try {
    if (!isPlanId(id)) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, id);
  } catch {
    // The explicit card link still works with storage disabled.
  }
}

export function savedPreference() {
  try {
    const value = sessionStorage.getItem(key);
    return isPlanId(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function availabilityMessage(listing: PlanListing | undefined, state: string) {
  if (!listing?.rates.some((rate) => availableRate(rate)))
    return "This plan is currently unavailable. Choose another option to check its availability.";
  if (!state) return "Select your state to check prescribing and shipping coverage.";
  if (!coversState(listing, state))
    return "This plan is unavailable in your state. Check a different option.";
  return "This plan covers your state. You can continue to the assessment.";
}

// A sign-out in any tab must also reset any open assessment, including forms
// with a state selected but no saved medication.
const listeners = new Set<() => void>();
let revision = 0;
export const preferenceRevision = () => revision;
export function subscribeToReset(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function clearPlanSelection() {
  rememberPreference(null);
  rememberCheckoutEmail(null);
  revision++;
  listeners.forEach((listener) => listener());
}

// A guest signing in can resume their choice. A different account must start
// with an empty form, even when the auth change comes from another tab.
export function createPlanSessionHandler(onClear: () => void) {
  let previousUser: string | undefined;
  return (event: string, session: { user: { id: string } } | null) => {
    const nextUser = session?.user.id;
    if (event === "SIGNED_OUT" || (previousUser && previousUser !== nextUser)) {
      const hadPreference = !!savedPreference();
      clearPlanSelection();
      if (hadPreference) onClear();
    }
    previousUser = nextUser;
  };
}
