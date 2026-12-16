import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { canViewAdminSection } from "@/features/admin/admin-navigation";
import { adminSectionPending } from "@/features/admin/admin-pending-options";
import {
  changeAdminStaff,
  listAdminStaff,
  type ChangeStaffInput,
} from "@/features/admin/admin-staff.functions";
import type { AdminPermission, PermissionFlags } from "@/features/admin/admin-policy";

const permissionLabels = {
  view_orders: "View orders",
  manage_order_notes: "View and add order notes",
  export_orders: "Export orders",
  manage_order_refunds: "Issue Stripe Sandbox refunds",
  view_leads: "View leads and export",
  delete_leads: "Delete leads",
  view_pricing: "View pricing",
} satisfies Record<AdminPermission, string>;
const noPermissions: PermissionFlags = {
  view_orders: false,
  manage_order_notes: false,
  export_orders: false,
  manage_order_refunds: false,
  view_leads: false,
  delete_leads: false,
  view_pricing: false,
};
const permissionKeys = Object.keys(permissionLabels) as AdminPermission[];

export const Route = createFileRoute("/admin/staff")({
  ...adminSectionPending,
  loader: async ({ parentMatchPromise }) => {
    const admin = (await parentMatchPromise).loaderData;
    return canViewAdminSection(admin, "/admin/staff") ? listAdminStaff() : null;
  },
  component: StaffPage,
  errorComponent: () => <p role="alert">Could not load staff access. Please reload the page.</p>,
});

type Staff = NonNullable<Awaited<ReturnType<typeof listAdminStaff>>>[number];

function StaffPage() {
  const staff = Route.useLoaderData();
  if (!staff) return <p>Only owners can manage staff access.</p>;
  return <StaffAccess staff={staff} />;
}

function StaffAccess({ staff }: { staff: Staff[] }) {
  const router = useRouter();
  const changeStaff = useServerFn(changeAdminStaff);
  const [email, setEmail] = useState("");
  const [permissions, setPermissions] = useState(noPermissions);
  const [editing, setEditing] = useState<Staff>();
  const [revoking, setRevoking] = useState<Staff>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();

  async function apply(data: ChangeStaffInput) {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      await changeStaff({ data });
      setEmail("");
      setEditing(undefined);
      setRevoking(undefined);
      setPermissions(noPermissions);
      setNotice({ error: false, text: "Staff access updated." });
      await router.invalidate({ sync: true });
    } catch (error) {
      setNotice({
        error: true,
        text: error instanceof Error ? error.message : "Could not update staff access.",
      });
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editing) {
      void apply({
        action: "update",
        userId: editing.user_id,
        version: editing.updated_at,
        permissions,
      });
    } else {
      void apply({ action: "grant", email, permissions });
    }
  }

  function toggle(permission: AdminPermission, checked: boolean) {
    setPermissions((current) => ({
      ...current,
      [permission]: checked,
      ...(permission === "view_leads" && !checked ? { delete_leads: false } : {}),
      ...(permission === "view_orders" && !checked
        ? { manage_order_notes: false, export_orders: false, manage_order_refunds: false }
        : {}),
    }));
  }

  return (
    <>
      <h1 className="mb-2 text-2xl font-semibold">Team access</h1>
      <p className="mb-5 text-sm lx-muted">
        Staff need an existing verified LegacyRX account and an authenticator.
      </p>
      <form onSubmit={submit} className="max-w-2xl rounded-lg border border-line bg-white p-5">
        <fieldset disabled={busy || !!revoking} className="grid gap-4">
          <legend className="mb-3 font-semibold">
            {editing ? `Edit access for ${editing.email}` : "Grant staff access"}
          </legend>
          {!editing && (
            <label className="grid gap-1.5 text-sm">
              Verified account email
              <input
                className="rounded-md border border-line px-3 py-2"
                autoComplete="off"
                type="email"
                value={email}
                maxLength={254}
                required
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
          )}
          <div className="flex flex-wrap gap-x-5 gap-y-3">
            {permissionKeys.map((permission) => (
              <label className="flex items-center gap-2 text-sm" key={permission}>
                <input
                  type="checkbox"
                  className="accent-burgundy"
                  checked={permissions[permission]}
                  disabled={
                    (permission === "delete_leads" && !permissions.view_leads) ||
                    (["manage_order_notes", "export_orders", "manage_order_refunds"].includes(
                      permission,
                    ) &&
                      !permissions.view_orders)
                  }
                  onChange={(event) => toggle(permission, event.target.checked)}
                />
                {permissionLabels[permission]}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-primary">
              {editing ? "Save access" : "Grant access"}
            </button>
            {editing && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setEditing(undefined);
                  setPermissions(noPermissions);
                }}
              >
                Cancel edit
              </button>
            )}
          </div>
        </fieldset>
      </form>
      {notice && (
        <p className="mt-3" role={notice.error ? "alert" : "status"}>
          {notice.text}
        </p>
      )}
      <h2 className="mb-3 mt-7 text-lg font-semibold">Assigned staff</h2>
      {staff.length === 0 ? (
        <p>No staff assignments yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-white">
          {staff.map((member) => (
            <li key={member.user_id} className="px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="break-all font-semibold">{member.email}</p>
                  <p className="text-sm lx-muted">
                    {permissionKeys
                      .filter((key) => member[key])
                      .map((key) => permissionLabels[key])
                      .join(", ") || "No sections assigned"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy || !!revoking}
                    onClick={() => {
                      setEditing(member);
                      setPermissions({
                        view_orders: member.view_orders,
                        manage_order_notes: member.manage_order_notes,
                        export_orders: member.export_orders,
                        manage_order_refunds: member.manage_order_refunds,
                        view_leads: member.view_leads,
                        delete_leads: member.delete_leads,
                        view_pricing: member.view_pricing,
                      });
                      setNotice(undefined);
                    }}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy || !!revoking}
                    onClick={() => {
                      setRevoking(member);
                      setNotice(undefined);
                    }}
                  >
                    Revoke
                  </button>
                </div>
              </div>
              {revoking?.user_id === member.user_id && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <span>Remove admin access for {member.email}?</span>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() =>
                      void apply({
                        action: "revoke",
                        userId: member.user_id,
                        version: member.updated_at,
                      })
                    }
                  >
                    Confirm revoke
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() => setRevoking(undefined)}
                  >
                    Keep access
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
