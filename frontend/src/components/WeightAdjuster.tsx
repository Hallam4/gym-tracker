import { useState } from "react";
import { sanitizeWeightDraft, commitWeight, stepWeight, loadLabel, unitWord } from "../lib/prehabSession";

interface Props {
  weight: string;                 // the load shown (today's, or carried over from last session)
  step: number;                   // ± increment
  unit: "kg" | "steps";
  kgLabel?: string;               // override for kg cards, e.g. "kg on ankle"
  onWeightChange: (weight: string) => void;
}

export default function WeightAdjuster({ weight, step, unit, kgLabel, onWeightChange }: Props) {
  // While the field is focused we edit a local draft, so a half-typed "6." isn't snapped back.
  // Tapping the field starts the draft EMPTY (the current load shows greyed as the placeholder):
  // typing always replaces the load, without relying on select-on-focus, which iOS Safari can
  // undo with its own caret placement ("1.25" + "6.1" → "1.2561"). Tapping away untyped keeps it.
  const [draft, setDraft] = useState<string | null>(null);
  const label = loadLabel(unit, draft ?? weight, kgLabel);
  const stepWord = unitWord(unit, String(step));

  const commit = () => {
    if (draft === null) return;
    const next = commitWeight(draft, weight);
    setDraft(null);
    if (next !== weight) onWeightChange(next);
  };

  // ± steps from what's typed so far, so it works whether or not the tap blurred the field first.
  const stepBy = (delta: number) => {
    const base = draft !== null ? commitWeight(draft, weight) : weight;
    setDraft(null);
    onWeightChange(stepWeight(base, delta));
  };

  return (
    <div className="flex items-center justify-center gap-4 mt-4">
      <button
        onClick={() => stepBy(-step)}
        aria-label={`Decrease load by ${step} ${stepWord}`}
        className="w-11 h-11 rounded-full bg-gray-800 text-white text-lg font-bold touch-target flex items-center justify-center ring-1 ring-gray-700/50 active:scale-90 transition-all duration-150"
      >
        −
      </button>
      <div className="text-center min-w-[72px]">
        <input
          type="text"
          inputMode={unit === "steps" ? "numeric" : "decimal"}
          value={draft ?? weight}
          placeholder={weight === "" ? "0" : weight}
          onFocus={() => setDraft("")}
          onChange={(e) => setDraft(sanitizeWeightDraft(e.target.value))}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
          aria-label={`Load, ${label}, tap to type`}
          className="w-[72px] bg-transparent text-center text-2xl font-bold text-white tabular-nums placeholder-white focus:placeholder-gray-500 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        />
        <div className="text-xs text-gray-400">{label}</div>
      </div>
      <button
        onClick={() => stepBy(step)}
        aria-label={`Increase load by ${step} ${stepWord}`}
        className="w-11 h-11 rounded-full bg-gray-800 text-white text-lg font-bold touch-target flex items-center justify-center ring-1 ring-gray-700/50 active:scale-90 transition-all duration-150"
      >
        +
      </button>
    </div>
  );
}
