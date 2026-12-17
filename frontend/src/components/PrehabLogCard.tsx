import { PrehabExercise, measureOf } from "../data/prehabData";
import { countedSide, isLogDone, rowsFor } from "../lib/prehabLog";
import { PrehabLog, resolveExercise } from "../hooks/usePrehabLog";
import LevelHeader from "./LevelHeader";
import EffortPicker from "./EffortPicker";
import PrehabSetTable from "./PrehabSetTable";

interface Props {
  def: PrehabExercise;
  log: PrehabLog;
  levels: Record<string, number>;
  onLevelChange: (exId: string, level: number) => void;
  onRest: () => void;             // a ticked set on a loaded or reps exercise starts the rest timer
}

export default function PrehabLogCard({ def, log, levels, onLevelChange, onRest }: Props) {
  const { ex, id, level } = resolveExercise(def, levels);
  const exDay = log.day.exercises[id];
  const rows = rowsFor(ex, id, exDay, log.last, log.legacyLoads);
  const done = isLogDone(ex, rows);
  const ticked = rows.filter((r) => r.side === countedSide(ex) && r.done).length;

  const toggle = (key: string) => {
    if (log.toggleSet(id, key) && (ex.kind === "loaded" || ex.kind === "reps")) onRest();
  };

  return (
    <div className={`bg-gray-900 rounded-2xl py-4 px-4 ring-1 mb-2.5 ${done ? "ring-green-800/50" : "ring-gray-800/60"}`}>
      {/* Header: name (+ note for ladders) + done badge */}
      <div className="flex items-center gap-2">
        <span className="font-medium text-white truncate">{def.name}</span>
        {def.levels && def.note && (
          <span className="text-xs bg-amber-900/40 text-amber-300 px-1.5 py-0.5 rounded shrink-0">{def.note}</span>
        )}
        <span className={`shrink-0 text-xs tabular-nums px-1.5 py-0.5 rounded-md ml-auto ${done ? "bg-green-900/50 text-green-400" : "bg-gray-800/70 text-gray-400"}`}>
          {done && <span className="mr-0.5" aria-hidden="true">&#10003;</span>}
          {ticked}/{ex.sets}
        </span>
      </div>

      {def.levels ? (
        <LevelHeader def={def} level={level ?? 1} onLevelChange={(l) => onLevelChange(def.id, l)} />
      ) : (
        <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
          <span className="text-xs bg-gray-800/70 text-gray-300 px-1.5 py-0.5 rounded">{def.prescription}</span>
          {def.tags.map((t) => (
            <span key={t} className="text-xs bg-gray-800/70 text-gray-300 px-1.5 py-0.5 rounded">{t}</span>
          ))}
          {def.note && <span className="text-xs bg-amber-900/40 text-amber-300 px-1.5 py-0.5 rounded">{def.note}</span>}
        </div>
      )}

      {measureOf(ex) !== "none" && <EffortPicker value={exDay?.effort} onChange={(e) => log.setEffort(id, e)} />}

      <PrehabSetTable
        ex={ex}
        rows={rows}
        onToggle={toggle}
        onWeight={(key, w) => log.setWeight(id, key, w)}
        onAmount={(key, a) => log.setAmount(id, key, a)}
      />
    </div>
  );
}
