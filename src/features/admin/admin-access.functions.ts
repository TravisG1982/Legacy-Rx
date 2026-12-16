import { createServerFn } from "@tanstack/react-start";

export const getAdminStatus = createServerFn({ method: "GET" }).handler(async () => {
  const { adminStatus, auditAdminAction } = await import("./admin-access.server");
  const { userId, ...status } = await adminStatus();
  await auditAdminAction(
    userId ?? null,
    "get_admin_status",
    "admin_access",
    null,
    status.state === "ready" ? "success" : "denied",
  );
  return status;
});
