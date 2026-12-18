import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Wordmark } from "../Brand";
import { LoadingState } from "../PageLoading";
import { Skeleton } from "@/components/ui/skeleton";
import { useFromPrices } from "@/features/catalog/use-live-prices";

export function FunnelShell({
  pct,
  wide,
  hideTrust,
  title,
  children,
}: {
  pct?: number;
  wide?: boolean;
  hideTrust?: boolean;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className="funnel">
      <div className="funnel-logo">
        <Link
          to="/"
          aria-label="LegacyRX home"
          style={{ textDecoration: "none", color: "inherit" }}
        >
          <Wordmark />
        </Link>
      </div>
      {pct !== undefined && <FunnelProgress pct={pct} />}
      <div className={wide ? "funnel-card wide" : "funnel-card"}>
        {title && <h2 className="qcard-title">{title}</h2>}
        {children}
      </div>
      {!hideTrust && (
        <div className="trust-icons">
          <div>
            <span className="ti">🛡</span>HIPAA Compliant
          </div>
          <div>
            <span className="ti">$</span>No Hidden Fees
          </div>
          <div>
            <span className="ti">★</span>Made in the USA
          </div>
        </div>
      )}
      <footer className="mini-footer">
        © 2026 LegacyRX LLC. All rights reserved.
        <div className="mini-links">
          <Link to="/privacy-policy">Privacy Policy</Link> · <Link to="/hipaa-notice">HIPAA</Link> ·{" "}
          <Link to="/returns-refund-policy">Returns & Refunds</Link>
        </div>
      </footer>
    </div>
  );
}

export function FunnelLoading({ label }: { label: string }) {
  return (
    <LoadingState label={label} className="space-y-3 pt-2">
      <Skeleton className="h-4 w-2/3 max-w-80" />
      <Skeleton className="h-4 w-1/2 max-w-52" />
      <Skeleton className="h-12 w-full max-w-56 rounded-full" />
    </LoadingState>
  );
}

function FunnelProgress({ pct }: { pct: number }) {
  const { semaText } = useFromPrices();
  return (
    <>
      <div className="offer-banner">
        <span className="pill">FLAT PRICING</span>
        From {semaText}/mo · Free shipping
      </div>
      <div className="funnel-progress">
        <div style={{ width: `${pct}%` }} />
      </div>
    </>
  );
}
