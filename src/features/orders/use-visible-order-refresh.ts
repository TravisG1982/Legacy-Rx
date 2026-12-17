import { useEffect, useRef } from "react";

export const ORDER_REFRESH_INTERVAL_MS = 60_000;

export function useVisibleOrderRefresh(
  refresh: () => Promise<void>,
  intervalMs: number | null = ORDER_REFRESH_INTERVAL_MS,
) {
  const latestRefresh = useRef(refresh);
  useEffect(() => {
    latestRefresh.current = refresh;
  }, [refresh]);

  useEffect(() => {
    if (intervalMs === null) return;
    const delay = intervalMs;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    function schedule() {
      clearTimeout(timer);
      if (!disposed && document.visibilityState === "visible") {
        timer = setTimeout(() => void tick(), delay);
      }
    }

    async function tick() {
      if (disposed || inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        await latestRefresh.current();
      } finally {
        inFlight = false;
        schedule();
      }
    }

    function visibilityChanged() {
      clearTimeout(timer);
      if (document.visibilityState === "visible") void tick();
    }

    function restored(event: PageTransitionEvent) {
      // Back from a hosted form or calendar can restore the whole page from cache.
      if (event.persisted) void tick();
    }

    schedule();
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("pageshow", restored);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("pageshow", restored);
    };
  }, [intervalMs]);
}
