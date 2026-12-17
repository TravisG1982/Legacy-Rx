export type AdminPermission =
  | "view_orders"
  | "manage_order_notes"
  | "export_orders"
  | "manage_order_refunds"
  | "view_leads"
  | "delete_leads"
  | "view_pricing";
export type AdminRole = "owner" | "staff";
export type PermissionFlags = Record<AdminPermission, boolean>;

type AdminAssignment = { role: AdminRole; permissions: PermissionFlags };

export type AdminStatus =
  | { state: "signed_out" }
  | { state: "forbidden" }
  | ({ state: "mfa_required"; hasVerifiedAuthenticator: boolean } & AdminAssignment)
  | ({ state: "ready" } & AdminAssignment);

export function hasAdminPermission(
  admin: AdminStatus | undefined,
  permission: AdminPermission | "manage_staff" | "manage_pricing",
): boolean {
  if (admin?.state !== "ready") return false;
  if (permission === "manage_staff" || permission === "manage_pricing")
    return admin.role === "owner";
  return admin.permissions[permission];
}

export function effectivePermissions(role: AdminRole, flags: PermissionFlags): PermissionFlags {
  return role === "owner"
    ? {
        view_orders: true,
        manage_order_notes: true,
        export_orders: true,
        manage_order_refunds: true,
        view_leads: true,
        delete_leads: true,
        view_pricing: true,
      }
    : { ...flags };
}

export function hasVerifiedTotp(claims: {
  aal?: string;
  amr?: Array<{ method?: string } | string>;
}): boolean {
  return (
    claims.aal === "aal2" &&
    Boolean(claims.amr?.some((item) => (typeof item === "string" ? item : item.method) === "totp"))
  );
}
