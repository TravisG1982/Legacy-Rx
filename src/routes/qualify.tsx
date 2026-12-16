import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { QualifyPage } from "@/features/assessment/QualifyPage";
import type { FunnelStep } from "@/features/assessment/funnel-store";
import { PROGRAM_TRACKS, isMedKey, type MedKey, type ProgramTrack } from "@/features/catalog/legacyrx-data";

export const Route = createFileRoute("/qualify")({
  staticData: { layout: "funnel" },
  validateSearch: (search: Record<string, unknown>) => {
    const requestedStep = Number(search.step);
    const out: { step?: FunnelStep; track?: ProgramTrack; med?: MedKey; order?: string } = {};
    if ((PROGRAM_TRACKS as readonly unknown[]).includes(search.track)) out.track = search.track as ProgramTrack;
    if (isMedKey(search.med)) out.med = search.med;
    if (requestedStep === 2 || requestedStep === 3) out.step = requestedStep as FunnelStep;
    const order = z.string().uuid().safeParse(search.order);
    if (order.success) out.order = order.data;
    return out;
  },
  head: () => ({
    meta: [
      { title: "Start Your Assessment - LegacyRX" },
      { name: "description", content: "Take the 2-minute LegacyRX health assessment to see if you qualify for a doctor-prescribed compounded GLP-1 program." },
      { property: "og:title", content: "Start Your Assessment - LegacyRX" },
      { property: "og:description", content: "See if you qualify for a doctor-prescribed GLP-1 program." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: QualifyPage,
});
