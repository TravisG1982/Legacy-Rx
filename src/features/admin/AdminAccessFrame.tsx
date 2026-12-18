import { ArrowLeft } from "lucide-react";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Wordmark } from "@/components/Brand";

export function BackToSiteLink() {
  return (
    <Link to="/" className="btn btn-ghost">
      <ArrowLeft className="size-4" aria-hidden="true" />
      Back to site
    </Link>
  );
}

export function AdminAccessFrame({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-dvh content-start justify-items-center bg-cream-warm/40 px-4 py-10 sm:py-16">
      <section
        aria-labelledby="admin-access-title"
        className="grid w-full max-w-lg min-w-0 gap-6 rounded-xl border border-line bg-white p-6 sm:p-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <Wordmark />
          <BackToSiteLink />
        </div>
        <div>
          <h1 id="admin-access-title" className="m-0 text-2xl leading-tight sm:text-3xl">
            {title}
          </h1>
          {description && <p className="lx-muted m-0 mt-2 text-sm">{description}</p>}
        </div>
        {children}
      </section>
    </div>
  );
}
