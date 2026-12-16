import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";

export function LoadingState({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className={className}>
        {children}
      </div>
    </div>
  );
}

export function PageLoading() {
  return (
    <div className="container-lx py-8 sm:py-10">
      <LoadingState label="Loading page" className="co-box space-y-4">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </LoadingState>
    </div>
  );
}
