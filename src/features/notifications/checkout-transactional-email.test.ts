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

it.each([undefined, "  ", "http://example.test"])(
  "requires a configured, secure site origin instead of %s",
  (origin) => {
    expect(() => checkoutTransactionalEmail("payment", origin)).toThrow(/VITE_SITE_URL/);
  },
);
