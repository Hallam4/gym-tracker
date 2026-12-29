import { useEffect, useRef } from "react";
import type { ReceiptView, Tone } from "../lib/saveFeedback";

const LOOK: Record<Tone, { box: string; head: string }> = {
  saved: { box: "bg-green-950/60 ring-1 ring-green-700/60", head: "text-green-400" },
  sending: { box: "bg-gray-900 ring-1 ring-gray-800/60", head: "text-gray-200" },
  failed: { box: "bg-amber-900/40 ring-1 ring-amber-700/60", head: "text-amber-200" },
};

/**
 * Takes Finish's place once he taps it, and stays all day, updating as saves land. `focusOnMount`:
 * only right after the tap (the button he tapped is gone), not when he reopens the app.
 */
export default function SessionReceipt({ view, onRetry, focusOnMount }: { view: ReceiptView; onRetry: () => void; focusOnMount: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) heading.current?.focus();
  }, [focusOnMount]);
  const look = LOOK[view.tone];

  return (
    <div className={`mt-4 rounded-2xl px-4 py-3 animate-pop ${look.box}`}>
      <div role="status" aria-live="polite" aria-atomic="true">
        <h3 ref={heading} tabIndex={-1} className={`text-base font-bold focus:outline-none ${look.head}`}>
          {view.heading}
        </h3>
        <p className="mt-1 text-sm text-gray-200 tabular-nums">{view.summary}</p>
        {view.lines.map((line) => (
          <p key={line} className="mt-0.5 text-xs text-gray-300">{line}</p>
        ))}
      </div>
      {view.retry && (
        <button
          onClick={onRetry}
          disabled={view.retry === "Trying…"}
          className="w-full mt-3 py-3 rounded-2xl font-semibold text-base touch-target transition-all duration-200 active:scale-[0.98] bg-gray-800 text-gray-100 ring-1 ring-gray-600 hover:brightness-110 disabled:opacity-60 disabled:active:scale-100"
        >
          {view.retry}
        </button>
      )}
    </div>
  );
}
