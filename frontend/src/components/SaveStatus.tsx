import type { status } from "../lib/syncQueue";

type Status = ReturnType<typeof status>;

const LOOK: Record<Status, { text: string; cls: string }> = {
  saved: { text: "saved ✓", cls: "bg-green-900/40 text-green-400" },
  saving: { text: "saving…", cls: "bg-gray-800/70 text-gray-300" },
  "not saved yet": { text: "not saved yet", cls: "bg-amber-900/40 text-amber-300" },
};

/** The save pill: what's on the phone vs what's reached the sheet. */
export default function SaveStatus({ status }: { status: Status }) {
  const look = LOOK[status];
  return (
    <span role="status" aria-live="polite" className={`shrink-0 px-2 py-1 rounded-lg text-xs font-medium ${look.cls}`}>
      {look.text}
    </span>
  );
}
