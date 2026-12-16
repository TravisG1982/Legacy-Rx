import logo from "@/assets/legacyrx-burgundy.webp";

export function Wordmark({ cream = false }: { cream?: boolean }) {
  return (
    <span className="wordmark" style={cream ? { color: "var(--cream)" } : undefined}>
      Legacy<span className="rx">Rx</span>
    </span>
  );
}

export function LogoMark({ alt = "LegacyRX" }: { alt?: string }) {
  return (
    <img
      className="nav-logo-image"
      decoding="async"
      src={logo}
      width={600}
      height={147}
      alt={alt}
    />
  );
}
