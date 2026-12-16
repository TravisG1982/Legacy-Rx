import { createFileRoute } from "@tanstack/react-router";
import { ContactPage } from "@/features/contact/ContactPage";
import { parseContactSubject, type ContactSubject } from "@/features/contact/contact-topics";

export const Route = createFileRoute("/contact-us")({
  head: () => ({
    meta: [
      { title: "Contact Us - LegacyRX" },
      { name: "description", content: "Contact LegacyRX support about your account, billing, orders, or delivery." },
      { property: "og:title", content: "Contact Us - LegacyRX" },
      { property: "og:description", content: "Reach the LegacyRX support team by phone or email." },
      { property: "og:type", content: "website" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { subject?: ContactSubject } => {
    const subject = parseContactSubject(search.subject);
    return subject ? { subject } : {};
  },
  component: ContactPage,
});
