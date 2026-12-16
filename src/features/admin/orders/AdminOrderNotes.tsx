import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, type FormEvent } from "react";
import { addAdminOrderNote, listAdminOrderNotes } from "@/features/admin/orders/admin-order-notes.functions";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const noteTime = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/New_York",
});

export function AdminOrderNotes({
  orderId,
  orderNumber,
}: {
  orderId: string;
  orderNumber: string;
}) {
  const getNotes = useServerFn(listAdminOrderNotes);
  const addNote = useServerFn(addAdminOrderNote);
  const [result, setResult] = useState<Awaited<ReturnType<typeof listAdminOrderNotes>>>();
  const [page, setPage] = useState(1);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ body: string; id: string }>(undefined);

  async function load(nextPage: number) {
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
    setError("");
    const note =
      attempt.current?.body === text ? attempt.current : { body: text, id: crypto.randomUUID() };
    attempt.current = note;
    try {
      await addNote({ data: { orderId, noteId: note.id, body: text } });
    } catch {
      setError("Could not save the note. Please try again.");
      setBusy(false);
      return;
    }
    attempt.current = undefined;
    setBody("");
    await load(1);
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) void load(1);
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          className="text-sm underline"
          aria-label={`Notes for order #${orderNumber}`}
        >
          Notes
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>Order #{orderNumber} notes</DialogTitle>
        <DialogDescription>
          Record non-medical support activity. Leave out clinical and card details.
        </DialogDescription>
        {error && (
          <p role="alert" className="text-sm">
            {error}
          </p>
        )}
        {busy && (
          <p role="status" className="text-sm">
            Updating notes…
          </p>
        )}
        {result &&
          (result.notes.length ? (
            <ol className="divide-y divide-line">
              {result.notes.map((note) => (
                <li key={note.id} className="py-3">
                  <p className="whitespace-pre-wrap break-words text-sm">{note.body}</p>
                  <p className="mt-1 break-words text-xs lx-muted">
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
            <p className="text-sm lx-muted">No notes yet.</p>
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
        <form className="grid gap-2" onSubmit={(event) => void save(event)}>
          <label className="grid gap-1.5 text-sm">
            Add a note
            <textarea
              className="rounded-md border border-line px-3 py-2"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              rows={3}
              maxLength={2000}
              required
            />
          </label>
          <button
            type="submit"
            className="btn btn-primary justify-self-start"
            disabled={busy || !body.trim()}
          >
            Save note
          </button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
