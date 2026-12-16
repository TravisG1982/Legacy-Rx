import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { LoadingState } from "@/components/PageLoading";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

const accountActionClass = "row-start-1 h-11 rounded-full border-primary px-2";

export function AccountFrame({
  email,
  hasAdminRole,
  notice,
  onSignOut,
  children,
}: {
  email?: string;
  hasAdminRole?: boolean;
  notice?: string | null;
  onSignOut?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto my-10 max-w-[760px] px-4">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 sm:gap-x-3">
        <h1 className="col-start-1 row-start-1 m-0 text-xl sm:text-[1.6rem]">My account</h1>
        <div className="lx-muted col-span-2 col-start-1 row-start-2 flex h-6 min-w-0 items-center leading-6 sm:col-span-1">
          {email ? (
            <span className="block truncate" title={email}>
              {email}
            </span>
          ) : (
            !notice && <Skeleton aria-hidden="true" className="h-4 w-40 max-w-full" />
          )}
        </div>
        <div className="col-start-2 row-start-1 grid grid-cols-[4rem_5.5rem] items-center gap-2 sm:row-span-2 sm:grid-cols-[9rem_7rem]">
          {hasAdminRole && (
            <Button asChild variant="outline" className={`col-start-1 ${accountActionClass}`}>
              <Link to="/admin" preload={false} aria-label="Admin dashboard">
                <span aria-hidden="true" className="sm:hidden">
                  Admin
                </span>
                <span aria-hidden="true" className="hidden sm:inline">
                  Admin dashboard
                </span>
              </Link>
            </Button>
          )}
          {onSignOut ? (
            <Button
              type="button"
              variant="outline"
              className={`col-start-2 ${accountActionClass}`}
              onClick={onSignOut}
            >
              Sign out
            </Button>
          ) : (
            <Skeleton aria-hidden="true" className="col-start-2 row-start-1 h-11 rounded-full" />
          )}
        </div>
      </header>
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
        {notice && (
          <p className="m-0 mt-3 text-sm text-destructive" role="alert">
            {notice}
          </p>
        )}
      </section>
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
