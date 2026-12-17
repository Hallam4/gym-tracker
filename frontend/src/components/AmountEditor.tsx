import { useState } from "react";

interface Props {
  value: string;                  // reps or seconds shown on the row ("" = none yet)
  step: number;                   // 1 for reps, 5 for seconds
  unit: "reps" | "seconds";
  onChange: (value: string) => void;
}

const toInt = (s: string): number => parseInt(s, 10) || 0;

/** − / type / + for a set's reps or seconds. Whole numbers only, never below 0. */
export default function AmountEditor({ value, step, unit, onChange }: Props) {
  // Same typing rules as WeightAdjuster: the draft starts empty on focus (the value shows as the
  // placeholder), so typing always replaces it; tapping away untyped keeps the value.
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    if (draft === null) return;
    const next = draft === "" ? value : String(toInt(draft));
    setDraft(null);
    if (next !== value) onChange(next);
  };

  const stepBy = (delta: number) => {
    const base = draft !== null && draft !== "" ? draft : value;
    setDraft(null);
    onChange(String(Math.max(0, toInt(base) + delta)));
  };

  return (
    <div className="flex items-center justify-center gap-4 mt-4">
      <button
        onClick={() => stepBy(-step)}
        aria-label={`Decrease by ${step} ${unit}`}
        className="w-11 h-11 rounded-full bg-gray-800 text-white text-lg font-bold touch-target flex items-center justify-center ring-1 ring-gray-700/50 active:scale-90 transition-all duration-150"
      >
        −
      </button>
      <div className="text-center min-w-[72px]">
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          value={draft ?? value}
          placeholder={value === "" ? "0" : value}
          onFocus={() => setDraft("")}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 4))}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
          aria-label={`${unit === "reps" ? "Reps" : "Seconds"}, tap to type`}
          className="w-[72px] bg-transparent text-center text-2xl font-bold text-white tabular-nums placeholder-white focus:placeholder-gray-500 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        />
        <div className="text-xs text-gray-400">{unit}</div>
      </div>
      <button
        onClick={() => stepBy(step)}
        aria-label={`Increase by ${step} ${unit}`}
        className="w-11 h-11 rounded-full bg-gray-800 text-white text-lg font-bold touch-target flex items-center justify-center ring-1 ring-gray-700/50 active:scale-90 transition-all duration-150"
      >
        +
      </button>
    </div>
  );
}
