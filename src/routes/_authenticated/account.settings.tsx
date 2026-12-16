import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { AccountSettingsPage } from "@/features/account/AccountSettingsPage";

const authRoute = getRouteApi("/_authenticated");

export const Route = createFileRoute("/_authenticated/account/settings")({
  head: () => ({
    meta: [{ title: "Account settings - LegacyRX" }, { name: "robots", content: "noindex" }],
  }),
  component: AccountSettingsRoute,
});

function AccountSettingsRoute() {
  const { user } = authRoute.useLoaderData();
  return <AccountSettingsPage key={user.id} user={user} />;
}
