import { z } from "zod";

export const belugaMasterIdSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);

// Visit data uses triggerEvent, while the webhook envelope uses event.
export const scheduledBookingEvent = z.enum(["BOOKING_CREATED", "BOOKING_RESCHEDULED"]);
export const scheduledBookingDate = z.string().datetime({ offset: true }).pipe(z.coerce.date());
