import { createHash } from "node:crypto";
import { posix } from "node:path";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

// Pages already open can still call the IDs published before these files moved.
const relocatedServerFunctions = new Set([
  "src/features/account/account.functions.ts",
  "src/features/admin/admin-access.functions.ts",
  "src/features/admin/admin-staff.functions.ts",
  "src/features/admin/orders/admin-order-export.functions.ts",
  "src/features/admin/orders/admin-order-notes.functions.ts",
  "src/features/admin/orders/admin-order-refunds.functions.ts",
  "src/features/admin/orders/admin-order-summary.functions.ts",
  "src/features/admin/orders/admin-orders.functions.ts",
  "src/features/assessment/assessment.functions.ts",
  "src/features/catalog/pricing.functions.ts",
  "src/features/checkout/checkout.functions.ts",
  "src/features/checkout/stripe-test-checkout.functions.ts",
  "src/features/contact/contact.functions.ts",
  "src/features/leads/leads.functions.ts",
  "src/integrations/fusehealth/fuse-checkout.functions.ts",
]);

export default defineConfig({
  plugins: [
    tanstackStart({
      server: { entry: "server" },
      serverFns: {
        generateFunctionId({ filename, functionName }) {
          if (!relocatedServerFunctions.has(filename)) return;
          const originalFilename = `src/lib/${posix.basename(filename)}`;
          return createHash("sha256").update(`${originalFilename}--${functionName}`).digest("hex");
        },
      },
    }),
    nitro(),
    viteReact(),
    tailwindcss(),
    tsconfigPaths(),
  ],
});
