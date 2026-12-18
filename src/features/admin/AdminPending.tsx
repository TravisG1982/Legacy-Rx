import { useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { LoadingState } from "@/components/PageLoading";
import { Skeleton } from "@/components/ui/skeleton";
import { AdminOrderSummary } from "./orders/AdminOrderSummary";
import { AdminWorkspace } from "./AdminWorkspace";
import { isAdminSectionPath, type AdminSectionPath } from "./admin-navigation";

function TablePlaceholder({ minWidth, columns }: { minWidth: string; columns: number }) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-white">
      <div style={{ minWidth }}>
        <div className="h-11 border-b border-line bg-cream-warm" />
        {[0, 1, 2, 3].map((row) => (
          <div
            key={row}
            className="grid gap-5 border-b border-line px-4 py-4 last:border-b-0"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: columns }, (_, column) => (
              <Skeleton key={column} className="h-4 w-4/5" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function OrdersPending() {
  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold">Orders</h1>
      <AdminOrderSummary initialPeriod={{ from: "", through: "" }} />
      <LoadingState label="Loading orders">
        <div className="order-toolbar mb-4">
          <div className="grid grid-cols-[1fr_1.5fr] gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_15rem] sm:gap-4">
            {["col-span-2 sm:col-span-1", "", ""].map((span, i) => (
              <div key={i} className={span}>
                <Skeleton className="mb-1.5 h-5 w-3/5" />
                <Skeleton className="h-[42px] rounded-lg" />
              </div>
            ))}
          </div>
          <div className="flex w-full max-w-88 gap-2 sm:gap-3 lg:w-88">
            {[0, 1, 2].map((id) => (
              <Skeleton key={id} className="h-[42px] flex-1 rounded-full" />
            ))}
          </div>
        </div>
        <div className="hidden lg:block">
          <TablePlaceholder minWidth="0" columns={7} />
        </div>
        <div className="grid gap-3 lg:hidden">
          {[0, 1].map((id) => (
            <div
              key={id}
              className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-white p-4"
            >
              <Skeleton className="h-10" />
              <Skeleton className="h-9 w-20 justify-self-end" />
              <Skeleton className="col-span-2 h-5 w-3/5" />
              {[0, 1, 2, 3].map((field) => (
                <Skeleton key={field} className="h-14" />
              ))}
            </div>
          ))}
        </div>
      </LoadingState>
    </>
  );
}

function LeadsPending() {
  return (
    <>
      <h1 className="text-2xl font-semibold">Leads</h1>
      <LoadingState label="Loading leads" className="space-y-5 px-5 pt-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Skeleton className="h-5 w-36" />
          <div className="flex w-full flex-wrap gap-2.5 xl:w-auto">
            <Skeleton className="h-14 w-full rounded-full sm:w-60" />
            <Skeleton className="h-12 w-24 rounded-full" />
          </div>
        </div>
        <TablePlaceholder minWidth="52rem" columns={7} />
      </LoadingState>
    </>
  );
}

function PricingPending() {
  return (
    <div className="mx-auto max-w-[1080px] px-[18px] py-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-[1.4rem]">Product Pricing</h1>
          <Skeleton className="mt-2 h-4 w-96 max-w-full" aria-hidden="true" />
        </div>
        <Skeleton className="h-14 w-28 rounded-full" aria-hidden="true" />
      </div>
      <LoadingState label="Loading pricing" className="mt-[18px]">
        <TablePlaceholder minWidth="36rem" columns={4} />
      </LoadingState>
    </div>
  );
}

function StaffPending() {
  return (
    <>
      <h1 className="mb-2 text-2xl font-semibold">Team access</h1>
      <Skeleton className="mb-5 h-5 w-96 max-w-full" aria-hidden="true" />
      <LoadingState
        label="Loading team access"
        className="grid max-w-2xl gap-4 rounded-lg border border-line bg-white p-5"
      >
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-10 w-full" />
        <div className="flex flex-wrap gap-3">
          {[0, 1, 2, 3].map((item) => (
            <Skeleton key={item} className="h-5 w-26" />
          ))}
        </div>
        <Skeleton className="h-12 w-32 rounded-full" />
      </LoadingState>
    </>
  );
}

const pendingBySection = {
  "/admin/orders": OrdersPending,
  "/admin/leads": LeadsPending,
  "/admin/pricing": PricingPending,
  "/admin/staff": StaffPending,
} satisfies Record<AdminSectionPath, () => ReactNode>;

export function AdminSectionPending() {
  const pathname = useRouterState({
    select: (state) => state.location.pathname.replace(/\/$/, ""),
  });
  if (!isAdminSectionPath(pathname)) return null;
  const Pending = pendingBySection[pathname];
  return <Pending />;
}

export function AdminWorkspacePending() {
  const atIndex = useRouterState({
    select: (state) => state.location.pathname.replace(/\/$/, "") === "/admin",
  });
  return (
    <AdminWorkspace>
      {atIndex ? (
        <p role="status" className="lx-muted text-sm">
          Loading admin workspace…
        </p>
      ) : (
        <AdminSectionPending />
      )}
    </AdminWorkspace>
  );
}
