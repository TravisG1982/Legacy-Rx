import type { BelugaEnvironment } from "./beluga-webhook.server";

const origins = {
  test: {
    form: "https://legacyrxweightlossstaging.belugahealth.com",
    booking: "https://bookingstaging.belugahealth.com",
  },
  live: {
    form: "https://legacyrxweightloss.belugahealth.com",
    booking: "https://booking.belugahealth.com",
  },
} as const;

function matchesVisit(
  value: unknown,
  origin: string,
  parameter: "visit" | "uuid",
  masterId: string,
): value is string {
  if (typeof value !== "string" || value.length > 8192 || !value.startsWith("https://"))
    return false;
  const url = URL.parse(value);
  if (!url || url.origin !== origin || url.username || url.password || url.pathname !== "/")
    return false;
  const ids = url.searchParams.getAll(parameter);
  return ids.length === 1 && ids[0] === masterId;
}

export function matchesBelugaForm(
  value: unknown,
  environment: BelugaEnvironment,
  masterId: string,
) {
  return matchesVisit(value, origins[environment].form, "visit", masterId);
}

export function matchesBelugaBooking(
  value: unknown,
  environment: BelugaEnvironment,
  masterId: string,
) {
  return matchesVisit(value, origins[environment].booking, "uuid", masterId);
}

export function hostedBelugaFormLink(environment: BelugaEnvironment, masterId: string) {
  const link = new URL(origins[environment].form);
  link.searchParams.set("visit", masterId);
  return link.href;
}

// Beluga confirms that the calendar is stable for the lifetime of the visit.
export function hostedBelugaBookingLink(environment: BelugaEnvironment, masterId: string) {
  return `${origins[environment].booking}?uuid=${encodeURIComponent(masterId)}`;
}
