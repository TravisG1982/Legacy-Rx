import heroImage from "@/assets/legacy-rx-hero.webp";
import trtImage from "@/assets/products/trt_inj.jpg";
import nadImage from "@/assets/products/nad.jpg";
import { doseDisclosure, planContents } from "@/features/catalog/monthly-plans";

export type BlogSection = {
  heading: string;
  level?: 2 | 3;
  paragraphs: string[];
  bullets?: string[];
};

export type BlogPost = {
  slug: string;
  title: string;
  metaTitle?: string;
  description: string;
  excerpt: string;
  date: string;
  dateLabel: string;
  author: string;
  category: string;
  image: string;
  imageAlt: string;
  intro: string[];
  sections: BlogSection[];
};

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "glp1-flat-pricing-dose",
    title: "How to Compare Monthly Weight Loss Prices",
    description:
      "What medication form, strength and included services mean for your monthly plan price.",
    excerpt:
      "A guide to reading the monthly price for each strength and checking what your plan includes.",
    date: "2026-10-04",
    dateLabel: "October 4, 2026",
    author: "LegacyRX Care Team",
    category: "Weight Management",
    image: heroImage,
    imageAlt: "Adults enjoying an active day outdoors",
    intro: [
      "When you compare brand-name plans, look for the medication, its form and its strength. A price for one strength may be different from the price for another.",
    ],
    sections: [
      {
        heading: "Start with the medication and form",
        paragraphs: [
          "Wegovy injections and Wegovy tablets have separate price lists. Zepbound injections and Foundayo tablets have their own monthly prices, too. You can compare all four options on the Weight Loss page.",
        ],
      },
      {
        heading: "Check the strength",
        paragraphs: [
          doseDisclosure,
          "A listed price is for that particular strength. It does not tell you which dose a clinician will prescribe.",
        ],
      },
      {
        heading: "Review the total before paying",
        paragraphs: [
          planContents,
          "Check the total and the cancellation and refund policy before you pay. If the price changes after consultation, review the revised total before agreeing to it.",
        ],
      },
    ],
  },
  {
    slug: "what-to-expect-from-doctor-guided-weight-management",
    title: "What to Expect From Doctor-Guided Weight Management",
    description:
      "Learn how online weight-management care works, from the health assessment and clinician review to ongoing support and medication delivery.",
    excerpt:
      "A clear look at the health assessment, clinician review, treatment decision, and ongoing support behind modern online care.",
    date: "2026-10-04",
    dateLabel: "October 4, 2026",
    author: "LegacyRX Care Team",
    category: "Weight Management",
    image: heroImage,
    imageAlt: "Adults enjoying an active day outdoors",
    intro: [
      "Starting a weight-management program can bring plenty of questions. A responsible telehealth experience should make the process clear, protect your privacy, and keep medical decisions with a licensed clinician.",
      "Here is what patients can generally expect when exploring doctor-guided care through LegacyRX.",
    ],
    sections: [
      {
        heading: "The process begins with your health history",
        paragraphs: [
          "Before a clinician can consider treatment, you complete a confidential health assessment. It covers information such as your goals, medical history, current medications, and conditions that may affect whether a treatment is appropriate.",
          "Complete answers matter. They help the clinician evaluate potential risks and decide whether additional information is needed.",
        ],
      },
      {
        heading: "A licensed clinician reviews your information",
        paragraphs: [
          "Submitting an assessment does not guarantee a prescription. A licensed clinician independently reviews your information and determines whether you qualify for treatment. They may recommend a different approach or decide that treatment is not appropriate.",
        ],
      },
      {
        heading: "If prescribed, care continues after delivery",
        paragraphs: [
          "When treatment is prescribed, medication is filled by a U.S.-based, state-licensed pharmacy and shipped discreetly. Your program also includes access to the care team for questions and clinician-directed adjustments.",
        ],
        bullets: [
          "Follow the prescribing instructions exactly.",
          "Report side effects or changes in your health promptly.",
          "Keep your clinician informed about other medicines or supplements.",
        ],
      },
      {
        heading: "Questions worth asking before you begin",
        level: 3,
        paragraphs: [
          "Look for transparent pricing, clear cancellation terms, licensed clinical oversight, and straightforward safety information. A reputable program should never promise a specific result or pressure you to hide medical information.",
        ],
      },
    ],
  },
];

// Kept out of the index and article routes while their programs are offline.
export const unpublishedProgramPosts: BlogPost[] = [
  {
    slug: "understanding-testosterone-therapy",
    title: "Understanding Testosterone Therapy: A Patient’s Guide",
    description:
      "Explore how testosterone therapy is evaluated, why laboratory testing and clinician oversight matter, and what ongoing monitoring may involve.",
    excerpt:
      "What evaluation, laboratory testing, clinician oversight, and ongoing monitoring can look like for adults exploring TRT.",
    date: "2026-10-02",
    dateLabel: "October 2, 2026",
    author: "LegacyRX Care Team",
    category: "Hormone Health",
    image: trtImage,
    imageAlt: "LegacyRX testosterone treatment product",
    intro: [
      "Testosterone levels can change with age and health, but symptoms alone do not confirm low testosterone. A proper evaluation looks at your medical history, symptoms, and laboratory results together.",
      "Testosterone therapy is prescription care and is not appropriate for everyone. The decision belongs to a licensed clinician after an individualized review.",
    ],
    sections: [
      {
        heading: "Evaluation comes before treatment",
        paragraphs: [
          "Fatigue, changes in mood, reduced sex drive, or changes in body composition can have many causes. A clinician considers the full picture rather than relying on a single symptom or an online checklist.",
          "Laboratory testing may be used to measure hormone levels and identify other factors that could explain how you feel.",
        ],
      },
      {
        heading: "Treatment should be monitored",
        paragraphs: [
          "If therapy is prescribed, follow-up is part of responsible care. Your clinician may monitor symptoms, hormone levels, blood counts, and other health markers based on your history and treatment plan.",
        ],
        bullets: [
          "Use only the dose and schedule your clinician prescribes.",
          "Attend requested laboratory testing and follow-up visits.",
          "Tell your care team about side effects and health changes.",
        ],
      },
      {
        heading: "Benefits and risks are individual",
        paragraphs: [
          "The goal of care is not to chase a number. It is to address clinically supported symptoms while weighing potential benefits against risks. Outcomes vary, and ongoing communication helps your clinician make informed decisions with you.",
        ],
      },
      {
        heading: "A safe next step",
        level: 3,
        paragraphs: [
          "A confidential assessment can help determine whether a clinical evaluation makes sense. It is not a diagnosis and does not guarantee treatment.",
        ],
      },
    ],
  },
  {
    slug: "healthy-aging-starts-with-the-basics",
    title: "Healthy Aging Starts With the Basics",
    description:
      "A practical guide to the everyday habits, preventive care, and clinician conversations that support healthy aging over time.",
    excerpt:
      "Why sleep, movement, nutrition, preventive care, and an honest clinician conversation remain the foundation of healthy aging.",
    date: "2026-09-29",
    dateLabel: "September 29, 2026",
    author: "LegacyRX Care Team",
    category: "Healthy Aging",
    image: nadImage,
    imageAlt: "LegacyRX NAD+ treatment vial",
    intro: [
      "Healthy aging is not one product or a quick fix. It is the long-term work of supporting your physical health, mental well-being, and independence with habits and care that fit your life.",
      "Prescription treatments may be part of an individualized plan, but they do not replace the fundamentals.",
    ],
    sections: [
      {
        heading: "Build a foundation you can repeat",
        paragraphs: [
          "Consistency matters more than perfection. Regular movement, balanced nutrition, restorative sleep, social connection, and avoiding tobacco all contribute to long-term health.",
        ],
        bullets: [
          "Choose movement you can sustain and gradually progress.",
          "Protect a regular sleep schedule when possible.",
          "Keep routine preventive visits and recommended screenings.",
        ],
      },
      {
        heading: "Pay attention to meaningful changes",
        paragraphs: [
          "Persistent changes in energy, sleep, strength, mood, sexual health, or recovery deserve a thoughtful conversation with a clinician. These concerns can have many causes, and a careful history or testing may help identify the right next step.",
        ],
      },
      {
        heading: "Be cautious with anti-aging claims",
        paragraphs: [
          "No treatment can stop aging, and dramatic promises should raise concern. Ask what evidence supports a recommendation, what risks are known, how progress will be monitored, and what the full cost includes.",
        ],
      },
      {
        heading: "Make the plan personal",
        level: 3,
        paragraphs: [
          "Your health history, goals, and risk factors are unique. A licensed clinician can help you understand which options may be appropriate and which are not.",
        ],
      },
    ],
  },
];

export function getBlogPost(slug: string) {
  return BLOG_POSTS.find((post) => post.slug === slug);
}
