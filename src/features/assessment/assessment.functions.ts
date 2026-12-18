import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import {
  assessmentStep1Schema,
  assessmentStep2Schema,
  assessmentProgressSchema,
  passesAssessmentStep2,
} from "./assessment-rules";

export const getAssessmentProgress = createServerFn({ method: "POST" })
  .validator(assessmentProgressSchema)
  .handler(async ({ data }) => {
    const { assessmentProgress } = await import("./assessment.server");
    const { monthlyCheckout } = await import("./monthly-checkout.server");
    const { initialOffer } = await import("@/features/catalog/tph-monthly.server");
    const { track, product, offerId } = data;
    if (offerId) {
      const offer = initialOffer(offerId);
      if (!offer) throw new Error("This offer is no longer available.");
      return { step: 1 as const, checkout: null, restart: offer.product };
    }
    const checkout = await monthlyCheckout(product);
    return {
      step: await assessmentProgress(track, product, checkout ?? undefined),
      checkout,
      restart: undefined,
    };
  });

export const submitAssessmentStep1 = createServerFn({ method: "POST" })
  .validator((data: unknown) => assessmentStep1Schema.parse(data))
  .handler(async ({ data }) => {
    const { beginAssessment } = await import("./assessment.server");
    const { track, email, dateOfBirth, firstName, lastName, phone, state } = data;
    const { monthlyCheckout } = await import("./monthly-checkout.server");
    const checkout = await monthlyCheckout(data.product);
    if (checkout?.email && checkout.email !== email.toLowerCase())
      throw new Error("Use your verified email.");
    await beginAssessment(
      track,
      email,
      dateOfBirth,
      {
        firstName,
        lastName,
        phone: phone.replace(/\D/g, ""),
        state,
      },
      data.product,
      checkout ?? undefined,
    );
    return { step: 2 as const };
  });

export const submitAssessmentStep2 = createServerFn({ method: "POST" })
  .validator((data: unknown) => assessmentStep2Schema.parse(data))
  .handler(async ({ data }) => {
    if (!passesAssessmentStep2(data))
      throw new Error("Complete the required screening questions first.");
    const { finishAssessment } = await import("./assessment.server");
    const { monthlyCheckout } = await import("./monthly-checkout.server");
    const checkout = await monthlyCheckout(data.product);
    await finishAssessment(data.track, data.product, checkout ?? undefined);
    return { step: 3 as const, checkout };
  });

export const invalidateAssessment = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.literal("monthly").optional().parse(data))
  .handler(async ({ data }) => {
    const { clearAssessment } = await import("./assessment.server");
    await clearAssessment(data === "monthly");
    return { ok: true as const };
  });
