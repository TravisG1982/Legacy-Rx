import { consultationFee } from "./branded-pricing";

export const monthlyPlans = [
  {
    id: "wegovy-injection",
    name: "Wegovy",
    form: "Injection",
    description: "An injectable option in a prefilled pen.",
  },
  {
    id: "wegovy-tablet",
    name: "Wegovy",
    form: "Tablet",
    description: "The oral form of Wegovy, taken as a tablet.",
  },
  {
    id: "zepbound-injection",
    name: "Zepbound",
    form: "Injection",
    description: "An injectable option supplied in a KwikPen.",
  },
  {
    id: "foundayo-tablet",
    name: "Foundayo",
    form: "Tablet",
    description: "An oral tablet for weight management.",
  },
] as const;

export type MonthlyPlan = (typeof monthlyPlans)[number];
export type PlanId = MonthlyPlan["id"];

export function isPlanId(value: unknown): value is PlanId {
  return monthlyPlans.some((plan) => plan.id === value);
}

export type MonthlyRate = {
  strength: string;
  starting: boolean;
  amountCents: number | null;
  states: readonly string[];
};

export type PlanListing = {
  id: PlanId;
  rates: MonthlyRate[];
};

export function availableRate(
  rate: MonthlyRate | undefined,
  state?: string,
): rate is MonthlyRate & { amountCents: number } {
  return !!rate && rate.amountCents !== null && (!state || rate.states.includes(state));
}

export function startingRate(listing: PlanListing | undefined) {
  return listing?.rates.find((rate) => rate.starting);
}

export function hasStartingRate(listing: PlanListing | undefined, state?: string) {
  return availableRate(startingRate(listing), state);
}

export const doseDisclosure = "A licensed clinician determines your dose after consultation.";
export const planContents = `Each monthly price includes the ${consultationFee} online consultation, prescription medication if approved, prescription management, pharmacy fulfillment, standard shipping and customer support. There are no additional mandatory fees.`;

export function coversState(listing: PlanListing | undefined, state: string) {
  return !!state && hasStartingRate(listing, state);
}
