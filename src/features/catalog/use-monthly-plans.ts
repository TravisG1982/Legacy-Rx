import { useSyncExternalStore } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { PlanListing } from "./monthly-plans";
import { getMonthlyPlans } from "./pricing.functions";

export const monthlyPlansKey = ["public-monthly-plans"] as const;

type MonthlyQuery = Pick<UseQueryResult<PlanListing[]>, "data" | "fetchStatus" | "status">;

// Cached results can still be present during revalidation, on error and offline.
// Neither a price nor permission to start an assessment may use those results.
export function currentListings(
  query: MonthlyQuery,
  online: boolean,
): {
  status: "offline" | "checking" | "failed" | "ready";
  listings?: PlanListing[];
} {
  if (!online || query.fetchStatus === "paused") return { status: "offline" };
  if (query.fetchStatus === "fetching" || query.status === "pending") return { status: "checking" };
  if (query.status === "error") return { status: "failed" };
  return { status: "ready", listings: query.data };
}

// React Query may start online even if this tab was opened offline. Listen
// for the first reconnect as well as for later network changes.
function subscribeToNetwork(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}
const browserOnline = () => navigator.onLine !== false;
const serverOnline = () => true;

export function useMonthlyPlans() {
  const online = useSyncExternalStore(subscribeToNetwork, browserOnline, serverOnline);
  const query = useQuery({
    queryKey: monthlyPlansKey,
    enabled: online,
    queryFn: () => getMonthlyPlans(),
    staleTime: 0,
    refetchInterval: 60_000,
    retry: false,
  });
  return { ...currentListings(query, online), retry: query.refetch };
}
