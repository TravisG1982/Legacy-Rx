import { Link } from "@tanstack/react-router";

const steps = [
  [
    "Compare your options",
    "Review monthly prices, select a medication and form, and check availability in your state.",
  ],
  [
    "Complete your assessment",
    "For an available plan, review the total and refund policy before payment. Then complete your medical form and schedule a video visit if required.",
  ],
  [
    "Consultation and delivery",
    "A licensed clinician decides whether treatment is appropriate and determines the dose. If prescribed, your plan includes pharmacy fulfillment and standard shipping.",
  ],
];

export function WeightLossSteps({ page = false }: { page?: boolean }) {
  const Heading = page ? "h1" : "h2";
  return (
    <section className="lx">
      <div className="container-lx">
        <div className="text-center">
          <p className="eyebrow">How it works</p>
          <Heading>From assessment to delivery</Heading>
          <p className="lead">Three steps for brand-name weight loss plans.</p>
        </div>
        <div className="lx-grid grid-3 mt-8">
          {steps.map(([title, description], index) => (
            <div className="lx-card" key={title}>
              <div className="step-num">0{index + 1}</div>
              <h3 className="mt-2">{title}</h3>
              <p className="lx-muted">{description}</p>
            </div>
          ))}
        </div>
        <div className="mt-8 text-center">
          <Link className="btn btn-primary" to="/qualify">
            Check availability
          </Link>
        </div>
      </div>
    </section>
  );
}
