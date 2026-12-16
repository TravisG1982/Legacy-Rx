import { Link } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";
import type { ReactNode } from "react";
import { LoadingState } from "@/components/PageLoading";
import { Skeleton } from "@/components/ui/skeleton";
import { AccountPasswordForm } from "./AccountPasswordForm";

function PasswordPanel({ children }: { children: ReactNode }) {
  return (
    <section className="co-box mt-5" aria-labelledby="account-password">
      <h2 id="account-password" className="mb-2 text-lg">
        Password
      </h2>
      {children}
    </section>
  );
}

export function AccountSettingsPending() {
  return (
    <PasswordPanel>
      <LoadingState label="Loading account settings" className="grid max-w-md gap-4">
        <Skeleton className="h-5 w-60 max-w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="mt-10 h-12 w-40 rounded-full" />
      </LoadingState>
    </PasswordPanel>
  );
}

export function AccountSettingsPage({ user }: { user: User }) {
  return (
    <PasswordPanel>
      {user.email && user.email_confirmed_at ? (
        <AccountPasswordForm userId={user.id} email={user.email} />
      ) : (
        <p className="lx-muted m-0" role="alert">
          Sign in with a verified email address to manage your password.{" "}
          <Link to="/account" className="underline">
            Back to orders
          </Link>
        </p>
      )}
    </PasswordPanel>
  );
}
