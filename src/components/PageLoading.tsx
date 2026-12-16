import type { ReactNode } from "react";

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
    <p role="status" className="lx-muted container-lx py-8 text-sm sm:py-10">
      Loading page…
    </p>
  );
}
