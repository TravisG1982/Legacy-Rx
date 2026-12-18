import { Info } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function OrderStatusDetails({
  label,
  title,
  children,
}: {
  label: string;
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState<"hover" | "pinned" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hoverOnly = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);

  function cancelClose() {
    clearTimeout(timer.current);
  }

  function closeOnLeave() {
    cancelClose();
    // Allow the pointer to cross the gap to the portaled panel.
    timer.current = setTimeout(
      () => setOpen((current) => (current === "hover" ? null : current)),
      150,
    );
  }

  return (
    <Popover open={open !== null} onOpenChange={(next) => setOpen(next ? "pinned" : null)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex max-w-full items-center gap-1.5 rounded text-left text-sm text-burgundy underline decoration-dotted underline-offset-4 hover:decoration-solid"
          aria-label={`${title}: ${label}`}
          onPointerEnter={(event) => {
            if (event.pointerType !== "mouse") return;
            cancelClose();
            setOpen((current) => current ?? "hover");
          }}
          onPointerLeave={closeOnLeave}
          onClick={(event) => {
            if (open !== "hover") return;
            event.preventDefault();
            hoverOnly.current = false;
            setOpen("pinned");
          }}
        >
          {label}
          <Info aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={title}
        align="end"
        collisionPadding={12}
        onPointerEnter={cancelClose}
        onPointerLeave={closeOnLeave}
        onOpenAutoFocus={(event) => {
          hoverOnly.current = open === "hover";
          if (hoverOnly.current) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          // Hover never took focus. A keyboard dismissal should return it to the trigger.
          if (hoverOnly.current) event.preventDefault();
        }}
        className="max-h-[min(22rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border-line bg-white text-sm text-ink shadow-lg motion-reduce:animate-none [&_p]:m-0"
      >
        <div className="mb-2 font-semibold">{title}</div>
        {children}
      </PopoverContent>
    </Popover>
  );
}
