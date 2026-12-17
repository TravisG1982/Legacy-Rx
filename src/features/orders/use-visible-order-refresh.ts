import { useEffect, useRef } from "react";

const REFRESH_INTERVAL_MS = 60_000;

export function useVisibleOrderRefresh(refresh: () => Promise<void>) {
  const latestRefresh = useRef(refresh);
  useEffect(() => {
    latestRefresh.current = refresh;
  }, [refresh]);

  useEffect(() => {
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    function schedule() {
      clearTimeout(timer);
      if (!disposed && document.visibilityState === "visible") {
        timer = setTimeout(() => void tick(), REFRESH_INTERVAL_MS);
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

    schedule();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, []);
}
