import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { BackToSiteLink } from "./AdminAccessFrame";
import { allowedAdminSections } from "./admin-navigation";
import type { AdminStatus } from "./admin-policy";

export function AdminWorkspace({
  admin,
  accountAction,
  children,
}: {
  admin?: AdminStatus;
  accountAction?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-cream-warm/40">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 pt-5">
          <Link to="/admin" className="text-xl font-semibold text-burgundy-deep">
            LegacyRX Admin
          </Link>
          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <BackToSiteLink />
            {accountAction ?? <Skeleton className="h-14 w-40 rounded-full" aria-hidden="true" />}
          </div>
          <nav
            aria-label="Admin sections"
            className="flex min-h-[46px] w-full items-center gap-5 overflow-x-auto"
          >
            {admin ? (
              allowedAdminSections(admin).map(({ to, label }) => (
                <Link
                  key={to}
                  to={to}
                  preload={false}
                  activeOptions={{ exact: true }}
                  className="border-b-2 border-transparent px-1 py-3 text-sm font-medium whitespace-nowrap text-burgundy-deep"
                  activeProps={{
                    className: "border-burgundy font-semibold",
                    "aria-current": "page",
                  }}
                >
                  {label}
                </Link>
              ))
            ) : (
              <div className="flex gap-5" aria-hidden="true">
                <Skeleton className="h-4 w-13" />
                <Skeleton className="h-4 w-12" />
                <Skeleton className="h-4 w-15" />
                <Skeleton className="h-4 w-22" />
              </div>
            )}
          </nav>
        </div>
      </header>
      <section className="mx-auto max-w-7xl px-5 py-7">{children}</section>
    </div>
  );
}
