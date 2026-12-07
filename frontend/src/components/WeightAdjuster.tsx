import { useState } from "react";
import { sanitizeWeightDraft, commitWeight, stepWeight } from "../lib/prehabSession";

interface Props {
  weight: string;                 // the load shown (today's, or carried over from last session)
  step: number;                   // ± increment
  unit: "kg" | "steps";
  onWeightChange: (weight: string) => void;
}

const LABEL: Record<Props["unit"], string> = { kg: "kg in hand", steps: "steps from anchor" };

export default function WeightAdjuster({ weight, step, unit, onWeightChange }: Props) {
  // While the field is focused we edit a local draft, so a half-typed "6." isn't snapped back.
  const [draft, setDraft] = useState<string | null>(null);
  const label = LABEL[unit];

  const commit = () => {
    if (draft === null) return;
    const next = commitWeight(draft, weight);
    setDraft(null);
    if (next !== weight) onWeightChange(next);
  };

  return (
    <div className="flex items-center justify-center gap-4 mt-4">
      <button
        onClick={() => onWeightChange(stepWeight(weight, -step))}
        aria-label={`Decrease load by ${step} ${unit}`}
        className="w-11 h-11 rounded-full bg-gray-800 text-white text-lg font-bold touch-target flex items-center justify-center ring-1 ring-gray-700/50 active:scale-90 transition-all duration-150"
      >
        −
      </button>
      <div className="text-center min-w-[72px]">
        <input
          type="text"
          inputMode={unit === "steps" ? "numeric" : "decimal"}
          value={draft ?? weight}
          placeholder="0"
          onFocus={(e) => { setDraft(weight); e.target.select(); }}
          onChange={(e) => setDraft(sanitizeWeightDraft(e.target.value))}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
          aria-label={`Load, ${label}, tap to type`}
          className="w-[72px] bg-transparent text-center text-2xl font-bold text-white tabular-nums placeholder-white rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        />
        <div className="text-xs text-gray-400">{label}</div>
      </div>
      <button
        onClick={() => onWeightChange(stepWeight(weight, step))}
        aria-label={`Increase load by ${step} ${unit}`}
        className="w-11 h-11 rounded-full bg-gray-800 text-white text-lg font-bold touch-target flex items-center justify-center ring-1 ring-gray-700/50 active:scale-90 transition-all duration-150"
      >
        +
      </button>
    </div>
  );
}
