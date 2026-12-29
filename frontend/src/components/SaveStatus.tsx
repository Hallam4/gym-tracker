import type { status } from "../lib/syncQueue";

type Status = ReturnType<typeof status>;

const LOOK: Record<Status, { text: string; cls: string }> = {
  saved: { text: "saved ✓", cls: "bg-green-900/40 text-green-400" },
  saving: { text: "saving…", cls: "bg-gray-800/70 text-gray-300" },
  "not saved yet": { text: "not saved yet", cls: "bg-amber-900/40 text-amber-300" },
};

/**
 * The save pill: shown only when something is stuck (lib/saveFeedback: pillVisible). The live region
 * stays mounted while hidden, so the pill appearing is announced.
 */
export default function SaveStatus({ status, visible }: { status: Status; visible: boolean }) {
  const look = LOOK[status];
  return (
    <span
      role="status"
      aria-live="polite"
      className={visible ? `shrink-0 px-2 py-1 rounded-lg text-xs font-medium ${look.cls}` : "sr-only"}
    >
      {visible ? look.text : ""}
    </span>
  );
}
