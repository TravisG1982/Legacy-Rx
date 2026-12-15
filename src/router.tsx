import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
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
