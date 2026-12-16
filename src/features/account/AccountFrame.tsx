import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AccountNavigation } from "./AccountNavigation";

const accountActionClass = "row-start-1 h-11 rounded-full border-primary px-2";

export function AccountFrame({
  email,
  hasAdminRole,
  notice,
  onSignOut,
  signingOut,
  children,
}: {
  email?: string;
  hasAdminRole?: boolean;
  notice?: string | null;
  onSignOut?: () => void;
  signingOut?: boolean;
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
            !onSignOut && <Skeleton aria-hidden="true" className="h-4 w-40 max-w-full" />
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
              disabled={signingOut}
              onClick={onSignOut}
            >
              Sign out
            </Button>
          ) : (
            <Skeleton aria-hidden="true" className="col-start-2 row-start-1 h-11 rounded-full" />
          )}
        </div>
      </header>
      <AccountNavigation />
      {notice && (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {notice}
        </p>
      )}
      {children}
    </div>
  );
}
