import { createFileRoute } from "@tanstack/react-router";
import { AccountPage } from "@/features/account/AccountPage";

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
  component: AccountPage,
});
