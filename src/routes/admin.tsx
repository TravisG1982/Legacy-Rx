import { createFileRoute, Link, Outlet, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { AdminGate } from "@/features/admin/AdminGate";
import { supabase } from "@/integrations/supabase/client";
import { getAdminStatus } from "@/features/admin/admin-access.functions";
import { allowedAdminSections } from "@/features/admin/admin-navigation";

export const Route = createFileRoute("/admin")({
  ssr: false,
  staticData: { layout: "chromeless" },
  head: () => ({
    meta: [{ title: "Admin - LegacyRX" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  staleTime: 0,
  beforeLoad: async () => ({ admin: await getAdminStatus() }),
  errorComponent: () => (
    <p className="m-8" role="alert">
      Could not check admin access. Please reload the page.
    </p>
  ),
  component: AdminLayout,
});

function AdminLayout() {
  const { admin } = Route.useRouteContext();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState(false);

  async function signOut() {
    setSigningOut(true);
    setError(false);
    try {
      const { error: authError } = await supabase.auth.signOut();
      if (authError) throw authError;
      await router.invalidate();
    } catch {
      setError(true);
    } finally {
      setSigningOut(false);
    }
  }

  if (admin.state !== "ready") return <AdminGate status={admin} />;

  return (
    <div className="min-h-screen bg-cream-warm/40">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 pt-5">
          <Link to="/admin" className="text-xl font-semibold text-burgundy-deep">
            LegacyRX Admin
          </Link>
          <button
            type="button"
            disabled={signingOut}
            className="btn btn-ghost"
            onClick={() => void signOut()}
          >
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
          <nav aria-label="Admin sections" className="flex w-full gap-5 overflow-x-auto">
            {allowedAdminSections(admin).map(({ to, label }) => (
              <Link
                key={to}
                to={to}
                preload={false}
                activeOptions={{ exact: true }}
                className="border-b-2 border-transparent px-1 py-3 text-sm font-medium whitespace-nowrap text-burgundy-deep"
                activeProps={{ className: "border-burgundy font-semibold", "aria-current": "page" }}
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      {error && (
        <p role="alert" className="mx-auto max-w-7xl px-5 pt-3">
          Could not sign out. Please try again.
        </p>
      )}
      <section className="mx-auto max-w-7xl px-5 py-7">
        <Outlet />
      </section>
    </div>
  );
}
