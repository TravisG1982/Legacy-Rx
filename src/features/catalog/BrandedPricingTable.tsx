import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { orderMoney } from "@/features/orders/order-progress";
import { adminUpdateBrandedPrice } from "./pricing.functions";
import {
  brandedMonthlyPriceCents,
  includedConsultationCents,
  type BrandedPrice,
} from "./branded-pricing";

export function BrandedPricingTable({
  prices,
  editable,
}: {
  prices: BrandedPrice[];
  editable: boolean;
}) {
  if (!prices.length) return null;
  return (
    <section className="mt-5" aria-labelledby="branded-prices">
      <h2 id="branded-prices" className="mb-2 text-lg font-semibold">
        Branded monthly plans
      </h2>
      <div className="overflow-x-auto rounded-lg border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-cream-warm text-burgundy-deep">
            <tr>
              <th scope="col" className="px-3 py-3">
                Product
              </th>
              <th scope="col" className="px-3 py-3">
                Strength
              </th>
              <th scope="col" className="px-3 py-3">
                Monthly price (USD)
              </th>
            </tr>
          </thead>
          <tbody>
            {prices.map((row) => (
              <tr key={row.id} className="border-t border-line">
                <th scope="row" className="px-3 py-2">
                  {row.product}
                </th>
                <td className="whitespace-nowrap px-3 py-2">{row.strength}</td>
                <td className="px-3 py-2">
                  {editable ? (
                    <PriceEditor key={row.version} initial={row} />
                  ) : (
                    orderMoney.format(row.amount_cents / 100)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PriceEditor({ initial }: { initial: BrandedPrice }) {
  const updatePrice = useServerFn(adminUpdateBrandedPrice);
  const [price, setPrice] = useState(initial);
  const [value, setValue] = useState((initial.amount_cents / 100).toFixed(2));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const parsed = brandedMonthlyPriceCents.safeParse(
    /^\d+(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN,
  );
  const changed = parsed.success && parsed.data !== price.amount_cents;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !changed) return;
    setSaving(true);
    setMessage("");
    try {
      const result = await updatePrice({
        data: { id: price.id, version: price.version, amountCents: parsed.data },
      });
      if (result.price) {
        setPrice(result.price);
        setValue((result.price.amount_cents / 100).toFixed(2));
        setError(false);
        setMessage("Saved");
      } else {
        setError(true);
        setMessage(result.error);
      }
    } catch {
      setError(true);
      setMessage("Could not save the price.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label={`Monthly price for ${price.product} ${price.strength} in USD`}
          className="w-28 rounded-md border border-line bg-white px-3 py-2"
          inputMode="decimal"
          maxLength={9}
          value={value}
          disabled={saving}
          onChange={(event) => {
            setValue(event.target.value);
            setMessage("");
          }}
        />
        <button
          className="btn btn-ghost min-w-20"
          type="submit"
          disabled={saving || !changed}
          aria-label={`Save price for ${price.product} ${price.strength}`}
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      <div
        aria-live="polite"
        className={`min-h-5 text-xs ${error || !parsed.success ? "text-destructive" : "lx-muted"}`}
      >
        {parsed.success
          ? message
          : `Enter at least ${orderMoney.format(includedConsultationCents / 100)} with up to two decimals.`}
      </div>
    </form>
  );
}
