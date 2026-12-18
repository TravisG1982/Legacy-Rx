import { toast } from "sonner";

import { dateOfBirthStatus } from "./date-of-birth";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Step1Values = {
  state: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  onGlp1: string | null;
  emailConsent: boolean;
  emailMarketingConsent: boolean;
  smsConsent: boolean;
  smsMarketing: boolean;
};

export type Step1Errors = Partial<
  Record<
    | "state"
    | "firstName"
    | "lastName"
    | "email"
    | "phone"
    | "dateOfBirth"
    | "onGlp1"
    | "emailConsent",
    string
  >
>;

const FIELD_ORDER: (keyof Step1Errors)[] = [
  "state",
  "firstName",
  "lastName",
  "email",
  "emailConsent",
  "phone",
  "dateOfBirth",
  "onGlp1",
];

export function validateStep1Fields(v: Step1Values): Step1Errors {
  const e: Step1Errors = {};
  if (!v.state) e.state = "Please select your state.";
  if (!v.firstName.trim()) e.firstName = "First name is required.";
  else if (v.firstName.trim().length > 100) e.firstName = "First name is too long.";
  if (!v.lastName.trim()) e.lastName = "Last name is required.";
  else if (v.lastName.trim().length > 100) e.lastName = "Last name is too long.";
  if (!v.email.trim()) e.email = "Email is required.";
  else if (!EMAIL_RE.test(v.email.trim()) || v.email.trim().length > 255)
    e.email = "Enter a valid email address.";
  const digits = v.phone.replace(/\D/g, "");
  if (!digits) e.phone = "Phone number is required.";
  else if (digits.length !== 10) e.phone = "Enter a valid 10-digit US phone number.";
  const status = dateOfBirthStatus(v.dateOfBirth);
  if (status === "invalid") e.dateOfBirth = "Enter a valid date of birth.";
  if (status === "underage") e.dateOfBirth = "You must be 18 or older to continue.";
  if (!v.onGlp1) e.onGlp1 = "Please answer this question.";
  if (!v.emailConsent)
    e.emailConsent = "Please acknowledge the emails needed for your assessment and order.";
  return e;
}

/** Toasts the first problem and scrolls/focuses the matching field. */
export function focusFirstStep1Error(e: Step1Errors) {
  const key = FIELD_ORDER.find((k) => e[k]);
  if (!key) return;
  toast.error(e[key] as string);
  if (typeof window === "undefined") return;
  requestAnimationFrame(() => {
    const el = document.querySelector(`[data-field="${key}"]`) as HTMLElement | null;
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    const focusable = (
      el.matches("input,select,button") ? el : el.querySelector("input,select,button")
    ) as HTMLElement | null;
    focusable?.focus({ preventScroll: true });
  });
}
