import { createFileRoute, getRouteApi, useRouter } from "@tanstack/react-router";
import { canViewAdminSection } from "@/features/admin/admin-navigation";
import { adminSectionPending } from "@/features/admin/admin-pending-options";
import { adminListPricing } from "@/features/catalog/pricing.functions";
import { BrandedPricingTable } from "@/features/catalog/BrandedPricingTable";
import { hasAdminPermission } from "@/features/admin/admin-policy";

const adminRoute = getRouteApi("/admin");

export const Route = createFileRoute("/admin/pricing")({
  head: () => ({
    meta: [
      { title: "Pricing Admin - LegacyRX" },
      { name: "description", content: "Private internal LegacyRX pricing administration." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  ...adminSectionPending,
  loader: async ({ parentMatchPromise }) => {
    const admin = (await parentMatchPromise).loaderData;
    return canViewAdminSection(admin, "/admin/pricing") ? adminListPricing() : null;
  },
  errorComponent: () => (
    <div style={{ padding: 40, textAlign: "center" }}>Something went wrong loading pricing.</div>
  ),
  component: PricingPage,
});

function PricingPage() {
  const pricing = Route.useLoaderData();
  const admin = adminRoute.useLoaderData();
  if (!pricing) return <p>Pricing access is not assigned to this account.</p>;
  return (
    <PricingDashboard pricing={pricing} canEdit={hasAdminPermission(admin, "manage_pricing")} />
  );
}

function PricingDashboard({
  pricing,
  canEdit,
}: {
  pricing: Awaited<ReturnType<typeof adminListPricing>>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const { monthly, error } = pricing;
  return (
    <div style={{ padding: "28px 18px", maxWidth: 1080, margin: "0 auto" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <h1 style={{ fontSize: "1.4rem", margin: 0 }}>Product Pricing</h1>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn btn-ghost" onClick={() => router.invalidate()}>
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div
          style={{
            marginTop: 16,
            padding: 12,
            border: "1px solid #f0c2bd",
            background: "#fdf2f1",
            borderRadius: 8,
            color: "#b3261e",
            fontSize: ".9rem",
          }}
        >
          {error}
        </div>
      )}

      <BrandedPricingTable prices={monthly} editable={canEdit} />
    </div>
  );
}
