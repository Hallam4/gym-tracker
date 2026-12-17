import type { Effort } from "../lib/prehabLog";

const OPTIONS: { value: Effort; label: string }[] = [
  { value: "easy", label: "Easy" },
  { value: "right", label: "About right" },
  { value: "hard", label: "Too hard" },
];

interface Props {
  value?: Effort;
  onChange: (effort?: Effort) => void;
}

/** One choice per exercise; tapping the chosen one clears it. */
export default function EffortPicker({ value, onChange }: Props) {
  return (
    <div className="flex items-center gap-1.5 mt-3 flex-wrap" role="group" aria-label="How hard?">
      <span className="text-xs text-gray-400 mr-0.5">How hard?</span>
      {OPTIONS.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            onClick={() => onChange(on ? undefined : o.value)}
            aria-pressed={on}
            className={`h-8 px-3 rounded-full text-xs font-medium transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
              on ? "bg-blue-600 text-white" : "bg-gray-800 text-gray-300 ring-1 ring-gray-700/50"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
