import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LegalPage } from "./LegalPage";
import { PrivacyPolicy } from "./PrivacyPolicy";

describe("LegacyRX privacy policy", () => {
  const policy = renderToStaticMarkup(<PrivacyPolicy />);

  it("renders the effective date and all 19 numbered sections in order", () => {
    expect(policy).toContain("Effective Date: December 18, 2026");
    expect(policy).not.toContain("Last updated:");
    const sections = [...policy.matchAll(/<h2>(\d+)\. /g)].map((match) => Number(match[1]));
    expect(sections).toEqual(Array.from({ length: 19 }, (_, index) => index + 1));
    expect(policy).toContain("19. Contact Us");
  });

  it("omits the opening contact block and website while keeping the privacy request links", () => {
    expect(policy.split("<h2>")[0]).not.toContain("support@legacyrx.net");
    expect(policy).not.toContain("Website:");
    expect(policy).not.toContain("https://legacyrx.net");
    expect(policy).toContain("LegacyRX — Privacy Department");
    expect(policy).toContain("Subject: Privacy Request");
    expect(policy).not.toContain("163 Church Rd");
    const links = [...policy.matchAll(/href="(mailto:[^"]+)"/g)].map((match) => match[1]);
    expect(links).toEqual(Array(3).fill("mailto:support@legacyrx.net?subject=Privacy%20Request"));
  });

  it("keeps the existing update date and contact for other legal pages", () => {
    const page = renderToStaticMarkup(
      <LegalPage title="Returns & Refund" updated="December 17, 2026">
        Terms
      </LegalPage>,
    );
    expect(page).toContain("Last updated: December 17, 2026");
    expect(page).toContain("163 Church Rd");
    expect(page).not.toContain("Privacy Department");
  });
});
