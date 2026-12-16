import { requirePublicSiteOrigin } from "../../lib/site-url.ts";

const templates = {
  payment: {
    subject: "LegacyRX | Order and Payment Confirmed",
    paragraphs: [
      "Your order is confirmed, and we’ve received your payment.",
      "To continue, sign in to complete your required intake form. This gives the care team the information they need to review your order.",
    ],
    action: "Complete Intake",
  },
  cancellation: {
    subject: "LegacyRX | Order cancellation confirmed",
    paragraphs: [
      "This confirms that your order has been canceled.",
      "You can view the current order status and any applicable refund updates in My Account.",
    ],
    action: "View order status",
  },
  refund: {
    subject: "LegacyRX | Refund issued",
    paragraphs: [
      "We’ve issued a refund for your order.",
      "It may take 5–10 business days for the refund to appear, depending on your financial institution. You can review the refund status in My Account.",
    ],
    action: "View refund status",
  },
  reminder: {
    subject: "LegacyRX | Reminder about your order",
    paragraphs: [
      "Please complete your required intake form so your order can move forward.",
      "Sign in and select Complete Intake to continue. If you need help, contact LegacyRX Support.",
    ],
    action: "Complete Intake",
  },
};

export function checkoutTransactionalEmail(
  kind: keyof typeof templates,
  configuredSiteUrl?: string,
) {
  const origin = requirePublicSiteOrigin(configuredSiteUrl);
  const account = new URL("/account", origin).href;
  const support = new URL("/contact-us", origin).href;
  const { subject, paragraphs, action } = templates[kind];
  const signature = "The LegacyRX Team";
  return {
    subject,
    text: [
      "Hello,",
      ...paragraphs,
      `${action}: ${account}`,
      signature,
      `Contact Support: ${support}`,
    ].join("\n\n"),
    html: `<div style="max-width:560px;margin:auto;padding:24px;color:#32181a;background:#fdf8f2;font:16px/1.6 Arial,sans-serif">
  <p style="font-size:22px;font-weight:bold">LegacyRX</p>
  <p>Hello,</p>
  ${paragraphs.map((line) => `<p>${line}</p>`).join("\n  ")}
  <p><a href="${account}" style="display:inline-block;padding:10px 18px;background:#8a2932;color:#fff;border-radius:6px;text-decoration:none">${action}</a></p>
  <p>${signature}</p>
  <p><a href="${account}">My Account</a> · <a href="${support}">Contact Support</a></p>
</div>`,
  };
}
