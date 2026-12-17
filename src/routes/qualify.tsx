import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { QualifyPage } from "@/features/assessment/QualifyPage";
import type { FunnelStep } from "@/features/assessment/funnel-store";
import {
  MED_INFO,
  PROGRAM_TRACKS,
  isMedKey,
  type MedKey,
  type ProgramTrack,
} from "@/features/catalog/legacyrx-data";
import { checkoutOfferId } from "@/features/checkout/checkout-offer";

export const Route = createFileRoute("/qualify")({
  staticData: { layout: "funnel" },
  validateSearch: (search: Record<string, unknown>) => {
    const requestedStep = Number(search.step);
    const out: {
      step?: FunnelStep;
      track?: ProgramTrack;
      med?: MedKey;
      order?: string;
      offer?: string;
    } = {};
    if ((PROGRAM_TRACKS as readonly unknown[]).includes(search.track))
      out.track = search.track as ProgramTrack;
    if (isMedKey(search.med)) out.med = search.med;
    if (requestedStep === 2 || requestedStep === 3) out.step = requestedStep as FunnelStep;
    const order = z.string().uuid().safeParse(search.order);
    if (order.success) out.order = order.data;
    if (search.offer !== undefined) {
      if (!out.med || MED_INFO[out.med].track !== "glp1" || out.order) {
        throw new Error("Invalid checkout offer for this assessment.");
      }
      out.offer = checkoutOfferId.parse(search.offer);
      delete out.track;
    }
    return out;
  },
  head: () => ({
    meta: [
      { title: "Start Your Assessment - LegacyRX" },
      {
        name: "description",
        content:
          "Take the 2-minute LegacyRX health assessment to see if you qualify for a doctor-prescribed compounded GLP-1 program.",
      },
      { property: "og:title", content: "Start Your Assessment - LegacyRX" },
      {
        property: "og:description",
        content: "See if you qualify for a doctor-prescribed GLP-1 program.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: QualifyPage,
});
