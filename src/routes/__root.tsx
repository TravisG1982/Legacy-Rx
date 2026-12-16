import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import faviconAsset from "../assets/favicon.png";
import { Header, TrustBar } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { Toaster } from "../components/ui/sonner";
import { purgeLegacyPromo } from "@/features/assessment/funnel-store";

import { purgeLegacyTrackingState } from "@/features/analytics/analytics-consent";
import { publicSiteOrigin } from "../lib/site-url";

const siteUrl = publicSiteOrigin(import.meta.env.VITE_SITE_URL);
const socialImageUrl = siteUrl && `${siteUrl}/og-image.png`;

function NotFoundComponent() {
  return (
    <div className="container-lx" style={{ padding: "120px 22px", textAlign: "center" }}>
      <h1>404</h1>
      <h2>Page not found</h2>
      <p className="lead">The page you're looking for doesn't exist or has been moved.</p>
      <Link to="/" className="btn btn-primary">
        Go home
      </Link>
    </div>
  );
}

function ErrorComponent({ reset }: ErrorComponentProps) {
  const router = useRouter();

  return (
    <div className="container-lx" style={{ padding: "120px 22px", textAlign: "center" }}>
      <h1 style={{ fontSize: "1.6rem" }}>This page didn't load</h1>
      <p className="lead">
        Something went wrong on our end. You can try refreshing or head back home.
      </p>
      <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
        <button
          className="btn btn-primary"
          onClick={() => {
            router.invalidate();
            reset();
          }}
        >
          Try again
        </button>
        <a href="/" className="btn btn-ghost">
          Go home
        </a>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "LegacyRX.net | Physician-Led Medical Weight Loss" },
      {
        name: "description",
        content:
          "Doctor-prescribed compounded GLP-1 treatment. Flat monthly pricing. Start your assessment with a U.S.-licensed clinician.",
      },
      { name: "author", content: "LegacyRX" },
      { name: "facebook-domain-verification", content: "vatb6d25eiy40xsz2swshc6fucgtrk" },
      { property: "og:title", content: "LegacyRX.net | Physician-Led Medical Weight Loss" },
      {
        property: "og:description",
        content:
          "Doctor-prescribed compounded GLP-1 treatment. Flat monthly pricing. Start your assessment with a U.S.-licensed clinician.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: "LegacyRX.net | Physician-Led Medical Weight Loss" },
      {
        name: "twitter:description",
        content:
          "Doctor-prescribed compounded GLP-1 treatment. Flat monthly pricing. Start your assessment with a U.S.-licensed clinician.",
      },
      ...(socialImageUrl
        ? [
            { property: "og:image", content: socialImageUrl },
            { name: "twitter:image", content: socialImageUrl },
          ]
        : []),
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300..700;1,9..144,300..600&family=Inter:wght@300;400;500;600;700&display=swap",
      },
      { rel: "icon", type: "image/png", href: faviconAsset },
      { rel: "apple-touch-icon", href: faviconAsset },
      { rel: "stylesheet", href: appCss },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="site-shell">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const layout = useRouterState({
    select: (state) => state.matches.find((match) => match.staticData.layout)?.staticData.layout,
  });
  const showSiteChrome = layout === undefined;

  // Wipe the old cross-visit promo storage: no discount applies by default.
  useEffect(() => {
    purgeLegacyPromo();
  }, []);

  // GA4, Meta, GTM and every other marketing tracker are intentionally off (client
  // decision). Only clear leftovers from earlier builds; never start tracking here.
  useEffect(() => {
    purgeLegacyTrackingState();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      {showSiteChrome && (
        <>
          <TrustBar />
          <Header />
        </>
      )}
      <main
        id="main-content"
        tabIndex={-1}
        className={layout === "funnel" ? "site-main site-main--funnel" : "site-main"}
      >
        <Outlet />
      </main>
      {showSiteChrome && <Footer />}
      <Toaster position="top-right" richColors closeButton duration={5000} />
    </QueryClientProvider>
  );
}
