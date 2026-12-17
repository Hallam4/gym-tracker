import { PrehabExercise } from "../data/prehabData";
import { clampLevel } from "../lib/prehabSession";

interface Props {
  def: PrehabExercise;        // must have .levels
  level: number;              // current 1-based level
  onLevelChange: (level: number) => void;
}

/** A ladder exercise's level stepper, ladder, prescription and Action / Purpose / Goal. */
export default function LevelHeader({ def, level, onLevelChange }: Props) {
  const levels = def.levels ?? [];
  const count = levels.length;
  const cur = clampLevel(level, count);
  const lvl = levels[cur - 1];
  if (!lvl) return null;

  return (
    <>
      {/* Level stepper */}
      <div className="flex items-center gap-2 mt-3">
        <button
          onClick={() => onLevelChange(clampLevel(cur - 1, count))}
          disabled={cur <= 1}
          aria-label="Previous level"
          className="w-9 h-9 rounded-full bg-gray-800 text-white font-bold touch-target flex items-center justify-center ring-1 ring-gray-700/50 disabled:opacity-30 active:scale-90 transition-all duration-150"
        >
          <span aria-hidden="true">&#9664;</span>
        </button>
        <div className="flex-1 text-center min-w-0">
          <div className="text-xs text-gray-500">Level {cur} of {count}</div>
          <div className="text-sm font-semibold text-white truncate">{lvl.name}</div>
        </div>
        <button
          onClick={() => onLevelChange(clampLevel(cur + 1, count))}
          disabled={cur >= count}
          aria-label="Next level"
          className="w-9 h-9 rounded-full bg-gray-800 text-white font-bold touch-target flex items-center justify-center ring-1 ring-gray-700/50 disabled:opacity-30 active:scale-90 transition-all duration-150"
        >
          <span aria-hidden="true">&#9654;</span>
        </button>
      </div>

      {/* Ladder */}
      <div className="flex items-center gap-1 mt-3" aria-hidden="true">
        {levels.map((l) => {
          const cls = l.level === cur ? "bg-emerald-500" : l.level < cur ? "bg-emerald-800" : "bg-gray-800";
          return <div key={l.level} className={`flex-1 h-1.5 rounded-full ${cls}`} />;
        })}
      </div>

      {/* Prescription + tags */}
      <div className="flex items-center gap-1.5 mt-3 flex-wrap">
        <span className="text-xs bg-gray-800/70 text-gray-300 px-1.5 py-0.5 rounded">{lvl.prescription}</span>
        {lvl.tags.map((t) => (
          <span key={t} className="text-xs bg-gray-800/70 text-gray-300 px-1.5 py-0.5 rounded">{t}</span>
        ))}
      </div>

      {/* Action / Purpose / Goal */}
      <div className="mt-3 space-y-1 text-xs leading-relaxed">
        <p className="text-gray-300"><span className="text-gray-500">Action: </span>{lvl.action}</p>
        <p className="text-gray-300"><span className="text-gray-500">Purpose: </span>{lvl.purpose}</p>
        <p className="text-emerald-300"><span className="text-gray-500">Goal: </span>{lvl.goal}</p>
      </div>
    </>
  );
}
