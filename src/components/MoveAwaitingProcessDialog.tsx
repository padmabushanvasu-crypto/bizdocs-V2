import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { formatNumber } from "@/lib/gst-utils";
import { moveAwaitingProcess, type AwaitingMoveDirection } from "@/lib/stock-free-api";

interface MoveAwaitingProcessDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  direction: AwaitingMoveDirection;
  item: { id: string; item_code: string; description: string; unit: string; stock_free: number; stock_awaiting_process: number } | null;
  onMoved?: (result: { stock_free: number; stock_awaiting_process: number }) => void;
}

// Exception path only. Normal flow needs no action: RM Conversion and GRNs not
// marked Final put unfinished parts in Awaiting next process, and the next DC
// takes them from there. The database re-checks the role and quantity.
export function MoveAwaitingProcessDialog({ open, onOpenChange, direction, item, onMoved }: MoveAwaitingProcessDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (open) { setQty(""); setReason(""); }
  }, [open, direction, item?.id]);

  const toStore = direction === "to_store";
  const available = item ? (toStore ? item.stock_awaiting_process : item.stock_free) : 0;
  const qtyNum = Number(qty);
  const trimmedReason = reason.trim();
  const qtyValid = qty.trim() !== "" && Number.isFinite(qtyNum) && qtyNum > 0 && qtyNum <= available;

  const mutation = useMutation({
    mutationFn: () => {
      if (!item) throw new Error("No item selected.");
      return moveAwaitingProcess(item.id, qtyNum, direction, trimmedReason);
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["stock_status"] });
      queryClient.invalidateQueries({ queryKey: ["stock-movements", item?.id] });
      onMoved?.(result);
      onOpenChange(false);
      toast({
        title: toStore ? "Moved to Store" : "Moved to Awaiting next process",
        description: `${formatNumber(qtyNum)} ${item?.unit ?? ""} — Store now ${formatNumber(result.stock_free)}, awaiting ${formatNumber(result.stock_awaiting_process)}.`,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Could not move", description: err.message, variant: "destructive" });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{toStore ? "Move to Store" : "Move to Awaiting next process"}</DialogTitle>
          <DialogDescription>
            {toStore
              ? "Use only when these parts are finished — for example the last step was done in-house, or the Final GRN tick was missed. Once in Store they can be used in assembly."
              : "Use only for parts in Store that still need an outside process. They will leave Store and go out on the next DC; assembly cannot use them."}
          </DialogDescription>
        </DialogHeader>
        {item && (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <p className="font-mono text-slate-700">{item.item_code}</p>
            <p className="text-slate-500">{item.description}</p>
            <p className="mt-1 text-slate-600">
              {toStore ? "Awaiting next process" : "In Store"}: <span className="font-mono">{formatNumber(available)} {item.unit}</span>
            </p>
          </div>
        )}
        <div className="space-y-1.5">
          <Label>Quantity ({item?.unit ?? ""}) *</Label>
          <Input type="number" min={0} step="any" value={qty} onChange={(e) => setQty(e.target.value)} />
          {qty.trim() !== "" && !qtyValid && (
            <p className="text-xs text-red-600">Enter more than 0 and no more than {formatNumber(available)}.</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label>Reason *</Label>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3}
            placeholder={toStore ? "e.g. Final process done in-house" : "e.g. Still needs silver plating"} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!qtyValid || !trimmedReason || mutation.isPending || !item} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Moving…" : toStore ? "Move to Store" : "Move to Awaiting"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
