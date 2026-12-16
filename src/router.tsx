import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { PageLoading } from "./components/PageLoading";
import { routeTree } from "./routeTree.gen";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    layout?: "funnel" | "chromeless";
  }
}

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPendingComponent: PageLoading,
    defaultPendingMs: 200,
    defaultPendingMinMs: 150,
    defaultPreloadStaleTime: 0,
    rewrite: {
      input: ({ url }) => {
        // Keep links to historical payment receipts working.
        if (url.pathname.startsWith("/pay-test/")) {
          url.pathname = "/checkout/" + url.pathname.slice("/pay-test/".length);
          return url;
        }
      },
    },
  });

  return router;
};
