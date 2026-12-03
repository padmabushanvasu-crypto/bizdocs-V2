import type React from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { ItemFlow } from "@/lib/item-flow";
import { ItemFlowBody } from "@/components/ItemFlowBody";

// Full process flow for one item, top to bottom. Display only: it lists the
// route as recorded and where the material is. The only interactive elements
// are links to open a DC.

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  itemCode: string;
  itemName: string;
  flow: ItemFlow | undefined;
  asOf: Date | null;
  /** Optional extra display content shown under the flow. */
  children?: React.ReactNode;
}

export function ItemFlowPanel({ open, onOpenChange, itemCode, itemName, flow, asOf, children }: Props) {
  const asOfText = asOf
    ? asOf.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="text-base">
            <span className="font-mono">{itemCode}</span> · {itemName}
          </SheetTitle>
          <SheetDescription>
            Process flow, start to end{asOfText ? ` · as of ${asOfText}` : ""}. Use Refresh on the board for the latest.
          </SheetDescription>
        </SheetHeader>

        {!flow ? (
          <p className="mt-6 text-sm text-slate-500">No flow loaded for this item.</p>
        ) : (
          <div className="mt-4">
            <ItemFlowBody flow={flow} />
          </div>
        )}
        {children}
      </SheetContent>
    </Sheet>
  );
}
