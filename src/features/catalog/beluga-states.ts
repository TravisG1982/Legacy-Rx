import { STATE_CODES } from "./legacyrx-data.ts";

// DC is in Beluga's branded coverage. Leave the existing Fuse list unchanged.
export const belugaStateCodes: Record<string, string> = {
  ...STATE_CODES,
  "District of Columbia": "DC",
};
export const belugaStates = Object.keys(belugaStateCodes).sort();
