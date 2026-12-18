import { Link } from "@tanstack/react-router";
import { LogoMark } from "@/components/Brand";
import { MonthlyCatalog } from "./MonthlyCatalog";
import { WeightLossSteps } from "./WeightLossSteps";

export function WeightLossCampaign() {
  return (
    <>
      <header className="container-lx flex flex-wrap items-center justify-between gap-3 py-4">
        <Link to="/" aria-label="LegacyRX home">
          <LogoMark />
        </Link>
        <Link className="btn btn-ghost" to="/qualify">
          Get started
        </Link>
      </header>
      <MonthlyCatalog page />
      <WeightLossSteps />
      <footer className="mini-footer">
        <Link to="/privacy-policy">Privacy Policy</Link> ·{" "}
        <Link to="/returns-refund-policy">Returns &amp; Refunds</Link> ·{" "}
        <Link to="/contact-us">Contact us</Link>
      </footer>
    </>
  );
}
