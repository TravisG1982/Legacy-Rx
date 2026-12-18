import { createFileRoute, redirect } from "@tanstack/react-router";
import { redirectToCatalog } from "@/features/catalog/unavailable-program";
import { checkoutOfferSearch } from "@/features/checkout/checkout-offer";

// Preserve existing branded links. This route no longer starts a vendor session.
export const Route = createFileRoute("/start/$med")({
  beforeLoad: ({ params, search }) => {
    const { offer } = checkoutOfferSearch(search);
    if (params.med !== "branded" || !offer) return redirectToCatalog();
    throw redirect({
      to: "/checkout/$med",
      params: { med: "branded" },
      search: { offer },
      replace: true,
    });
  },
});
