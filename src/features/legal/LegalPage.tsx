import type { ReactNode } from "react";

export function LegalPage({
  title,
  children,
  updated = "June 4, 2026",
  effectiveDate,
  contact,
}: {
  title: string;
  children: ReactNode;
  updated?: string;
  effectiveDate?: string;
  contact?: ReactNode;
}) {
  return (
    <section className="lx">
      <div className="container-lx">
        <div className="legal">
          <h1>{title}</h1>
          <p className="updated">
            {effectiveDate ? `Effective Date: ${effectiveDate}` : `Last updated: ${updated}`}
          </p>
          {children}
          <div className="callout">
            {contact ?? (
              <>
                <strong>Contact.</strong> LegacyRx · legacyrx.net · Email:{" "}
                <a href="mailto:support@legacyrx.net">support@legacyrx.net</a> · Phone: +1 877 361
                8113 · 163 Church Rd, Stockton GA 31649, United States
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
