import { redirect } from "@tanstack/react-router";

// Old campaign links must never submit the visitor for a different treatment.
export function redirectToCatalog() {
  throw redirect({ to: "/medications", replace: true });
}
