import { createFileRoute, Link } from "@tanstack/react-router";
import { weightLossQuestions, weightLossMeta } from "@/features/catalog/weight-loss-content";
import { Faq } from "../components/Faq";

export const Route = createFileRoute("/faq")({
  head: () => ({
    meta: weightLossMeta(
      "Frequently Asked Questions | LegacyRX",
      "Answers about eligibility, monthly pricing, clinical review, shipping and payment.",
    ),
  }),
  component: FaqPage,
});

const OTHER: [string, string][] = [
  [
    "Can I use my health insurance?",
    "LegacyRX does not accept insurance. Check the monthly price for each medication and strength on the Weight Loss page.",
  ],
  [
    "Is it legal to prescribe medications online?",
    "Yes. Each doctor you interact with is licensed to prescribe medicine and treat patients in the state you live in. This allows you to get the medications you need, on your schedule, hassle-free.",
  ],
  [
    "How do I find out which pharmacy will fill my prescription?",
    "Pharmacies vary by program. Check your order details or contact support for help locating your pharmacy.",
  ],
  [
    "Is my information safe?",
    "Yes. We take protecting your information seriously. Please read our Privacy Policy for details.",
  ],
  [
    "How old do I have to be to use LegacyRX?",
    "We treat patients 18 years of age and older. If you are younger than 18 years of age, please seek treatment from a local primary care physician.",
  ],
  ["If I'm having an emergency, what should I do?", "In case of an emergency please call 9-1-1."],
  [
    "Why do I need to submit a copy of my photo ID and take a picture of myself?",
    "State regulations require that our medical providers see who we are treating. That is why we may ask you to take a picture of yourself and your photo ID.",
  ],
];

const ORDERING: [string, string][] = [
  [
    "Where does LegacyRX offer service?",
    "LegacyRX serves U.S. adults. Coverage varies by state and program. Select a weight loss option and choose your state to check availability.",
  ],
  [
    "How do I change my credit card?",
    "Card details are entered on the secure payment step and are not stored in your LegacyRX account. For help with a payment method, contact support@legacyrx.net without including card numbers.",
  ],
  [
    "What if I have a problem with my order or my account?",
    "Visit Contact us for the current phone and email options for general order or account support. Please do not include medical details in an ordinary email.",
  ],
  [
    "How long will it take to get my medication?",
    "Timing depends on the consultation and pharmacy processing. If prescribed, you can check your account for available delivery updates.",
  ],
  [
    "How can I change my shipping address?",
    "Contact support@legacyrx.net as soon as possible to ask about a change. An address cannot be changed after your medication has shipped.",
  ],
];

const RETURNS: [string, string][] = [
  [
    "What is the return policy?",
    "For questions about a refill, cancellation or a change to your plan, contact support@legacyrx.net. We will tell you how your order is handled before any change is made.",
  ],
  [
    "Can I return my medications once I receive them?",
    "We do not accept returned medication. For help with an order or a refund request, contact support@legacyrx.net. Please leave medical details out of your email.",
  ],
];

function Section({ title, items }: { title: string; items: [string, string][] }) {
  return (
    <div style={{ marginTop: 36 }}>
      <h2 style={{ marginBottom: 16 }}>{title}</h2>
      <Faq items={items} />
    </div>
  );
}

function FaqPage() {
  return (
    <section className="lx">
      <div className="container-lx">
        <div style={{ textAlign: "center" }}>
          <p className="eyebrow">Frequently Asked Questions</p>
          <h1>Everything You Need to Know</h1>
          <p className="lead">
            Answers about LegacyRX, the telehealth process, eligibility, pricing, pharmacies,
            ordering, and returns.
          </p>
        </div>
        <div style={{ maxWidth: 820, margin: "20px auto 0" }}>
          <Section title="Brand-name weight loss plans" items={weightLossQuestions} />
          <Section title="General questions" items={OTHER} />
          <Section title="Ordering" items={ORDERING} />
          <Section title="Returns" items={RETURNS} />
        </div>
        <div style={{ textAlign: "center", marginTop: 40 }}>
          <p className="lx-muted">
            If you don't see your question here, start the assessment and we'll help.
          </p>
          <Link className="btn btn-primary" to="/qualify">
            Start assessment
          </Link>
        </div>
      </div>
    </section>
  );
}
