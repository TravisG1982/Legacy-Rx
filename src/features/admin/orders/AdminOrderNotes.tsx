import { NotebookPen } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, type FormEvent } from "react";
import { AutoHeight } from "@/components/ui/AutoHeight";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { addAdminOrderNote, listAdminOrderNotes } from "./admin-order-notes.functions";
import { OrderDialogContent, type OrderActionProps } from "./OrderDialogContent";

const noteTime = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/New_York",
});

export function AdminOrderNotes({
  orderId,
  orderNumber,
  hasNotes,
  disabled,
  onDialogChange,
}: OrderActionProps & { hasNotes: boolean | null }) {
  const getNotes = useServerFn(listAdminOrderNotes);
  const addNote = useServerFn(addAdminOrderNote);
  const [result, setResult] = useState<Awaited<ReturnType<typeof listAdminOrderNotes>>>();
  const [page, setPage] = useState(1);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saved" | "failed">("idle");
  const marked = hasNotes || saveStatus === "saved" || Boolean(result?.notes.length);
  const attempt = useRef<{ body: string; id: string }>(undefined);

  async function load(nextPage: number, afterSave = false) {
    setSaveStatus(afterSave ? "saved" : "idle");
    setBusy(true);
    setError("");
    try {
      setResult(await getNotes({ data: { orderId, page: nextPage } }));
      setPage(nextPage);
    } catch {
      setResult(undefined);
      setError("Could not load order notes.");
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = body.trim();
    if (busy || !text) return;
    setBusy(true);
    setSaveStatus("idle");
    const note =
      attempt.current?.body === text ? attempt.current : { body: text, id: crypto.randomUUID() };
    attempt.current = note;
    try {
      await addNote({ data: { orderId, noteId: note.id, body: text } });
    } catch {
      setSaveStatus("failed");
      setBusy(false);
      return;
    }
    attempt.current = undefined;
    setBody("");
    await load(1, true);
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        onDialogChange(open ? "notes" : null);
        if (open && !busy) {
          // Never display a previous response while rechecking access.
          setResult(undefined);
          setPage(1);
          void load(1);
        }
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="order-action relative"
          title={marked ? "View saved notes" : "Order notes"}
          aria-label={`Notes for order #${orderNumber}${marked ? ", notes available" : ""}`}
        >
          {marked && (
            <span
              aria-hidden="true"
              className="absolute top-0 right-0 size-2.5 rounded-full bg-burgundy ring-2 ring-white"
            />
          )}
          <NotebookPen aria-hidden="true" className="size-[18px]" />
        </button>
      </DialogTrigger>
      <OrderDialogContent variant="adaptive" title="Order notes" orderNumber={orderNumber}>
        <p className="m-0 text-sm text-muted-foreground">
          Internal notes only. Leave out medical and card details.
        </p>
        <form className="grid gap-2" onSubmit={(event) => void save(event)}>
          <label className="grid gap-1.5 text-sm font-medium">
            Add a note
            <textarea
              className="order-field resize-none"
              readOnly={busy}
              value={body}
              onChange={(event) => {
                setSaveStatus("idle");
                setBody(event.target.value);
              }}
              rows={2}
              maxLength={2000}
              required
            />
          </label>
          <div className="flex min-h-11 items-center gap-3">
            <button
              type="submit"
              className="btn btn-primary shrink-0"
              disabled={busy || !body.trim()}
            >
              Save note
            </button>
            <span
              role="status"
              className={saveStatus === "failed" ? "text-destructive" : "text-muted-foreground"}
            >
              {saveStatus === "failed"
                ? "Save failed. Retry."
                : saveStatus === "saved"
                  ? "Note saved."
                  : busy
                    ? "Updating…"
                    : ""}
            </span>
          </div>
        </form>

        <AutoHeight>
          <section
            className="min-h-[82px] max-h-60 overflow-y-auto border-t border-line pt-3 [scrollbar-gutter:stable]"
            aria-label="Note history"
            aria-busy={busy}
            key={result?.notes[0]?.id}
          >
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {!result && busy && (
              <div className="grid gap-2 py-3" aria-hidden="true">
                <Skeleton className="h-5 w-5/6" />
                <Skeleton className="h-4 w-3/5" />
              </div>
            )}
            {result &&
              (result.notes.length ? (
                <ol className="divide-y divide-line">
                  {result.notes.map((note) => (
                    <li key={note.id} className="py-3">
                      <p className="m-0 whitespace-pre-wrap wrap-anywhere text-sm">{note.body}</p>
                      <p className="m-0 mt-1 wrap-anywhere text-xs text-muted-foreground">
                        {note.author_name
                          ? `${note.author_name} (${note.author_email})`
                          : note.author_email}
                        {" · "}
                        <time dateTime={note.created_at}>
                          {noteTime.format(new Date(note.created_at))} ET
                        </time>
                      </p>
                    </li>
                  ))}
                </ol>
              ) : (
                !busy && <p className="m-0 py-2 text-sm lx-muted">No notes yet.</p>
              ))}
            {(page > 1 || result?.hasNext) && (
              <nav aria-label="Note pages" className="flex justify-between">
                <button
                  disabled={busy || page <= 1}
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void load(page - 1)}
                >
                  Newer
                </button>
                <button
                  disabled={busy || !result?.hasNext}
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void load(page + 1)}
                >
                  Older
                </button>
              </nav>
            )}
          </section>
        </AutoHeight>
      </OrderDialogContent>
    </Dialog>
  );
}
