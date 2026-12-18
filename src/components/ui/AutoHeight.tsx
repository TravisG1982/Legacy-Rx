import type { ReactNode } from "react";

// Measure the natural content, never the animated box. The initial render
// uses natural height until the first measurement is available.
function trackContent(container: HTMLDivElement | null) {
  const content = container?.firstElementChild;
  if (!container || !content || typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(([entry]) => {
    container.style.height = `${Math.ceil(entry.contentRect.height)}px`;
  });
  observer.observe(content);
  return () => observer.disconnect();
}

export function AutoHeight({ children }: { children: ReactNode }) {
  return (
    <div
      ref={trackContent}
      className="min-w-0 overflow-clip [overflow-clip-margin:6px] motion-safe:transition-[height] motion-safe:duration-200 motion-safe:ease-out"
    >
      <div className="flow-root">{children}</div>
    </div>
  );
}
