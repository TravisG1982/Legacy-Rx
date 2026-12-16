import { createFileRoute, Outlet, redirect, useRouterState } from "@tanstack/react-router";
import { AccountFrame } from "@/features/account/AccountFrame";
import { AccountOrdersPending } from "@/features/account/AccountOrdersPanel";
import { AccountSettingsPending } from "@/features/account/AccountSettingsPage";
import { accountSignInPath, isAccountSettingsPath } from "@/features/auth/auth-return";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  gcTime: 0,
  pendingComponent: AuthenticatedPending,
  shouldReload: ({ cause }) => cause !== "stay",
  loader: {
    staleReloadMode: "blocking",
    handler: async ({ location }) => {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) {
        throw redirect({ href: accountSignInPath(location.pathname) });
      }
      return { user: data.user };
    },
  },
  component: () => <Outlet />,
});

function AuthenticatedPending() {
  const settings = useRouterState({
    select: (state) => isAccountSettingsPath(state.location.pathname),
  });
  return (
    <AccountFrame>{settings ? <AccountSettingsPending /> : <AccountOrdersPending />}</AccountFrame>
  );
}
