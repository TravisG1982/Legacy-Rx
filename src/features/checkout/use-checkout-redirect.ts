import { useEffect, useRef } from "react";

// A response can arrive after the patient leaves the page or switches accounts.
// Only the checkout action that is still on screen may open a private URL.
export function useCheckoutRedirect() {
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  return (url: string) => {
    if (active.current) window.location.assign(url);
  };
}
