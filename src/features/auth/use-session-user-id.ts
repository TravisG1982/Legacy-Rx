import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

// Undefined while restoring the session, null for guests. The server checks ownership.
export function useSessionUser() {
  const [user, setUser] = useState<{ id: string; email?: string } | null>();
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session ? { id: session.user.id, email: session.user.email } : null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return user;
}

export function useSessionUserId() {
  const user = useSessionUser();
  return user && user.id;
}
