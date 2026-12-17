import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

// Undefined while restoring the session, null for guests. The server checks ownership.
export function useSessionUserId() {
  const [userId, setUserId] = useState<string | null>();
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user.id ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return userId;
}
