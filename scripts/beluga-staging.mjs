import { readFile } from "node:fs/promises";
import { z } from "zod";
import { belugaIntakeSchema } from "../src/lib/beluga-api.server.ts";
import {
  createOrRecoverBelugaVisit,
  readBelugaVisit,
  reserveBelugaStagingSlot,
} from "../src/lib/beluga-visits.server.ts";

const fixtureSchema = z
  .object({
    batch: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/),
    visits: z.tuple([belugaIntakeSchema, belugaIntakeSchema]),
  })
  .strict()
  .refine(
    ({ visits: [a, b] }) =>
      a.email.toLowerCase() !== b.email.toLowerCase() &&
      a.phone.replace(/\D/g, "") !== b.phone.replace(/\D/g, ""),
  );

async function main() {
  const [filename, flag, ...extra] = process.argv.slice(2);
  if (!filename || filename.startsWith("--") || (flag && flag !== "--execute") || extra.length) {
    console.error(
      "Usage: node scripts/beluga-staging.mjs <private-synthetic-fixtures.json> [--execute]",
    );
    process.exitCode = 1;
    return;
  }

  let parsed;
  try {
    parsed = fixtureSchema.safeParse(JSON.parse(await readFile(filename, "utf8")));
  } catch {
    console.error("Could not read the staging fixture JSON.");
    process.exitCode = 1;
    return;
  }
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".") || "batch or visits");
    console.error(`Invalid staging fixture fields: ${[...new Set(fields)].join(", ")}.`);
    process.exitCode = 1;
    return;
  }
  if (flag !== "--execute") {
    console.log("Validated two staging fixtures. No database or API request was sent.");
    return;
  }
  if (!process.env.BELUGA_STAGING_API_KEY?.trim()) {
    console.error("Configure BELUGA_STAGING_API_KEY before executing the batch.");
    process.exitCode = 1;
    return;
  }

  const { batch, visits } = parsed.data;
  for (const slot of [1, 2]) {
    let masterId;
    try {
      masterId = await reserveBelugaStagingSlot(batch, slot);
      const visit = await createOrRecoverBelugaVisit(masterId, visits[slot - 1]);
      const readback = visit.status === "created" ? await readBelugaVisit(masterId) : null;
      console.log(
        JSON.stringify({
          slot,
          masterId,
          status: visit.status,
          visitStatus: readback?.visitStatus,
          hasFormLink: Boolean(visit.formLink),
        }),
      );
      if (!readback || !visit.formLink) process.exitCode = 1;
    } catch {
      console.error(
        JSON.stringify({
          slot,
          masterId,
          error: "Visit could not be confirmed. Resume the same batch.",
        }),
      );
      process.exitCode = 1;
    }
  }
}

await main();
