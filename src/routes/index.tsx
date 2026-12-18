import { createFileRoute, Link } from "@tanstack/react-router";
import { TrustBadges } from "../components/TrustBadges";
import { Faq } from "../components/Faq";
import heroImage from "../assets/legacy-rx-hero.webp";
import { MonthlyCatalog } from "@/features/catalog/MonthlyCatalog";
import { WeightLossSteps } from "@/features/catalog/WeightLossSteps";
import { weightLossQuestions, weightLossMeta } from "@/features/catalog/weight-loss-content";
import { AssessmentCtaBand } from "@/features/assessment/AssessmentCtaBand";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: weightLossMeta("LegacyRX | Physician-Led Medical Weight Loss"),
    links: [{ rel: "preload", as: "image", href: heroImage, fetchPriority: "high" }],
  }),
  component: HomePage,
});

const WHY: [string, string, string][] = [
  [
    "🩺",
    "Real Physicians, Real Pharmacy",
    "A licensed provider evaluates your information and recommends a plan. U.S.-based, state-licensed pharmacies fill prescriptions.",
  ],
  [
    "💲",
    "Prices by strength",
    "See the monthly price for each form and strength before choosing a plan.",
  ],
  [
    "🚚",
    "Standard shipping included",
    "If medication is prescribed, a licensed pharmacy ships it directly to you.",
  ],
];

const TESTIMONIALS: [string, string][] = [
  [
    "I needed something that actually fit into my busy life. LegacyRX made it easy - the whole process took minutes and my meds showed up at my door.",
    "Verified patient · California",
  ],
  [
    "Having a real provider review everything and check in along the way gave me confidence the whole way through.",
    "Verified patient · Florida",
  ],
];

function HomePage() {
  return (
    <>
      <div className="hero">
        <div className="container-lx hero-grid hero-grid-pad">
          <div>
            <p className="hero-tagline">Building a Healthier Legacy.</p>
            <h1>Doctor-Guided GLP-1 Care, Built to Last.</h1>
            <p className="lead" style={{ marginLeft: 0 }}>
              Compare Wegovy, Zepbound and Foundayo. A licensed clinician will review your
              information and determine whether treatment is appropriate.
            </p>
            <ul className="hero-points">
              <li>Injection and tablet options</li>
              <li>Monthly prices by medication and strength</li>
              <li>Online consultation and standard shipping included</li>
            </ul>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
              <Link className="btn btn-primary btn-lg" to="/qualify">
                Get started →
              </Link>
              <Link className="btn btn-ghost btn-lg" to="/how-it-works">
                How it works
              </Link>
            </div>
          </div>
          <div className="hero-media">
            <img
              fetchPriority="high"
              decoding="async"
              src={heroImage}
              width={1400}
              height={933}
              alt="LegacyRx community members high-fiving in a park"
              style={{
                width: "100%",
                height: "auto",
                borderRadius: 16,
                display: "block",
                objectFit: "cover",
              }}
            />
            <div style={{ marginTop: 20, display: "flex", justifyContent: "center" }}>
              <TrustBadges />
            </div>
          </div>
        </div>
      </div>

      <div className="disclaimer-band" style={{ background: "var(--cream-warm)" }}>
        <div className="container-lx" style={{ textAlign: "center" }}>
          Telemedicine weight-management programs with licensed clinician oversight. This content is
          informational and does not replace professional medical advice. LegacyRX is available to
          U.S. adults 18+ in eligible states.
        </div>
      </div>

      <section className="lx">
        <div className="container-lx" style={{ textAlign: "center" }}>
          <p className="eyebrow">Why people choose LegacyRX</p>
          <h2>The Clear Choice for GLP-1 Care</h2>
          <p className="lead">
            A modern telehealth experience built for clarity, comfort and real clinical guidance.
          </p>
          <div className="lx-grid grid-3" style={{ marginTop: 40, textAlign: "left" }}>
            {WHY.map((c, i) => (
              <div key={i} className="lx-card">
                <div className="ico">{c[0]}</div>
                <h3>{c[1]}</h3>
                <p className="lx-muted">{c[2]}</p>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 32 }}>
            <a href="#pricing" className="btn btn-primary">
              See our pricing
            </a>
          </div>
        </div>
      </section>

      <section className="lx manifesto">
        <div className="container-lx" style={{ textAlign: "center" }}>
          <p className="eyebrow" style={{ color: "var(--cream-warm)" }}>
            Brand Manifesto
          </p>
          <p className="big">
            "The body is your first legacy. Treat it as a prescription you took out for the next
            forty years."
          </p>
        </div>
      </section>

      <MonthlyCatalog />
      <WeightLossSteps />

      <section className="lx" style={{ background: "var(--cream-warm)" }}>
        <div className="container-lx">
          <div style={{ textAlign: "center" }}>
            <p className="eyebrow">Verified results from real patients on LegacyRX programs</p>
            <h2>Real Patients. Verified Results.</h2>
          </div>
          <div className="lx-grid grid-2" style={{ marginTop: 36 }}>
            {TESTIMONIALS.map((t, i) => (
              <div key={i} className="quote">
                <p>"{t[0]}"</p>
                <div className="who">{t[1]}</div>
              </div>
            ))}
          </div>
          <p className="lx-muted" style={{ textAlign: "center", marginTop: 18, fontSize: ".8rem" }}>
            Individual results vary. Eligibility and outcomes are determined in consultation with
            your licensed provider.
          </p>
        </div>
      </section>

      <section className="lx">
        <div className="container-lx">
          <div style={{ textAlign: "center" }}>
            <p className="eyebrow">Frequently asked questions</p>
            <h2>Questions, Answered</h2>
          </div>
          <div style={{ maxWidth: 780, margin: "30px auto 0" }}>
            <Faq items={weightLossQuestions} />
          </div>
          <div style={{ textAlign: "center", marginTop: 24 }}>
            <Link className="btn btn-ghost" to="/faq">
              View all FAQs
            </Link>
          </div>
        </div>
      </section>

      <AssessmentCtaBand />
    </>
  );
}
