import { getRequest } from "@tanstack/react-start/server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export async function checkoutViewer() {
  const auth = getRequest().headers.get("authorization");
  if (!auth) return null;

  const token = /^Bearer (\S+)$/i.exec(auth)?.[1];
  if (!token) throw new Error("Sign in with a verified email to continue.");

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  const { user } = data;
  const email = user?.email?.trim().toLowerCase();
  if (error || !user?.email_confirmed_at || !email)
    throw new Error("Sign in with a verified email to continue.");
  return { id: user.id, email };
}

export function isSandboxViewer(viewer: Awaited<ReturnType<typeof checkoutViewer>>) {
  return !!viewer && viewer.email === process.env.STRIPE_TEST_ALLOWED_EMAIL?.trim().toLowerCase();
}
