import { useState, useCallback, useEffect, useRef } from "react";
import { Exercise } from "../api/gym";
import { commitWeight, sanitizeWeightDraft } from "../lib/prehabSession";

const MAX_SETS = 5;

function fmtTime(s: number) {
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;
}

/** Format prev_sets into a human-readable string like "3x10" or "10, 10, 8" */
function fmtPrevSets(sets: number[]): string {
  if (sets.length === 0) return "";
  const allSame = sets.every((s) => s === sets[0]);
  if (allSame) return `${sets.length}\u00d7${sets[0]}`;
  return sets.join(", ");
}

interface Props {
  exercise: Exercise;
  timerSeconds: number;
  lastGroupSetTime: number | null;
  onSetComplete: (setIndex: number, reps: number) => void;
  onSetUndo?: (setIndex: number) => void;
  /** Reps changed on a set already logged: no new set, so no rest timer and no new set time. */
  onSetRepsChange?: (setIndex: number, reps: number) => void;
  /** Reps left in the tank after the last set ("0", "1", "2", "3+", or "" for not said). */
  rir?: string;
  onRirChange?: (rir: string) => void;
  onSetTimeCapture?: (setIndex: number, time: number | null) => void;
  onWeightChange: (weight: string) => void;
  onNotesChange?: (notes: string) => void;
  initialSetTimes?: (number | null)[];
  onProgressChange?: (done: number, total: number) => void;
  hideSetInfo?: boolean;
  className?: string;
  expanded?: boolean;
  onToggleExpand?: () => void;
  isDeload?: boolean;
  isSkipped?: boolean;
  onSkipToggle?: () => void;
}

export default function ExerciseCard({
  exercise,
  timerSeconds,
  lastGroupSetTime,
  onSetComplete,
  onSetUndo,
  onSetRepsChange,
  rir = "",
  onRirChange,
  onSetTimeCapture,
  onWeightChange,
  onNotesChange,
  initialSetTimes,
  onProgressChange,
  hideSetInfo,
  className = "mb-3",
  expanded: controlledExpanded,
  onToggleExpand,
  isDeload = false,
  isSkipped = false,
  onSkipToggle,
}: Props) {
  const [localExpanded, setLocalExpanded] = useState(false);
  const isExpanded = controlledExpanded ?? localExpanded;
  const toggleExpand = onToggleExpand ?? (() => setLocalExpanded((e) => !e));
  // Only evolve mode pre-fills the suggested (bumped) weight. strength is
  // suggest-only — show the readiness hint but leave the working weight in place.
  const mode = exercise.mode || "evolve";
  const useSuggested = mode === "evolve" && exercise.suggested_weight != null;
  // exercise.weight is already the weight he'll lift: what he set this session, else the starting
  // weight (lib/workoutWeight). The save sends the same number, so the two never differ.
  const [localWeight, setLocalWeight] = useState(exercise.weight);
  const [localNotes, setLocalNotes] = useState(exercise.notes);
  const [completedSets, setCompletedSets] = useState<(number | null)[]>(() => {
    const parsed = exercise.set_results.map((s) => (s ? parseInt(s) || null : null));
    while (parsed.length < MAX_SETS) parsed.push(null);
    return parsed;
  });
  const [setTimes, setSetTimes] = useState<(number | null)[]>(() =>
    initialSetTimes ?? Array.from({ length: MAX_SETS }, () => null)
  );
  const [justCompleted, setJustCompleted] = useState<number | null>(null);
  const [activeSetIndex, setActiveSetIndex] = useState<number | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout>>();

  // Variable set range: setMin = committed minimum (counts toward "done"),
  // setMin..setMax = in-range optional, beyond setMax = bonus.
  const setMin = exercise.set_min || parseInt(exercise.sets) || 3;
  const setMax = Math.max(exercise.set_max || 0, setMin);
  // Lock target at mount time so it doesn't change when adjusting weight mid-workout
  const [targetReps] = useState(() => {
    return (useSuggested ? parseInt(exercise.suggested_target ?? "") : 0) || parseInt(exercise.target) || parseInt(exercise.reps) || 10;
  });

  const normalDone = completedSets.slice(0, setMin).filter((s) => s !== null).length;
  const bonusDone = completedSets.slice(setMin).filter((s) => s !== null).length;
  const allDone = normalDone === setMin;

  // Mode-keyed progression signal. evolve pre-fills the bump ("Weight up!");
  // strength only signals readiness ("Ready to add weight") without auto-bumping.
  const suggestedWeight = exercise.suggested_weight;
  const prevWeight = exercise.prev_weight;
  const isWeightIncrease = suggestedWeight != null && prevWeight != null && parseFloat(suggestedWeight) > prevWeight;
  const showWeightUp = mode === "evolve" && isWeightIncrease;
  const showStrengthReady = mode === "strength" && isWeightIncrease;

  useEffect(() => {
    if (isSkipped) {
      onProgressChange?.(0, 0);
    } else {
      onProgressChange?.(normalDone, setMin);
    }
  }, [normalDone, setMin, onProgressChange, isSkipped]);

  // Reset local state when exercise is skipped
  useEffect(() => {
    if (isSkipped) {
      setCompletedSets(Array.from({ length: MAX_SETS }, () => null));
      setSetTimes(Array.from({ length: MAX_SETS }, () => null));
    }
  }, [isSkipped]);

  useEffect(() => {
    return () => {
      if (popTimerRef.current) clearTimeout(popTimerRef.current);
    };
  }, []);

  // The ± jump: the exercise's own Increment (sheet), else 2.5 kg.
  const step = exercise.increment && exercise.increment > 0 ? exercise.increment : 2.5;

  // Typing a weight: same rules as Prehab's box. The draft starts empty on focus (the weight shows as
  // the placeholder) so iOS can't append to it; tapping away untyped keeps the weight.
  const [weightDraft, setWeightDraft] = useState<string | null>(null);
  const weightInputRef = useRef<HTMLInputElement>(null);
  const setButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const commitTypedWeight = useCallback(() => {
    if (weightDraft === null) return;
    const next = commitWeight(weightDraft, localWeight);
    setWeightDraft(null);
    if (next !== localWeight) {
      setLocalWeight(next);
      onWeightChange(next);
    }
  }, [weightDraft, localWeight, onWeightChange]);

  const adjustWeight = useCallback(
    (delta: number) => {
      const base = weightDraft !== null ? commitWeight(weightDraft, localWeight) : localWeight;
      // If iOS kept the box focused, the next digit would append to the stepped weight: let it go.
      if (weightDraft !== null) weightInputRef.current?.blur();
      setWeightDraft(null);
      const current = parseFloat(base) || 0;
      const newWeight = String(Math.max(0, Math.round((current + delta) * 100) / 100));
      setLocalWeight(newWeight);
      onWeightChange(newWeight);
    },
    [weightDraft, localWeight, onWeightChange]
  );

  /** Take a logged set back (now only from its Undo button: a stray tap no longer deletes it). */
  const undoSet = useCallback(
    (setIndex: number) => {
      const newSets = [...completedSets];
      const newTimes = [...setTimes];
      newSets[setIndex] = null;
      newTimes[setIndex] = null;
      setJustCompleted(null);
      setActiveSetIndex(null);
      onSetUndo?.(setIndex);
      onSetTimeCapture?.(setIndex, null);
      setCompletedSets(newSets);
      setSetTimes(newTimes);
      // The Undo row goes away: keep focus on that set's button rather than dropping it to the page.
      requestAnimationFrame(() => setButtonRefs.current[setIndex]?.focus());
    },
    [completedSets, setTimes, onSetUndo, onSetTimeCapture]
  );

  const handleSetTap = useCallback(
    (setIndex: number) => {
      const newSets = [...completedSets];
      const newTimes = [...setTimes];
      if (newSets[setIndex] !== null) {
        // A logged set: select it (to fix its reps or undo it), or tap again to put it down.
        setActiveSetIndex((cur) => (cur === setIndex ? null : setIndex));
        return;
      }
      newSets[setIndex] = targetReps;
      newTimes[setIndex] = timerSeconds;
      onSetComplete(setIndex, targetReps);
      onSetTimeCapture?.(setIndex, timerSeconds);
      setJustCompleted(setIndex);
      setActiveSetIndex(setIndex);
      if (popTimerRef.current) clearTimeout(popTimerRef.current);
      popTimerRef.current = setTimeout(() => setJustCompleted(null), 300);
      setCompletedSets(newSets);
      setSetTimes(newTimes);
    },
    [completedSets, setTimes, targetReps, timerSeconds, onSetComplete, onSetTimeCapture]
  );

  const handleRepsAdjust = useCallback(
    (setIndex: number, delta: number) => {
      const newSets = [...completedSets];
      const current = newSets[setIndex] ?? targetReps;
      const newReps = Math.max(0, current + delta);
      newSets[setIndex] = newReps;
      setCompletedSets(newSets);
      // Fixing reps keeps the set's time and doesn't restart the rest timer.
      if (onSetRepsChange) onSetRepsChange(setIndex, newReps);
      else onSetComplete(setIndex, newReps);
    },
    [completedSets, targetReps, onSetComplete, onSetRepsChange]
  );

  const handleNotesChange = useCallback(
    (value: string) => {
      setLocalNotes(value);
      onNotesChange?.(value);
    },
    [onNotesChange]
  );

  return (
    <div className={`bg-gray-900 rounded-2xl py-5 px-4 ring-1 ${isDeload && !isSkipped ? "ring-amber-800/40" : "ring-gray-800/60"} ${isSkipped ? "opacity-50" : ""} ${className}`}>
      {/* Exercise header */}
      <div className="flex items-center gap-2">
      <button
        type="button"
        className="flex items-center justify-between flex-1 min-w-0 cursor-pointer select-none text-left min-h-[44px] active:opacity-80 transition-opacity duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg"
        onClick={toggleExpand}
        aria-expanded={isExpanded}
        aria-controls={`exercise-details-${exercise.sheet_row}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`text-gray-400 text-sm transition-transform duration-200 shrink-0 ${
              isExpanded ? "rotate-90" : ""
            }`}
            aria-hidden="true"
          >
            &#9656;
          </span>
          <div className="min-w-0 flex-1">
            {/* Row 1: Name + set count + timer */}
            <div className="flex items-center gap-2">
              <span className="font-medium text-white truncate">{exercise.name}</span>
              {isSkipped ? (
                <div className="shrink-0 text-xs px-1.5 py-0.5 rounded-md bg-amber-900/50 text-amber-400">
                  Skipped
                </div>
              ) : (
                <div className={`shrink-0 text-xs tabular-nums px-1.5 py-0.5 rounded-md ${
                  allDone
                    ? "bg-green-900/50 text-green-400"
                    : "bg-gray-800/70 text-gray-400"
                }`}>
                  {allDone && <span className="mr-0.5" aria-hidden="true">&#10003;</span>}
                  <span className="sr-only">{normalDone} of {setMin} sets completed{bonusDone > 0 ? `, plus ${bonusDone} bonus` : ""}</span>
                  <span aria-hidden="true">
                    {normalDone}/{setMin}
                    {bonusDone > 0 && (
                      <span className="text-blue-400"> +{bonusDone}</span>
                    )}
                  </span>
                </div>
              )}
              {lastGroupSetTime != null && (
                <span className="shrink-0 text-[11px] font-mono text-gray-300" aria-label={`Last set at ${fmtTime(lastGroupSetTime)}`}>
                  {fmtTime(lastGroupSetTime)}
                </span>
              )}
            </div>

            {/* Row 2: Target info pills */}
            <div className="flex items-center gap-1.5 mt-1 flex-wrap">
              {!hideSetInfo && (
                <span className="text-xs bg-gray-800/70 text-gray-300 px-1.5 py-0.5 rounded">
                  {exercise.sets} sets
                </span>
              )}
              <span className="text-xs bg-gray-800/70 text-gray-300 px-1.5 py-0.5 rounded">
                {exercise.reps} reps
              </span>
              {exercise.target && (
                <span className="text-xs bg-blue-900/40 text-blue-400 px-1.5 py-0.5 rounded">
                  Target {targetReps} @ {localWeight}kg
                </span>
              )}
              {/* A new or renamed exercise with no Muscle Map row silently drops out of the muscle chart */}
              {exercise.in_muscle_map === false && (
                <span className="text-xs bg-amber-900/40 text-amber-300 px-1.5 py-0.5 rounded">
                  Not in Muscle Map<span className="sr-only">: this exercise won't count in the muscle chart</span>
                </span>
              )}
              {/* First session back after time off: a lighter start (backend reentry) */}
              {exercise.reentry_percent != null && (
                <span className="text-xs bg-blue-900/40 text-blue-300 px-1.5 py-0.5 rounded">
                  Back after {exercise.reentry_weeks} weeks: {exercise.reentry_percent}%
                  <span className="sr-only"> of your last working weight, to ease back in</span>
                </span>
              )}
              {/* Stalled: advice only, nothing changes on its own */}
              {exercise.stall && (
                <span className="text-xs bg-amber-900/40 text-amber-300 px-1.5 py-0.5 rounded">
                  Stalled: try 10% lighter or a swap
                  <span className="sr-only">
                    {exercise.stall === "below_min" ? ", short of the minimum reps two sessions running" : ", no gain over the last 4 sessions"}
                  </span>
                </span>
              )}
              {/* The sheet's Reps cell isn't a number, a range or AMRAP: the range shown is a guess, and no weight is written back */}
              {exercise.reps_unreadable && (
                <span className="text-xs bg-amber-900/40 text-amber-300 px-1.5 py-0.5 rounded">
                  Reps cell not understood<span className="sr-only">: check this exercise's Reps cell in your sheet</span>
                </span>
              )}
            </div>

            {/* Row 3: Progression signal — keyed on mode. evolve auto-bumps the
                weight; strength only signals readiness (you bump it yourself). */}
            {showWeightUp && (
              <div className="mt-1">
                <span className="inline-flex items-center gap-1 text-[13px] font-medium bg-green-900/40 text-green-400 px-2 py-0.5 rounded-full">
                  <span aria-hidden="true">&#8593;</span>
                  Weight up! Hit your top reps
                </span>
              </div>
            )}
            {showStrengthReady && (
              <div className="mt-1">
                <span className="inline-flex items-center gap-1 text-[13px] font-medium bg-amber-900/40 text-amber-300 px-2 py-0.5 rounded-full">
                  <span aria-hidden="true">&#9733;</span>
                  Ready to add weight
                </span>
              </div>
            )}
          </div>
        </div>
      </button>
      </div>

      {/* Expand/collapse with CSS grid animation */}
      <div
        id={`exercise-details-${exercise.sheet_row}`}
        className={`grid transition-[grid-template-rows] duration-300 ease-out ${
          isExpanded ? "grid-rows-expand" : "grid-rows-collapse"
        }`}
      >
        <div className="grid-expand-inner">
          {/* Previous session context + Skip */}
          <div className="flex items-center justify-between mt-3 mb-3">
            {exercise.prev_sets && exercise.prev_sets.length > 0 ? (
              <div className="min-w-0 text-[11px] text-gray-500">
                <div>
                  Last: {fmtPrevSets(exercise.prev_sets)}
                  {exercise.prev_weight != null && ` @ ${exercise.prev_weight}kg`}
                </div>
                {exercise.prev_notes && (
                  <div className="text-gray-400 truncate" title={exercise.prev_notes}>Note: {exercise.prev_notes}</div>
                )}
              </div>
            ) : <div />}
            {onSkipToggle && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onSkipToggle(); }}
                className={`shrink-0 text-xs font-medium px-2 py-1 rounded-lg transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  isSkipped
                    ? "bg-amber-900/50 text-amber-400 ring-1 ring-amber-700/50"
                    : "bg-gray-800/50 text-gray-500 hover:text-gray-400 hover:bg-gray-800"
                }`}
                aria-label={isSkipped ? `Unskip ${exercise.name}` : `Skip ${exercise.name}`}
              >
                {isSkipped ? "Skipped" : "Skip"}
              </button>
            )}
          </div>

          {/* Weight adjuster */}
          <fieldset className="flex items-center justify-center gap-4 mb-4 border-0 p-0 m-0">
            <legend className="sr-only">Weight for {exercise.name}</legend>
            <button
              onClick={() => adjustWeight(-step)}
              aria-label={`Decrease weight by ${step}kg for ${exercise.name}`}
              className="w-12 h-12 rounded-full bg-gray-800 text-white text-lg font-bold touch-target flex items-center justify-center hover:bg-gray-700 active:scale-90 transition-all duration-150 ring-1 ring-gray-700/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              -
            </button>
            <div className="text-center">
              {/* Announced on a change; not the box itself, which would read out every keystroke */}
              <span className="sr-only" aria-live="polite">{weightDraft === null ? `${localWeight} kg` : ""}</span>
              <div className="flex items-baseline justify-center gap-1">
                <input
                  ref={weightInputRef}
                  type="text"
                  inputMode="decimal"
                  value={weightDraft ?? localWeight}
                  placeholder={localWeight === "" ? "0" : localWeight}
                  onFocus={() => setWeightDraft("")}
                  onChange={(e) => setWeightDraft(sanitizeWeightDraft(e.target.value))}
                  onBlur={commitTypedWeight}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  aria-label={`Weight for ${exercise.name}, ${localWeight} kg, tap to type`}
                  className="w-[84px] bg-transparent text-center text-2xl font-bold text-white tabular-nums placeholder-white focus:placeholder-gray-500 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                />
                <span className="text-sm font-normal text-gray-300">kg</span>
              </div>
              {prevWeight != null && (
                <div className="text-[10px] text-gray-500 mt-0.5">
                  prev {prevWeight}kg
                  {isWeightIncrease && suggestedWeight != null && (
                    <span className="text-green-400"> → {suggestedWeight}kg</span>
                  )}
                </div>
              )}
            </div>
            <button
              onClick={() => adjustWeight(step)}
              aria-label={`Increase weight by ${step}kg for ${exercise.name}`}
              className="w-12 h-12 rounded-full bg-gray-800 text-white text-lg font-bold touch-target flex items-center justify-center hover:bg-gray-700 active:scale-90 transition-all duration-150 ring-1 ring-gray-700/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              +
            </button>
          </fieldset>

          {/* Set buttons */}
          <div className="grid grid-cols-5 gap-2.5" role="group" aria-label={`Sets for ${exercise.name}`}>
            {Array.from({ length: MAX_SETS }, (_, i) => {
              // Three tiers: required (< setMin), in-range optional (setMin..setMax), bonus (>= setMax)
              const isBonus = i >= setMax;
              const isInRange = !isBonus && i >= setMin;
              const isDone = completedSets[i] !== null;
              const reps = completedSets[i];

              let btnClass: string;
              if (isDone) {
                if (isBonus) {
                  btnClass = "bg-blue-800 text-blue-200";
                } else if (exercise.is_amrap) {
                  btnClass = "bg-green-700 text-white";
                } else {
                  const repMin = exercise.rep_min ?? targetReps;
                  const repMax = exercise.rep_max ?? targetReps;
                  if (reps! >= repMax) {
                    btnClass = "bg-green-700 text-white";
                  } else if (reps! >= targetReps) {
                    btnClass = "bg-teal-700 text-white";
                  } else if (reps! >= repMin) {
                    btnClass = "bg-amber-600 text-white";
                  } else {
                    btnClass = "bg-red-700 text-white";
                  }
                }
              } else if (isBonus) {
                btnClass = "bg-gray-800/30 text-gray-600 border border-dashed border-gray-700/50 opacity-60";
              } else if (isInRange) {
                // In-range optional set: solid (loggable) but muted vs required
                btnClass = "bg-gray-800/60 text-gray-500 opacity-70";
              } else {
                btnClass = "bg-gray-800 text-gray-400";
              }

              let label: React.ReactNode;
              if (isDone) {
                label = reps;
              } else if (isBonus) {
                label = "+";
              } else {
                label = `S${i + 1}`;
              }

              const ariaLabel = isDone
                ? `Set ${i + 1}: ${reps} reps completed. Tap to select, to change its reps or undo it.`
                : isBonus
                  ? `Bonus set ${i + 1 - setMax}. Tap to log.`
                  : isInRange
                    ? `Optional in-range set ${i + 1}. Tap to log ${targetReps} reps.`
                    : `Set ${i + 1}. Tap to log ${targetReps} reps.`;

              // Show prev rep count under empty sets for comparison
              const prevRep = exercise.prev_sets?.[i];

              return (
                <div key={i} className="text-center">
                  <button
                    ref={(el) => { setButtonRefs.current[i] = el; }}
                    aria-pressed={isDone ? activeSetIndex === i : undefined}
                    onClick={() => handleSetTap(i)}
                    aria-label={ariaLabel}
                    className={`set-btn w-full h-12 rounded-lg font-bold text-lg touch-target transition-all duration-200 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${btnClass} ${
                      justCompleted === i ? "animate-pop" : ""
                    } ${isDone && activeSetIndex === i ? "ring-2 ring-white/70 ring-offset-2 ring-offset-gray-900" : ""}`}
                  >
                    {label}
                  </button>
                  {isDone && setTimes[i] != null && (
                    <div className="text-[11px] font-mono text-gray-300 mt-0.5" aria-hidden="true">
                      {fmtTime(setTimes[i]!)}
                    </div>
                  )}
                  {!isDone && !isBonus && prevRep != null && (
                    <div className="text-[10px] text-gray-600 mt-0.5" aria-hidden="true">
                      {prevRep}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* The selected logged set: fix its reps or undo it (a tap on a set no longer deletes it) */}
          {activeSetIndex !== null && completedSets[activeSetIndex] !== null && (
            <div className="flex items-center justify-center gap-2 mt-2" role="group" aria-label={`Set ${activeSetIndex + 1}`}>
              <span className="text-xs text-gray-400 mr-1">Set {activeSetIndex + 1}</span>
              <button
                onClick={() => handleRepsAdjust(activeSetIndex, -1)}
                aria-label={`Decrease reps for set ${activeSetIndex + 1}`}
                className="w-11 h-11 rounded-full bg-gray-800 text-white text-lg font-bold touch-target flex items-center justify-center ring-1 ring-gray-700/50 active:scale-90 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                −
              </button>
              <span className="min-w-[56px] text-center text-sm font-semibold text-white tabular-nums">{completedSets[activeSetIndex]} reps</span>
              <button
                onClick={() => handleRepsAdjust(activeSetIndex, 1)}
                aria-label={`Increase reps for set ${activeSetIndex + 1}`}
                className="w-11 h-11 rounded-full bg-gray-800 text-white text-lg font-bold touch-target flex items-center justify-center ring-1 ring-gray-700/50 active:scale-90 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                +
              </button>
              <button
                onClick={() => undoSet(activeSetIndex)}
                aria-label={`Undo set ${activeSetIndex + 1}`}
                className="ml-2 px-3 h-11 rounded-xl bg-gray-800 text-amber-300 text-sm font-semibold touch-target ring-1 ring-gray-700/50 active:scale-95 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                Undo
              </button>
            </div>
          )}

          {/* Reps left in the tank, once the required sets are done (optional): 0 holds the weight
              next time; 3+ counts as ready to go up. Tap the chosen one again to clear it. */}
          {allDone && !isSkipped && onRirChange && (
            <div className="flex items-center justify-center gap-1.5 mt-3" role="group" aria-label="Reps left in the tank after your last set">
              <span className="text-xs text-gray-400 mr-1">Reps left?</span>
              {["0", "1", "2", "3+"].map((v) => (
                <button
                  key={v}
                  onClick={() => onRirChange(rir === v ? "" : v)}
                  aria-pressed={rir === v}
                  className={`min-w-[44px] h-10 px-2 rounded-xl text-sm font-semibold touch-target transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    rir === v ? "bg-blue-600 text-white" : "bg-gray-800 text-gray-300 ring-1 ring-gray-700/50"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          )}

          {/* Notes -- editable textarea */}
          <label className="sr-only" htmlFor={`notes-${exercise.sheet_row}`}>
            Notes for {exercise.name}
          </label>
          <textarea
            id={`notes-${exercise.sheet_row}`}
            value={localNotes}
            onChange={(e) => handleNotesChange(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            placeholder="Notes..."
            rows={1}
            className="w-full mt-3 bg-gray-800/50 text-sm text-gray-300 placeholder:text-gray-500 rounded-lg px-3 py-2.5 resize-y min-h-[44px] max-h-32 ring-1 ring-gray-700/50 focus-visible:ring-blue-500/70 focus-visible:outline-none transition-shadow duration-200"
          />
        </div>
      </div>
    </div>
  );
}
