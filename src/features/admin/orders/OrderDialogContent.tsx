import type { ReactNode } from "react";
import { DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type OrderActionDialog = "notes" | "payment" | null;
export type OrderActionProps = {
  orderId: string;
  orderNumber: string;
  disabled: boolean;
  onDialogChange: (dialog: OrderActionDialog) => void;
};

export function OrderDialogContent({
  children,
  title,
  orderNumber,
  description,
  variant = "details",
}: {
  children: ReactNode;
  title: string;
  orderNumber?: string;
  description?: string;
  variant?: "details" | "adaptive" | "export";
}) {
  // Keep the close button outside the scrolling region, including on small screens.
  return (
    <DialogContent
      className={cn(
        "block overflow-hidden p-0 text-sm text-ink sm:p-0",
        variant === "adaptive" && "order-dialog-adaptive",
        variant === "export" && "h-[min(36rem,90dvh)] max-w-xl",
      )}
    >
      <div
        className={cn(
          "max-h-[inherit] overflow-y-auto p-4 [overflow-anchor:none] sm:p-6",
          variant === "export"
            ? "flex h-full flex-col gap-4"
            : "grid grid-cols-1 auto-rows-max gap-4",
        )}
      >
        <div className="min-w-0 pr-8">
          <DialogTitle className="m-0 text-2xl">{title}</DialogTitle>
          <DialogDescription className="m-0 mt-1 wrap-anywhere">
            {orderNumber ? `Order #${orderNumber}` : description}
          </DialogDescription>
        </div>
        {children}
      </div>
    </DialogContent>
  );
}
