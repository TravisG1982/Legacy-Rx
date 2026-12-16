import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { supabase } from "./client";

const expiredSessionCodes = new Set([
  "bad_jwt",
  "reauthentication_needed",
  "refresh_token_already_used",
  "refresh_token_not_found",
  "session_expired",
  "session_not_found",
]);

function requiresSignIn(status?: number, code?: string): boolean {
  return status === 401 || (code !== undefined && expiredSessionCodes.has(code));
}

export async function updatePassword({
  userId,
  password,
  currentPassword,
}: {
  userId: string;
  password: string;
  currentPassword?: string;
}) {
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    if (isAuthSessionMissingError(error) || requiresSignIn(error.status, error.code)) {
      return "sign-in-required";
    }
    throw error;
  }
  const session = data.session;
  if (session?.user.id !== userId) return "sign-in-required";

  const projectUrl = import.meta.env.VITE_SUPABASE_URL;
  const apiKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const url = new URL("auth/v1/user", `${projectUrl.replace(/\/+$/, "")}/`);
  // Bind the mutation to the session checked above even if another tab switches accounts.
  const response = await fetch(url, {
    method: "PUT",
    credentials: "omit",
    redirect: "error",
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ password, current_password: currentPassword }),
  });

  if (response.ok) return "saved";
  const body: { code?: string; error_code?: string } | null = await response
    .json()
    .catch(() => null);
  const code = body?.code ?? body?.error_code;
  if (requiresSignIn(response.status, code)) return "sign-in-required";
  switch (code) {
    case "current_password_required":
    case "current_password_mismatch":
    case "same_password":
    case "weak_password":
      return code;
    default:
      throw new Error("Password update failed.");
  }
}
