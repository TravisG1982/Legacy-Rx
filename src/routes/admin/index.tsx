import { createFileRoute, getRouteApi, Navigate } from "@tanstack/react-router";
import { allowedAdminSections } from "@/features/admin/admin-navigation";

export const Route = createFileRoute("/admin/")({
  component: AdminIndex,
});

function AdminIndex() {
  const admin = getRouteApi("/admin").useLoaderData();
  const [first] = allowedAdminSections(admin);
  if (!first) return <p>No admin sections are assigned to this account.</p>;
  return <Navigate to={first.to} replace />;
}
