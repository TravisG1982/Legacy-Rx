import { createFileRoute } from "@tanstack/react-router";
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
  ssr: false,
  loader: ({ context: { admin } }) =>
    admin.state === "ready" && admin.permissions?.view_leads ? listFunnelLeads() : null,
  errorComponent: () => (
    <div style={{ padding: 40, textAlign: "center" }}>Something went wrong loading leads.</div>
  ),
  component: LeadsPage,
});
