import { Link, useLocation } from "@tanstack/react-router";

export function PricingLink() {
  const onHomePage = useLocation({ select: (location) => location.pathname === "/" });
  // A native anchor also works when the URL already ends in #pricing.
  if (onHomePage) return <a href="#pricing">Pricing</a>;
  return (
    <Link to="/" hash="pricing">
      Pricing
    </Link>
  );
}
