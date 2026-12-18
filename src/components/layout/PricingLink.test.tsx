import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PricingLink } from "./PricingLink";

it.each([
  ["/", "#pricing"],
  ["/?campaign=summer#pricing", "#pricing"],
  ["/medications", "/#pricing"],
])("links from %s to the pricing section", async (url, href) => {
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [url] }),
    routeTree: createRootRoute({ component: PricingLink }),
  });
  await router.load();
  const html = renderToStaticMarkup(<RouterProvider router={router} />);
  expect(html).toContain(`href="${href}"`);
});
