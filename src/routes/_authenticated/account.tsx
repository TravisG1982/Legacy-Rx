import { createFileRoute, getRouteApi, Outlet, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AccountFrame } from "@/features/account/AccountFrame";
import { getMyAccountAccess } from "@/features/account/account.functions";
import { accountSignInPath } from "@/features/auth/auth-return";
import { supabase } from "@/integrations/supabase/client";

const authRoute = getRouteApi("/_authenticated");

export const Route = createFileRoute("/_authenticated/account")({
  head: () => ({
    meta: [
      { title: "My account - LegacyRX" },
      { name: "description", content: "Your LegacyRX orders and their status." },
      { property: "og:title", content: "My account - LegacyRX" },
      { property: "og:description", content: "Your LegacyRX orders and their status." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  gcTime: 0,
  shouldReload: ({ cause }) => cause !== "stay",
  loader: {
    staleReloadMode: "blocking",
    handler: async ({ parentMatchPromise }) => {
      const parent = await parentMatchPromise;
      const user = parent.loaderData?.user;
      const verifiedUserId = user?.email_confirmed_at ? user.id : null;
      const access = verifiedUserId ? await getMyAccountAccess().catch(() => null) : null;
      return {
        verifiedUserId,
        hasAdminRole: access?.userId === verifiedUserId && access.hasAdminRole,
      };
    },
  },
  component: AccountRoute,
});

function AccountRoute() {
  const { user } = authRoute.useLoaderData();
  const access = Route.useLoaderData();
  return (
    <AccountLayout
      key={user.id}
      userId={user.id}
      email={user.email}
      hasAdminRole={access.hasAdminRole}
    />
  );
}

function AccountLayout({
  userId,
  email,
  hasAdminRole,
}: {
  userId: string;
  email?: string;
  hasAdminRole: boolean;
}) {
  const router = useRouter();
  const headerSignOut = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || (event === "INITIAL_SESSION" && !session)) {
        const signIn = accountSignInPath(router.state.location.pathname);
        void router.navigate({ href: headerSignOut.current ? "/" : signIn, replace: true });
      } else if (session && session.user.id !== userId) {
        void router.invalidate({ forcePending: true });
      }
    });
    return () => data.subscription.unsubscribe();
  }, [router, userId]);

  async function signOut() {
    if (headerSignOut.current) return;
    headerSignOut.current = true;
    setSigningOut(true);
    setNotice(null);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    } catch {
      setNotice("Could not sign out. Please try again.");
    } finally {
      headerSignOut.current = false;
      setSigningOut(false);
    }
  }

  return (
    <AccountFrame
      email={email}
      hasAdminRole={hasAdminRole}
      notice={notice}
      onSignOut={() => void signOut()}
      signingOut={signingOut}
    >
      <Outlet />
    </AccountFrame>
  );
}
