import { createFileRoute, Outlet, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AdminAccessFrame } from "@/features/admin/AdminAccessFrame";
import { AdminGate } from "@/features/admin/AdminGate";
import { AdminWorkspacePending } from "@/features/admin/AdminPending";
import { AdminWorkspace } from "@/features/admin/AdminWorkspace";
import { supabase } from "@/integrations/supabase/client";
import { getAdminStatus } from "@/features/admin/admin-access.functions";

export const Route = createFileRoute("/admin")({
  ssr: false,
  staticData: { layout: "chromeless" },
  head: () => ({
    meta: [{ title: "Admin - LegacyRX" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  gcTime: 0,
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: AdminWorkspacePending,
  shouldReload: ({ cause }) => cause !== "stay",
  loader: { handler: () => getAdminStatus(), staleReloadMode: "blocking" },
  errorComponent: () => (
    <AdminAccessFrame title="Could not check admin access">
      <button type="button" className="btn btn-ghost" onClick={() => window.location.reload()}>
        Reload page
      </button>
    </AdminAccessFrame>
  ),
  component: AdminLayout,
});

function AdminLayout() {
  const admin = Route.useLoaderData();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  useEffect(() => {
    if (admin.state === "signed_out") return;
    const { data } = supabase.auth.onAuthStateChange((event) => {
      // The local session can end even when the server responds with a sign-out error.
      if (event === "SIGNED_OUT") {
        void router.invalidate({ forcePending: true });
      }
    });
    return () => data.subscription.unsubscribe();
  }, [admin.state, router]);

  async function signOut() {
    setSigningOut(true);
    setSignOutError(null);
    try {
      const { error: authError } = await supabase.auth.signOut();
      if (authError) throw authError;
    } catch {
      setSignOutError("Could not sign out. Please try again.");
    } finally {
      setSigningOut(false);
    }
  }

  if (admin.state !== "ready") {
    return (
      <AdminGate
        key={admin.state}
        status={admin}
        signingOut={signingOut}
        signOutError={signOutError}
        onSignOut={() => void signOut()}
      />
    );
  }

  return (
    <AdminWorkspace
      admin={admin}
      accountAction={
        <button
          type="button"
          disabled={signingOut}
          className="btn btn-ghost min-h-14 min-w-40"
          onClick={() => void signOut()}
        >
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
      }
    >
      {signOutError && (
        <p role="alert" className="mx-auto max-w-7xl px-5 pt-3">
          {signOutError}
        </p>
      )}
      <Outlet />
    </AdminWorkspace>
  );
}
