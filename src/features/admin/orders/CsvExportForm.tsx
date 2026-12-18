import { useState, type FormEvent, type ReactNode } from "react";
import { AutoHeight } from "@/components/ui/AutoHeight";
import { downloadCsv } from "./download-csv";

export function CsvExportForm({
  filename,
  getCsv,
  children,
}: {
  filename: string;
  getCsv: () => Promise<string>;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      downloadCsv(await getCsv(), filename);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not export this report.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-3"
      onSubmit={submit}
      aria-busy={busy}
    >
      <div className="overflow-y-auto [scrollbar-gutter:stable]">
        <fieldset className="grid min-w-0 gap-4 p-1" disabled={busy}>
          {children}
        </fieldset>
      </div>
      <div className="grid items-end gap-x-3 border-t border-line pt-3 min-[480px]:grid-cols-[1fr_auto]">
        <AutoHeight>
          {error && (
            <p
              role="alert"
              className="m-0 max-h-24 overflow-y-auto pb-2 text-sm text-destructive wrap-anywhere min-[480px]:pb-0"
            >
              {error}
            </p>
          )}
        </AutoHeight>
        <button type="submit" className="btn btn-primary w-28 justify-self-end" disabled={busy}>
          {busy ? "Saving…" : "Export"}
        </button>
      </div>
    </form>
  );
}
