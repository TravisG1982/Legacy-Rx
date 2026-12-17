const creationErrorLabels = {
  timeout: "Beluga request timed out.",
  access_denied: "Beluga denied API access.",
  network_error: "Could not reach Beluga.",
  http_error: "Beluga returned an HTTP error.",
  invalid_response: "Beluga returned an unexpected response.",
  request_rejected: "Beluga rejected the visit request.",
  duplicate_master_id: "Beluga reported an existing visit. Its details need verification.",
} as const;

export type BelugaCreationErrorCode = keyof typeof creationErrorLabels;

export function belugaCreationErrorLabel(code: string | null) {
  if (!code || !Object.hasOwn(creationErrorLabels, code)) return null;
  return creationErrorLabels[code as BelugaCreationErrorCode];
}
