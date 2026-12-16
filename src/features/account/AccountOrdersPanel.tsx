import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { LoadingState } from "@/components/PageLoading";
import { Skeleton } from "@/components/ui/skeleton";

export function AccountOrdersPanel({ children }: { children: ReactNode }) {
  return (
    <section className="co-box mt-5 min-h-72 sm:min-h-56" aria-labelledby="account-orders">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="account-orders" className="text-lg">
          Orders
        </h2>
        <Link className="text-sm underline" to="/contact-us" search={{ subject: "order" }}>
          Contact support
        </Link>
      </div>
      {children}
    </section>
  );
}

export function AccountOrdersPending() {
  return (
    <AccountOrdersPanel>
      <LoadingState label="Loading your orders" className="account-order border-t border-line py-3">
        <div className="space-y-2">
          <Skeleton className="h-4 w-40 max-w-full" />
          <Skeleton className="h-4 w-56 max-w-full" />
        </div>
        <div className="grid gap-2 sm:justify-items-end">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 w-24" />
        </div>
      </LoadingState>
    </AccountOrdersPanel>
  );
}
