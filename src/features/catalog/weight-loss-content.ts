import { doseDisclosure, planContents } from "./monthly-plans";

export const catalogDescription =
  "Compare monthly prices for Wegovy injections and tablets, Zepbound injections and Foundayo tablets. See what’s included and check availability in your state.";

export function weightLossMeta(title: string, description = catalogDescription) {
  return [
    { title },
    { name: "description", content: description },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: description },
  ];
}

export const weightLossQuestions: [string, string][] = [
  [
    "Which weight loss options can I compare?",
    "Compare Wegovy injections, Wegovy tablets, Zepbound injections and Foundayo tablets. Your selection is a preference. A prescription requires clinical approval.",
  ],
  [
    "How much does a monthly plan cost?",
    "Prices vary by medication, form and strength. The Weight Loss page lists the monthly price for each strength. Review the exact total and cancellation policy before paying.",
  ],
  ["What does the monthly price include?", planContents],
  [
    "Do I need to choose a dose?",
    doseDisclosure + " You can select a medication and form without choosing the dose yourself.",
  ],
  [
    "Who can start an assessment?",
    "Adults aged 18 or older in eligible U.S. states can begin. Availability depends on prescribing and pharmacy coverage. Some states require a video consultation.",
  ],
  [
    "When do I pay?",
    "For brand-name monthly plans, payment takes place at checkout before the clinical consultation. Payment does not guarantee a prescription. Review the cancellation and refund policy before you pay.",
  ],
];

// Retain direct campaign URLs and their query strings without resurrecting
// expired sale prices, countdowns or separate copies of the catalog.
export const campaignHead = () => ({
  meta: [
    ...weightLossMeta("Compare Weight Loss Plans | LegacyRX"),
    { name: "robots", content: "noindex" },
  ],
});
