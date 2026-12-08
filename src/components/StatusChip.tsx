// One status chip for the new layout: one set of tones, one way to pick them.
// The label is the recorded status made readable ("partially_returned" →
// "Partially returned"); no status is renamed. Tone carries the meaning and is
// never the only signal — the text always says the status.

export type StatusTone = "draft" | "waiting" | "moving" | "outside" | "partial" | "done" | "problem";

export const TONE_CLASS: Record<StatusTone, string> = {
  draft: "bg-slate-100 text-slate-700 border-slate-200",
  waiting: "bg-amber-100 text-amber-800 border-amber-200",
  moving: "bg-blue-50 text-blue-700 border-blue-200",
  outside: "bg-purple-50 text-purple-700 border-purple-200",
  partial: "bg-teal-50 text-teal-700 border-teal-200",
  done: "bg-green-50 text-green-700 border-green-200",
  problem: "bg-red-100 text-red-700 border-red-200",
};

/** What each tone means, for a legend. */
export const TONE_MEANING: Record<StatusTone, string> = {
  draft: "not started, or cancelled",
  waiting: "waiting on a person",
  moving: "moving inside the factory",
  outside: "outside the factory",
  partial: "partly done",
  done: "finished",
  problem: "needs attention",
};

export type StatusKind = "grn" | "dc" | "po" | "wo";

const TONES: Record<StatusKind, Record<string, StatusTone>> = {
  // grns.grn_stage
  grn: {
    draft: "draft",
    quantitative_pending: "waiting",
    quantitative_done: "waiting",
    quality_pending: "waiting",
    quality_done: "moving",
    awaiting_store: "moving",
    closed: "done",
    deleted: "draft",
    cancelled: "draft",
  },
  // delivery_challans.status
  dc: {
    draft: "draft",
    issued: "outside",
    partially_returned: "partial",
    fully_returned: "done",
    closed_unprocessed: "done",
    cancelled: "draft",
    deleted: "draft",
  },
  // purchase_orders.status
  po: {
    draft: "draft",
    pending_approval: "waiting",
    rejected: "problem",
    approved: "moving",
    issued: "outside",
    partially_received: "partial",
    received_pending_store: "moving",
    fully_received: "done",
    completed: "done",
    cancelled: "draft",
    deleted: "draft",
  },
  // assembly_work_orders.status
  wo: {
    draft: "draft",
    pending_materials: "waiting",
    in_progress: "moving",
    complete: "done",
    cancelled: "draft",
  },
};

/** Tone for a recorded status. An unknown status is shown neutral, never guessed. */
export function statusTone(kind: StatusKind, status: string | null | undefined): StatusTone {
  return TONES[kind][status ?? ""] ?? "draft";
}

/** "partially_returned" → "Partially returned". */
export function readableStatus(status: string | null | undefined): string {
  const t = (status ?? "").replace(/_/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
}

interface Props {
  tone: StatusTone;
  label: string;
}

export function StatusChip({ tone, label }: Props) {
  if (!label) return null;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${TONE_CLASS[tone]}`}>
      {label}
    </span>
  );
}

/** Chip for a document's recorded status. */
export function DocStatusChip({ kind, status }: { kind: StatusKind; status: string | null | undefined }) {
  return <StatusChip tone={statusTone(kind, status)} label={readableStatus(status)} />;
}
