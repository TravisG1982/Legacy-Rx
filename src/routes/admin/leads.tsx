import { createFileRoute } from "@tanstack/react-router";
import { canViewAdminSection } from "@/features/admin/admin-navigation";
import { adminSectionPending } from "@/features/admin/admin-pending-options";
import { LeadsPage } from "@/features/admin/LeadsPage";
import { listFunnelLeads } from "@/features/leads/leads.functions";

export const Route = createFileRoute("/admin/leads")({
  head: () => ({
    meta: [
      { title: "Funnel Leads - LegacyRX" },
      { name: "description", content: "Private internal view of LegacyRX funnel leads." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  ...adminSectionPending,
  loader: async ({ parentMatchPromise }) => {
    const admin = (await parentMatchPromise).loaderData;
    return canViewAdminSection(admin, "/admin/leads") ? listFunnelLeads() : null;
  },
  errorComponent: () => (
    <div style={{ padding: 40, textAlign: "center" }}>Something went wrong loading leads.</div>
  ),
  component: LeadsPage,
});
