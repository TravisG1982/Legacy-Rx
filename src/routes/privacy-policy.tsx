import { createFileRoute } from "@tanstack/react-router";
import { PrivacyPolicy } from "@/features/legal/PrivacyPolicy";

const title = "Privacy Policy | LegacyRX";
const description =
  "How LegacyRX collects, uses, shares and protects personal and health information, and how to submit a privacy request.";

export const Route = createFileRoute("/privacy-policy")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
    ],
  }),
  component: PrivacyPolicy,
});
