import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { OrderHelp } from "@/features/orders/OrderHelp";
import { LoadingState } from "@/components/PageLoading";
import { Skeleton } from "@/components/ui/skeleton";

export function AccountFrame({
  email,
  notice,
  onSignOut,
  orderNumbers,
  children,
}: {
  email?: string;
  notice?: string | null;
  onSignOut?: () => void;
  orderNumbers?: readonly string[];
  children: ReactNode;
}) {
  return (
    <div className="mx-auto my-10 max-w-[760px] px-4">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="min-w-0 break-words">
          <h1 className="m-0 text-[1.6rem]">My account</h1>
          <div className="lx-muted mt-1 flex min-h-6 items-center leading-6">
            {email ?? (!onSignOut && <Skeleton aria-hidden="true" className="h-4 w-40" />)}
          </div>
        </div>
        {onSignOut ? (
          <button type="button" className="btn btn-ghost" onClick={onSignOut}>
            Sign out
          </button>
        ) : (
          <Skeleton aria-hidden="true" className="h-14 w-28 rounded-full" />
        )}
      </header>
      {notice && (
        <p className="mt-4" role="alert">
          {notice}
        </p>
      )}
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
      <div inert={!onSignOut}>
        <OrderHelp orderNumbers={orderNumbers} />
      </div>
    </div>
  );
}

export function AccountOrdersLoading() {
  return (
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
  );
}

export function AccountPending() {
  return (
    <AccountFrame>
      <AccountOrdersLoading />
    </AccountFrame>
  );
}
