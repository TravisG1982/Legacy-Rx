import { expect, it } from "vitest";
import { checkoutTransactionalEmail } from "./checkout-transactional-email";

it.each(["payment", "cancellation", "refund", "reminder"] as const)(
  "builds the %s account and support links from the configured site origin",
  (kind) => {
    const email = checkoutTransactionalEmail(kind, "https://preview.example.test/");
    for (const path of ["/account", "/contact-us"]) {
      const link = `https://preview.example.test${path}`;
      expect(email.html).toContain(`href="${link}"`);
      expect(email.text).toContain(link);
    }
  },
);

it("uses the public domain by default and rejects an insecure remote site origin", () => {
  expect(checkoutTransactionalEmail("payment").text).toContain("https://legacyrx.net/account");
  expect(() => checkoutTransactionalEmail("payment", "http://example.test")).toThrow(
    /VITE_SITE_URL/,
  );
});
