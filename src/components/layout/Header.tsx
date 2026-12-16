import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { LogoMark } from "../Brand";

export function TrustBar() {
  return (
    <div className="trustbar">
      🔒 HIPAA Compliant · Free Shipping · Cancel Anytime ·{" "}
      <strong>147,800+ patients treated · 4.8★ average rating</strong>
    </div>
  );
}

export function Header() {
  const navigating = useRouterState({
    select: ({ isLoading, location, resolvedLocation }) =>
      isLoading && !!resolvedLocation && location.href !== resolvedLocation.href,
  });
  const [open, setOpen] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setSignedIn(Boolean(session));
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!open) return;

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      if (headerRef.current?.contains(document.activeElement)) toggleRef.current?.focus();
    };
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (event.target instanceof Node && !headerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };

    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("pointerdown", closeOnOutsidePress);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("pointerdown", closeOnOutsidePress);
    };
  }, [open]);

  return (
    <header
      ref={headerRef}
      className="site-header"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("a")) setOpen(false);
      }}
    >
      <div className="container-lx nav">
        <Link className="nav-logo" to="/" aria-label="LegacyRX home">
          <LogoMark />
        </Link>
        <div className="nav-cta">
          <Link className="btn btn-primary" to="/qualify">
            Get started →
          </Link>
        </div>
        <button
          ref={toggleRef}
          type="button"
          className="burger"
          aria-label={open ? "Close navigation" : "Open navigation"}
          aria-expanded={open}
          aria-controls="primary-navigation"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "×" : "☰"}
        </button>
        <nav
          id="primary-navigation"
          aria-label="Primary navigation"
          className={open ? "nav-links open" : "nav-links"}
        >
          <Link to="/">Home</Link>
          <Link to="/how-it-works">How It Works</Link>
          <Link to="/medications">Weight Loss</Link>
          <Link to="/mens-health">TRT</Link>
          <Link to="/anti-aging">Anti-Aging</Link>
          <Link to="/sexual-health">ED</Link>
          <Link to="/" hash="pricing">
            Pricing
          </Link>
          <Link to="/faq">FAQ</Link>
          <Link to="/blog">Blog</Link>
          <Link to="/contact-us">Contact</Link>
          <Link
            className={signedIn === null ? "nav-account invisible" : "nav-account"}
            to={signedIn ? "/account" : "/auth"}
          >
            {signedIn === false ? "Login" : "My account"}
          </Link>
        </nav>
      </div>
      {navigating && (
        <div
          role="status"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-cream-warm"
        >
          <span className="sr-only">Opening page</span>
          <span
            aria-hidden="true"
            className="block h-full w-1/3 bg-burgundy motion-safe:animate-pulse"
          />
        </div>
      )}
    </header>
  );
}
