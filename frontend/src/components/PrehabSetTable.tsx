import { Fragment, useState } from "react";
import { PrehabExercise, measureOf } from "../data/prehabData";
import { RowView, Side, sidesOf } from "../lib/prehabLog";
import WeightAdjuster from "./WeightAdjuster";
import AmountEditor from "./AmountEditor";

interface Props {
  ex: PrehabExercise;         // the ACTIVE exercise (activeExercise)
  rows: RowView[];
  onToggle: (key: string) => void;
  onWeight: (key: string, weight: string) => void;
  onAmount: (key: string, amount: string) => void;
}

const SIDE_LABEL: Record<Side, string> = { R: "Right", L: "Left", "": "" };

/** One row per set: last time, weight, reps or seconds, tick. Right then Left for sided exercises. */
export default function PrehabSetTable({ ex, rows, onToggle, onWeight, onAmount }: Props) {
  // One editor open at a time, under its row.
  const [open, setOpen] = useState<{ key: string; field: "weight" | "amount" } | null>(null);
  const measure = measureOf(ex);
  const loaded = ex.kind === "loaded";
  const hasAmount = measure !== "none";
  const unit = ex.unit ?? "kg";
  const columns = `3.25rem minmax(0,1fr) ${loaded ? "3.5rem " : ""}${hasAmount ? "3.5rem " : ""}2.75rem`;

  const toggleOpen = (key: string, field: "weight" | "amount") =>
    setOpen((o) => (o && o.key === key && o.field === field ? null : { key, field }));

  const tick = (key: string) => {
    if (open?.key === key) setOpen(null);
    onToggle(key);
  };

  return (
    <div className="mt-3" role="group" aria-label={`Sets for ${ex.name}`}>
      {sidesOf(ex).map((side) => {
        const sideWord = SIDE_LABEL[side];
        return (
          <div key={side} className="mt-2 first:mt-0">
            {(hasAmount || loaded || sideWord) && (
              <div className="grid gap-2 items-end px-0.5 pb-1 text-[11px] text-gray-500" style={{ gridTemplateColumns: columns }}>
                <span className="text-xs font-semibold text-gray-300">{sideWord}</span>
                <span>{hasAmount ? "last time" : ""}</span>
                {loaded && <span className="text-center">{unit === "steps" ? "steps" : "kg"}</span>}
                {hasAmount && <span className="text-center">{measure === "seconds" ? "s" : "reps"}</span>}
                <span aria-hidden="true" />
              </div>
            )}

            {rows.filter((r) => r.side === side).map((r) => {
              const what = `${sideWord ? `${sideWord} ` : ""}set ${r.set}`;
              const isOpen = (field: "weight" | "amount") => open?.key === r.key && open.field === field;
              return (
                <Fragment key={r.key}>
                  <div className="grid gap-2 items-center py-1 px-0.5" style={{ gridTemplateColumns: columns }}>
                    <span className="text-sm text-gray-400">Set {r.set}</span>
                    <span className="text-sm text-gray-500 tabular-nums truncate">{hasAmount ? r.last : ""}</span>
                    {loaded && (
                      <button
                        onClick={() => toggleOpen(r.key, "weight")}
                        aria-expanded={isOpen("weight")}
                        aria-label={`${what} weight ${r.weight === "" ? "not set" : `${r.weight} ${unit === "steps" ? "steps" : "kg"}`}. Tap to change.`}
                        className={`h-10 touch-target rounded-lg text-sm font-semibold tabular-nums transition-all duration-150 active:scale-95 ${
                          isOpen("weight") ? "bg-gray-700 ring-2 ring-blue-500" : "bg-gray-800/70"
                        } ${r.done ? "text-white" : "text-gray-300"}`}
                      >
                        {r.weight === "" ? "-" : r.weight}
                      </button>
                    )}
                    {hasAmount && (
                      <button
                        onClick={() => toggleOpen(r.key, "amount")}
                        aria-expanded={isOpen("amount")}
                        aria-label={`${what} ${measure === "seconds" ? "seconds" : "reps"} ${r.amount === "" ? "not set" : r.amount}. Tap to change.`}
                        className={`h-10 touch-target rounded-lg text-sm font-semibold tabular-nums transition-all duration-150 active:scale-95 ${
                          isOpen("amount") ? "bg-gray-700 ring-2 ring-blue-500" : "bg-gray-800/70"
                        } ${r.done ? "text-white" : "text-gray-300"}`}
                      >
                        {r.amount === "" ? "-" : r.amount}
                      </button>
                    )}
                    <button
                      onClick={() => tick(r.key)}
                      aria-pressed={r.done}
                      aria-label={r.done ? `${what} done. Tap to undo.` : `Log ${what}.`}
                      className={`set-btn h-10 rounded-lg font-bold text-base touch-target flex items-center justify-center ${
                        r.done ? "bg-green-700 text-white" : "bg-gray-800 text-gray-600 ring-1 ring-gray-700/50"
                      }`}
                    >
                      <span aria-hidden="true">&#10003;</span>
                    </button>
                  </div>

                  {(isOpen("weight") || isOpen("amount")) && (
                    <div className="rounded-xl bg-gray-800/40 pb-4 mb-1">
                      {isOpen("weight") ? (
                        <WeightAdjuster
                          weight={r.weight}
                          step={ex.weightStep ?? 2.5}
                          unit={unit}
                          kgLabel={ex.loadLabel}
                          onWeightChange={(w) => onWeight(r.key, w)}
                        />
                      ) : (
                        <AmountEditor
                          value={r.amount}
                          step={measure === "seconds" ? 5 : 1}
                          unit={measure === "seconds" ? "seconds" : "reps"}
                          onChange={(a) => onAmount(r.key, a)}
                        />
                      )}
                    </div>
                  )}
                </Fragment>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
