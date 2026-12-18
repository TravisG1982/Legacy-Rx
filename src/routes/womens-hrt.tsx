import { createFileRoute } from "@tanstack/react-router";
import { redirectToCatalog } from "@/features/catalog/unavailable-program";

export const Route = createFileRoute("/womens-hrt")({ beforeLoad: redirectToCatalog });
