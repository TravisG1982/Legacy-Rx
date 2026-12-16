import type { AdminStatus } from "./admin-access.server";

const sections = [
  { to: "/admin/orders", label: "Orders", permission: "view_orders" },
  { to: "/admin/leads", label: "Leads", permission: "view_leads" },
  { to: "/admin/pricing", label: "Pricing", permission: "view_pricing" },
  { to: "/admin/staff", label: "Team access", permission: "manage_staff" },
] as const;

export type AdminSectionPath = (typeof sections)[number]["to"];

export function isAdminSectionPath(path: string | null): path is AdminSectionPath {
  return sections.some((section) => section.to === path);
}

export function allowedAdminSections(admin: AdminStatus) {
  if (admin.state !== "ready") return [];
  return sections.filter(({ permission }) =>
    permission === "manage_staff" ? admin.role === "owner" : admin.permissions?.[permission],
  );
}
