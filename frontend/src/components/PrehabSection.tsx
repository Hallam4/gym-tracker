import { PrehabSectionDef } from "../data/prehabData";
import type { PrehabLog } from "../hooks/usePrehabLog";
import PrehabLogCard from "./PrehabLogCard";

interface Props {
  section: PrehabSectionDef;
  progress: { done: number; total: number };
  open: boolean;
  onToggle: () => void;
  log: PrehabLog;
  levels: Record<string, number>;
  onLevelChange: (exId: string, level: number) => void;
  onRest: () => void;
}

export default function PrehabSection({ section, progress, open, onToggle, log, levels, onLevelChange, onRest }: Props) {
  const complete = progress.total > 0 && progress.done === progress.total;
  return (
    <div className="mb-3">
      <button
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center justify-between px-1 py-2 touch-target"
      >
        <span className="flex items-center gap-2 text-[15px] font-bold text-gray-200">
          <span aria-hidden="true">{section.icon}</span>
          {section.label}
        </span>
        <span className="flex items-center gap-2">
          <span className={`text-xs tabular-nums ${complete ? "text-green-400" : "text-gray-500"}`}>
            {progress.done}/{progress.total}
          </span>
          <span className={`text-gray-500 text-sm transition-transform duration-200 ${open ? "rotate-90" : ""}`} aria-hidden="true">&#9656;</span>
        </span>
      </button>

      {open && (
        <div className="mt-2">
          {section.exercises.map((def) => (
            <PrehabLogCard key={def.id} def={def} log={log} levels={levels} onLevelChange={onLevelChange} onRest={onRest} />
          ))}
        </div>
      )}
    </div>
  );
}
