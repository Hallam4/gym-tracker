import { useState, useCallback, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, WorkoutSession, WorkoutSummaryResponse, CompletedExercise } from "../api/gym";
import ExerciseCard from "./ExerciseCard";
import { groupExercises } from "../utils/groupExercises";
import { useSessionPersist, SessionState } from "../hooks/useSessionPersist";
import { fmtDate } from "../utils/formatDate";
import Toast from "./Toast";
import ConfirmModal from "./ConfirmModal";
import WorkoutSummary from "./WorkoutSummary";
import FloatingTimerDock from "./FloatingTimerDock";
import { saveWorkout } from "../lib/workoutSave";
import { startingWeight } from "../lib/workoutWeight";
import { clearSession, latestInProgress, workoutDate } from "../lib/sessionStore";
import { FlowState, flowStep, groupProgress } from "../lib/cardFlow";

const TYPES = ["U1", "L1", "U2", "L2", "Arm"] as const;
const TYPE_LABELS: Record<string, string> = {
  U1: "Upper 1",
  L1: "Lower 1",
  U2: "Upper 2",
  L2: "Lower 2",
  Arm: "Arms",
};

const MAX_SETS = 5;
const REST_DURATION_S = 240; // 4 minutes

export default function TodayWorkout({ onActiveChange, active = true, startRequest }: {
  onActiveChange?: (active: boolean) => void;
  active?: boolean;
  /** Home's "Next up" / Start: open this workout (a new `at` each tap). */
  startRequest?: { type: string; at: number } | null;
}) {
  // Open on the workout in progress, if any (29 Dec review: after the phone reloaded the app it
  // reopened on U1 and the sets looked gone).
  const [selectedType, setSelectedType] = useState<string>(() => {
    try { return latestInProgress(localStorage, [...TYPES], Date.now()) ?? "U1"; } catch { return "U1"; }
  });
  const [timerSeconds, setTimerSeconds] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [groupLastSetTime, setGroupLastSetTime] = useState<Map<number, number>>(new Map());
  const [progressMap, setProgressMap] = useState<Map<string, { done: number; total: number }>>(new Map());
  const [expandedGroups, setExpandedGroups] = useState<Set<number>>(new Set());
  const [summaryData, setSummaryData] = useState<WorkoutSummaryResponse | null>(null);
  const [skippedExercises, setSkippedExercises] = useState<Set<number>>(new Set());
  const [isDeload, setIsDeload] = useState(false);
  const [headerExpanded, setHeaderExpanded] = useState(false);
  const [pendingTypeSwitch, setPendingTypeSwitch] = useState<string | null>(null);
  const [resetConfirmVisible, setResetConfirmVisible] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  // The workout type whose saved state is loaded. Cards render only once it matches the selected
  // type: on a switch they'd otherwise mount with the previous type's weights for shared names.
  const [loadedType, setLoadedType] = useState<string | null>(null);
  const selectedTypeRef = useRef(selectedType);
  selectedTypeRef.current = selectedType;
  const [restTimerEnd, setRestTimerEnd] = useState<number | null>(null);
  const [restCountdown, setRestCountdown] = useState<number | null>(null);
  const [restTimerDone, setRestTimerDone] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval>>();
  const restDoneTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const soundIntervalRef = useRef<ReturnType<typeof setInterval>>();
  const longPressRef = useRef<ReturnType<typeof setTimeout>>();
  const longPressFiredRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  // Wall-clock (epoch ms) anchor for the session, read synchronously when a set
  // is logged so set timestamps reflect real elapsed time regardless of whether
  // the stopwatch is paused. Mirrored into sessionState for persistence.
  const sessionStartedAtRef = useRef<number | null>(null);
  const queryClient = useQueryClient();

  // Session state stored in localStorage
  const [sessionState, setSessionState] = useState<SessionState>({
    setResults: {},
    weights: {},
    notes: {},
    setTimes: {},
    timerSeconds: 0,
    timerRunning: false,
    sessionStartedAt: null,
  });
  const { loadState, saveState, clearState } = useSessionPersist(selectedType);
  const initializedRef = useRef(false);

  useEffect(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    if (!timerRunning) return;
    intervalRef.current = setInterval(() => {
      setTimerSeconds((s) => s + 1);
    }, 1000);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [timerRunning]);

  // The screen is kept awake app-wide (lib/wakeLock, started in App.tsx), not just mid-workout.

  const initAudioCtx = useCallback(() => {
    try {
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioContext();
      }
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
    } catch {}
  }, []);

  const playAlertBeeps = useCallback((count: number, freqHz: number, durationMs: number, gapMs: number) => {
    try {
      const ctx = audioCtxRef.current;
      if (!ctx || ctx.state === 'closed') return;
      const play = () => {
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        gain.gain.value = 0.4;
        for (let i = 0; i < count; i++) {
          const osc = ctx.createOscillator();
          osc.connect(gain);
          osc.frequency.value = freqHz;
          const startTime = ctx.currentTime + i * (durationMs + gapMs) / 1000;
          osc.start(startTime);
          osc.stop(startTime + durationMs / 1000);
        }
      };
      if (ctx.state === 'suspended') {
        ctx.resume().then(play).catch(() => {});
      } else {
        play();
      }
    } catch {}
  }, []);

  // Rest timer countdown
  useEffect(() => {
    if (!restTimerEnd) {
      setRestCountdown(null);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((restTimerEnd - Date.now()) / 1000));
      setRestCountdown(remaining);
      if (remaining <= 0 && !restTimerDone) {
        setRestTimerDone(true);
        // Only sound/vibrate while this tab is active — a rest that completes
        // off-tab would otherwise beep unreachably (GO overlay still shows on return).
        if (active) {
          try { navigator.vibrate?.([200, 100, 200, 100, 200]); } catch {}
          // Initial 3 rapid beeps
          playAlertBeeps(3, 880, 150, 100);
          // Repeat 2 beeps + vibrate every 3s until dismissed
          if (soundIntervalRef.current) clearInterval(soundIntervalRef.current);
          soundIntervalRef.current = setInterval(() => {
            playAlertBeeps(2, 880, 150, 100);
            try { navigator.vibrate?.([200, 100, 200]); } catch {}
          }, 3000);
        }
      }
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [restTimerEnd, restTimerDone, playAlertBeeps, active]);

  // Silence the repeating rest-complete alert when this tab isn't active
  // (prevents unreachable off-tab beeping; the GO overlay still shows on return).
  useEffect(() => {
    if (!active && soundIntervalRef.current) {
      clearInterval(soundIntervalRef.current);
      soundIntervalRef.current = undefined;
    }
  }, [active]);

  // Clean up rest done timer on unmount
  useEffect(() => {
    return () => {
      if (restDoneTimerRef.current) clearTimeout(restDoneTimerRef.current);
      if (soundIntervalRef.current) clearInterval(soundIntervalRef.current);
    };
  }, []);

  const { data: session, isLoading, error } = useQuery({
    queryKey: ["workout-structure", selectedType],
    queryFn: () => api.getStructure(selectedType),
  });

  // Load persisted session state when type changes
  useEffect(() => {
    const saved = loadState();
    setSessionState(saved);
    setTimerSeconds(saved.timerSeconds);
    setTimerRunning(saved.timerRunning);
    sessionStartedAtRef.current = saved.sessionStartedAt ?? null;
    if (saved.restTimerEnd && saved.restTimerEnd > Date.now()) {
      setRestTimerEnd(saved.restTimerEnd);
      setRestTimerDone(false);
    } else {
      setRestTimerEnd(null);
    }
    initializedRef.current = true;
    setLoadedType(selectedType);
  }, [selectedType, loadState]);

  // Persist session state on changes (debounced via hook). Not once it's saved: the summary still
  // shows it, but a copy written back would bring a saved workout back as unfinished.
  const savedRef = useRef(false);
  useEffect(() => {
    if (!initializedRef.current || savedRef.current) return;
    saveState({ ...sessionState, timerSeconds, timerRunning, restTimerEnd });
  }, [sessionState, timerSeconds, timerRunning, restTimerEnd, saveState]);

  // Reset progress map when session changes
  useEffect(() => {
    setProgressMap(new Map());
  }, [selectedType]);

  // A failed save stays on screen until the next try or a save (not a 3 s toast).
  const [saveFailed, setSaveFailed] = useState(false);
  const completeMutation = useMutation({
    mutationFn: ({ type: _type, ...data }: { type: string; day: string; exercises: CompletedExercise[]; is_deload: boolean; date: string }) => saveWorkout(data),
    onMutate: () => setSaveFailed(false),
    onSuccess: (r, vars) => {
      if (vars.type !== selectedTypeRef.current) {
        // He switched workout while this one was saving: clear the saved workout's own copy and
        // leave the screen he's on alone.
        try { clearSession(localStorage, vars.type); } catch { /* storage blocked */ }
        completeMutation.reset();
        queryClient.invalidateQueries({ queryKey: ["workout-structure", vars.type] });
        queryClient.invalidateQueries({ queryKey: ["history-sessions"] });
        setToast({ message: "Workout saved!", type: "success" });
        return;
      }
      savedRef.current = true;
      setTimerRunning(false);
      clearState();
      if (r.kind === "saved") setSummaryData(r.summary);
      else finishSaved(); // the reply was lost but the workout is on the sheet: no summary to show
    },
    onError: () => setSaveFailed(true),
  });

  /** After a save: refresh what it changed, and start the screen fresh (the button back to "Complete Workout"). */
  const finishSaved = () => {
    completeMutation.reset();
    queryClient.invalidateQueries({ queryKey: ["workout-structure", selectedType] });
    queryClient.invalidateQueries({ queryKey: ["streaks"] });
    queryClient.invalidateQueries({ queryKey: ["prs"] });
    queryClient.invalidateQueries({ queryKey: ["history-sessions"] });
    setToast({ message: "Workout saved!", type: "success" });
    setTimerSeconds(0);
    setTimerRunning(false);
    setGroupLastSetTime(new Map());
    setSkippedExercises(new Set());
    setIsDeload(false);
    setRestTimerEnd(null);
    setRestCountdown(null);
    setRestTimerDone(false);
    sessionStartedAtRef.current = null;
    setSessionState({ setResults: {}, weights: {}, notes: {}, setTimes: {}, timerSeconds: 0, timerRunning: false, sessionStartedAt: null });
    if (soundIntervalRef.current) clearInterval(soundIntervalRef.current);
    // Rebuild the cards: they'd keep the saved workout's ticks and weights, and with them doneSets > 0.
    setResetKey((k) => k + 1);
    setProgressMap(new Map());
    savedRef.current = false; // the screen is fresh: a new workout persists again
  };

  const updateSessionState = useCallback((updater: (prev: SessionState) => SessionState) => {
    setSessionState((prev) => {
      const next = updater(prev);
      return next;
    });
  }, []);

  const switchToType = useCallback((t: string) => {
    setSaveFailed(false);
    sessionStartedAtRef.current = null;
    setTimerSeconds(0); setTimerRunning(false); setGroupLastSetTime(new Map()); setSkippedExercises(new Set()); setIsDeload(false); setRestTimerEnd(null); setRestCountdown(null); setRestTimerDone(false); setHeaderExpanded(false); setPendingTypeSwitch(null); setSelectedType(t);
    if (soundIntervalRef.current) clearInterval(soundIntervalRef.current);
  }, []);

  const handleWorkoutReset = useCallback(() => {
    setSaveFailed(false);
    clearState();
    sessionStartedAtRef.current = null;
    setSessionState({ setResults: {}, weights: {}, notes: {}, setTimes: {}, timerSeconds: 0, timerRunning: false, sessionStartedAt: null });
    setTimerSeconds(0);
    setTimerRunning(false);
    setGroupLastSetTime(new Map());
    setSkippedExercises(new Set());
    setRestTimerEnd(null);
    setRestCountdown(null);
    setRestTimerDone(false);
    setProgressMap(new Map());
    setExpandedGroups(new Set());
    setIsDeload(false);
    setHeaderExpanded(false);
    setResetConfirmVisible(false);
    setResetKey((k) => k + 1);
    if (restDoneTimerRef.current) clearTimeout(restDoneTimerRef.current);
    if (soundIntervalRef.current) clearInterval(soundIntervalRef.current);
  }, [clearState]);

  const dismissRestTimer = useCallback(() => {
    setRestTimerEnd(null);
    setRestCountdown(null);
    setRestTimerDone(false);
    if (restDoneTimerRef.current) clearTimeout(restDoneTimerRef.current);
    if (soundIntervalRef.current) clearInterval(soundIntervalRef.current);
  }, []);

  const handleTimerLongPressStart = useCallback(() => {
    longPressFiredRef.current = false;
    longPressRef.current = setTimeout(() => {
      longPressFiredRef.current = true;
      dismissRestTimer();
      try { navigator.vibrate?.(50); } catch {}
    }, 500);
  }, [dismissRestTimer]);

  const handleTimerLongPressEnd = useCallback(() => {
    if (longPressRef.current) clearTimeout(longPressRef.current);
  }, []);

  const handleSetComplete = useCallback(
    (exercise: WorkoutSession["exercises"][0], setIndex: number, reps: number) => {
      initAudioCtx();
      // Anchor the session start (wall-clock) on the first logged set so set
      // timestamps are pause-proof, and auto-resume the stopwatch on every set
      // so it can never be left silently paused mid-workout (which previously
      // froze all subsequent set timestamps at one value).
      if (sessionStartedAtRef.current == null) {
        const anchor = Date.now();
        sessionStartedAtRef.current = anchor;
        updateSessionState((prev) => ({ ...prev, sessionStartedAt: anchor }));
      }
      if (!timerRunning) setTimerRunning(true);
      updateSessionState((prev) => {
        const results = { ...prev.setResults };
        const exSets = [...(results[exercise.name] || Array.from({ length: MAX_SETS }, () => null))];
        exSets[setIndex] = reps;
        results[exercise.name] = exSets;
        return { ...prev, setResults: results };
      });

      setGroupLastSetTime((prev) => {
        const next = new Map(prev);
        next.set(exercise.superset_group, timerSeconds);
        return next;
      });
      // Start rest timer (superset-aware)
      const groupExs = session?.exercises.filter(
        (ex) => ex.superset_group === exercise.superset_group
      ) ?? [];
      let shouldStartRest = true;
      if (groupExs.length > 1) {
        // Superset: only start rest when all exercises in group have this set done
        shouldStartRest = groupExs.every((ex) => {
          if (ex.name === exercise.name) return true; // just completed now
          const sets = sessionState.setResults[ex.name];
          return sets != null && sets[setIndex] != null;
        });
      }
      if (shouldStartRest) {
        if (soundIntervalRef.current) clearInterval(soundIntervalRef.current);
        // Mode-aware rest: longest rest across the (super)set group, falling
        // back to the fixed default when the backend hasn't supplied one.
        const restPool = (groupExs.length > 0 ? groupExs : [exercise])
          .map((ex) => ex.rest_seconds || 0)
          .filter((s) => s > 0);
        const restSecs = restPool.length > 0 ? Math.max(...restPool) : REST_DURATION_S;
        setRestTimerEnd(Date.now() + restSecs * 1000);
        setRestTimerDone(false);
        if (restDoneTimerRef.current) clearTimeout(restDoneTimerRef.current);
      }
    },
    [timerSeconds, updateSessionState, session?.exercises, sessionState.setResults, initAudioCtx]
  );

  const handleRirChange = useCallback(
    (exercise: WorkoutSession["exercises"][0], rir: string) => {
      updateSessionState((prev) => ({ ...prev, rir: { ...(prev.rir ?? {}), [exercise.name]: rir } }));
    },
    [updateSessionState]
  );

  /** Reps fixed on a set already logged: update it only (no rest timer, no new set time). */
  const handleSetRepsChange = useCallback(
    (exercise: WorkoutSession["exercises"][0], setIndex: number, reps: number) => {
      updateSessionState((prev) => {
        const results = { ...prev.setResults };
        const exSets = [...(results[exercise.name] || Array.from({ length: MAX_SETS }, () => null))];
        exSets[setIndex] = reps;
        results[exercise.name] = exSets;
        return { ...prev, setResults: results };
      });
    },
    [updateSessionState]
  );

  const handleSetUndo = useCallback(
    (exercise: WorkoutSession["exercises"][0], setIndex: number) => {
      updateSessionState((prev) => {
        const results = { ...prev.setResults };
        const exSets = [...(results[exercise.name] || Array.from({ length: MAX_SETS }, () => null))];
        exSets[setIndex] = null;
        results[exercise.name] = exSets;
        // Its "reps left" answer belonged to the finished exercise: an undo takes it back too.
        const rir = { ...(prev.rir ?? {}) };
        delete rir[exercise.name];
        return { ...prev, setResults: results, rir };
      });
    },
    [updateSessionState]
  );

  const handleWeightChange = useCallback(
    (exercise: WorkoutSession["exercises"][0], weight: string) => {
      updateSessionState((prev) => ({
        ...prev,
        weights: { ...prev.weights, [exercise.name]: weight },
      }));
    },
    [updateSessionState]
  );

  const handleNotesChange = useCallback(
    (exercise: WorkoutSession["exercises"][0], notes: string) => {
      updateSessionState((prev) => ({
        ...prev,
        notes: { ...prev.notes, [exercise.name]: notes },
      }));
    },
    [updateSessionState]
  );

  const handleSetTimeCapture = useCallback(
    (exercise: WorkoutSession["exercises"][0], setIndex: number, time: number | null) => {
      // Ignore the pausable stopwatch value the card passes; derive the timestamp
      // from the wall-clock session anchor so a paused timer can never freeze it.
      // `null` is an undo and is preserved as-is.
      const stamp =
        time === null
          ? null
          : sessionStartedAtRef.current != null
            ? Math.round((Date.now() - sessionStartedAtRef.current) / 1000)
            : 0;
      updateSessionState((prev) => {
        const times = { ...prev.setTimes };
        const exTimes = [...(times[exercise.name] || Array.from({ length: MAX_SETS }, () => null))];
        exTimes[setIndex] = stamp;
        times[exercise.name] = exTimes;
        return { ...prev, setTimes: times };
      });
    },
    [updateSessionState]
  );

  const handleSkipToggle = useCallback(
    (exercise: WorkoutSession["exercises"][0]) => {
      setSkippedExercises((prev) => {
        const next = new Set(prev);
        if (next.has(exercise.sheet_row)) {
          next.delete(exercise.sheet_row);
        } else {
          next.add(exercise.sheet_row);
          // Clear set results and times for this exercise
          updateSessionState((prev) => {
            const results = { ...prev.setResults };
            const times = { ...prev.setTimes };
            delete results[exercise.name];
            delete times[exercise.name];
            return { ...prev, setResults: results, setTimes: times };
          });
        }
        return next;
      });
    },
    [updateSessionState]
  );

  const handleSupersetSkipToggle = useCallback(
    (exercises: WorkoutSession["exercises"]) => {
      const allSkipped = exercises.every((ex) => skippedExercises.has(ex.sheet_row));
      setSkippedExercises((prev) => {
        const next = new Set(prev);
        for (const ex of exercises) {
          if (allSkipped) {
            next.delete(ex.sheet_row);
          } else {
            next.add(ex.sheet_row);
          }
        }
        return next;
      });
      if (!allSkipped) {
        updateSessionState((prev) => {
          const results = { ...prev.setResults };
          const times = { ...prev.setTimes };
          for (const ex of exercises) {
            delete results[ex.name];
            delete times[ex.name];
          }
          return { ...prev, setResults: results, setTimes: times };
        });
      }
    },
    [skippedExercises, updateSessionState]
  );

  const toggleGroup = useCallback((groupId: number) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId); else next.add(groupId);
      return next;
    });
  }, []);

  const handleProgressChange = useCallback(
    (key: string, done: number, total: number) => {
      setProgressMap((prev) => {
        const next = new Map(prev);
        next.set(key, { done, total });
        return next;
      });
    },
    []
  );

  // Build exercises with merged local state for rendering
  const mergedExercises = (loadedType === selectedType ? session?.exercises : undefined)?.map((ex) => {
    const savedSets = sessionState.setResults[ex.name];
    const savedWeight = sessionState.weights[ex.name];
    const savedNotes = sessionState.notes[ex.name];
    return {
      ...ex,
      set_results: savedSets
        ? savedSets.map((s) => (s !== null ? String(s) : ""))
        : ex.set_results.length > 0 ? ex.set_results : Array.from({ length: MAX_SETS }, () => ""),
      weight: savedWeight ?? startingWeight(ex),
      notes: savedNotes ?? ex.notes,
    };
  }) ?? [];

  // Aggregate progress
  let totalSets = 0;
  let doneSets = 0;
  for (const { done, total } of progressMap.values()) {
    totalSets += total;
    doneSets += done;
  }
  const progressPct = totalSets > 0 ? Math.min(100, (doneSets / totalSets) * 100) : 0;

  let barColorClass: string;
  if (progressPct >= 90) {
    barColorClass = "bg-gradient-to-r from-green-500 to-emerald-400";
  } else if (progressPct >= 50) {
    barColorClass = "bg-gradient-to-r from-green-600 to-green-500";
  } else {
    barColorClass = "bg-green-600";
  }

  const exerciseCount = session?.exercises.length ?? 0;
  const skippedCount = skippedExercises.size;

  // Report active workout state to parent (for tab indicator)
  const workoutActive = timerRunning || timerSeconds > 0 || doneSets > 0;
  useEffect(() => {
    onActiveChange?.(workoutActive);
  }, [workoutActive, onActiveChange]);

  // Home's "Next up": open the workout it names (it always opened U1). Mid-workout, ask first.
  useEffect(() => {
    if (!startRequest || startRequest.type === selectedType) return;
    if (workoutActive) setPendingTypeSwitch(startRequest.type);
    else switchToType(startRequest.type);
    // Only a new tap (a new `at`) acts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startRequest?.at]);

  // The open card: the first unfinished exercise (or superset) opens; finishing its required sets
  // opens the next, and the finished one folds once a set is logged there (lib/cardFlow.flowStep).
  // Manual opening and folding still work in between.
  const groupsForFlow = groupExercises(mergedExercises).map((g) => ({ groupId: g.groupId, size: g.exercises.length }));
  const flow = groupProgress(groupsForFlow, progressMap);
  const flowSig = JSON.stringify(flow);
  const flowKey = `${selectedType}-${resetKey}`;
  const flowState = useRef<FlowState | null>(null);
  useEffect(() => {
    const r = flowStep(flowState.current, flowKey, JSON.parse(flowSig) as typeof flow);
    flowState.current = r.state;
    if (r.reset) setExpandedGroups(new Set(r.open));
    else if (r.open.length || r.close.length) {
      setExpandedGroups((prev) => {
        const next = new Set(prev);
        r.close.forEach((id) => next.delete(id));
        r.open.forEach((id) => next.add(id));
        return next;
      });
    }
  }, [flowSig, flowKey]);

  if (isLoading) return (
    <div className="space-y-4 py-4" role="status">
      <div className="flex gap-2 pb-3">
        {[1,2,3,4,5].map(i => <div key={i} className="h-10 w-20 bg-gray-800 rounded-full animate-pulse" />)}
      </div>
      {[1,2,3].map(i => <div key={i} className="bg-gray-900 rounded-2xl p-4 ring-1 ring-gray-800/60 space-y-3 animate-pulse">
        <div className="h-4 w-2/3 bg-gray-800 rounded" />
        <div className="h-3 w-1/3 bg-gray-800 rounded" />
        <div className="grid grid-cols-5 gap-2">
          {[1,2,3,4,5].map(j => <div key={j} className="h-12 bg-gray-800 rounded-lg" />)}
        </div>
      </div>)}
    </div>
  );
  if (error) return (
    <div className="text-center py-12" role="alert">
      <div className="text-red-400 font-medium mb-2">Could not load workout</div>
      <p className="text-sm text-gray-500 mb-4">Check your connection and try again.</p>
      <button
        onClick={() => queryClient.invalidateQueries({ queryKey: ["workout-structure", selectedType] })}
        className="px-4 py-2 bg-gray-800 text-gray-300 rounded-xl text-sm touch-target hover:bg-gray-700 active:scale-95 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        Retry
      </button>
    </div>
  );
  if (!session) return null;

  return (
    <div>
      {/* Header: type selector + workout info + deload — collapses once workout starts */}
      {(() => {
        const workoutStarted = timerRunning || timerSeconds > 0 || doneSets > 0;
        if (!workoutStarted || headerExpanded) {
          return (
            <>
              <div className="flex gap-2 overflow-x-auto pb-3 mb-3" role="group" aria-label="Workout type">
                {TYPES.map((t) => (
                  <button
                    key={t}
                    onClick={() => { if (t === selectedType) return; if (workoutStarted) { setPendingTypeSwitch(t); } else { switchToType(t); } }}
                    aria-pressed={selectedType === t}
                    className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap touch-target transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950 ${
                      selectedType === t
                        ? "bg-blue-600 text-white shadow-lg shadow-blue-600/20"
                        : "bg-gray-800 text-gray-400 ring-1 ring-gray-700/50 hover:bg-gray-700 hover:text-gray-300"
                    }`}
                  >
                    {t === "Arm" ? "Arms" : t}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between mb-2">
                <div className="text-sm text-gray-300">
                  {session.day} {session.date && `\u2014 ${fmtDate(session.date)}`}
                </div>
                <div className="flex items-center gap-2">
                    <button
                      onClick={() => setIsDeload((d) => !d)}
                      className={`text-xs px-2 py-1 rounded-full transition-all duration-200 ${
                        isDeload
                          ? "text-amber-300 bg-amber-900/40"
                          : "text-gray-500 hover:text-gray-400"
                      }`}
                      aria-pressed={isDeload}
                    >
                      {isDeload ? "Deload On" : "Deload"}
                    </button>
                    {workoutStarted && (
                      <>
                        <button
                          onClick={() => setResetConfirmVisible(true)}
                          className="text-xs text-red-400 hover:text-red-300 px-2 py-1"
                        >
                          Reset
                        </button>
                        <button
                          onClick={() => setHeaderExpanded(false)}
                          className="text-xs text-gray-500 hover:text-gray-400 px-2 py-1"
                        >
                          Collapse
                        </button>
                      </>
                    )}
                  </div>
              </div>
            </>
          );
        }
        return (
          <button
            onClick={() => setHeaderExpanded(true)}
            className="w-full flex items-center justify-center gap-2 mb-3 py-1.5 rounded-full bg-gray-800/50 ring-1 ring-gray-700/40 active:scale-[0.98] transition-all duration-150"
            aria-label="Expand workout type selector"
          >
            <span className="text-sm font-medium text-blue-400">{selectedType === "Arm" ? "Arms" : selectedType}</span>
            {isDeload && <span className="text-xs text-amber-400">Deload</span>}
          </button>
        );
      })()}

      {/* Floating clock — shared shell with the Prehab tab (fixed position + GO overlay) */}
      <FloatingTimerDock showGo={restTimerDone} onDismissGo={dismissRestTimer}>
        <button
          onClick={() => { initAudioCtx(); if (!longPressFiredRef.current) setTimerRunning((r) => !r); }}
          onTouchStart={handleTimerLongPressStart}
          onTouchEnd={handleTimerLongPressEnd}
          onMouseDown={handleTimerLongPressStart}
          onMouseUp={handleTimerLongPressEnd}
          onMouseLeave={handleTimerLongPressEnd}
          aria-label={restTimerEnd
            ? (restTimerDone ? "Rest complete. Long-press to dismiss." : `Rest: ${restCountdown} seconds. Tap to ${timerRunning ? "pause" : "resume"} stopwatch. Long-press to reset rest timer.`)
            : (timerRunning ? "Pause stopwatch" : "Start stopwatch")}
          className={`pointer-events-auto rounded-2xl px-5 py-2 shadow-lg ring-1 ring-gray-800/60 touch-target active:scale-95 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            restTimerDone ? "bg-green-600/20 rest-done-flash" : "bg-gray-900/90 backdrop-blur-sm hover:bg-gray-800/90"
          }`}
          role="timer"
        >
          {restTimerEnd ? (
            <div className="text-center">
              {restTimerDone ? (
                <div className="text-2xl font-bold text-green-400" aria-live="assertive">GO</div>
              ) : (
                <div className="text-2xl font-mono font-bold text-white tabular-nums" aria-live="assertive">
                  {Math.floor((restCountdown ?? 0) / 60)}:{((restCountdown ?? 0) % 60).toString().padStart(2, "0")}
                </div>
              )}
              <div className={`text-xs font-mono mt-1 transition-colors duration-150 ${timerRunning ? "text-gray-300" : "text-gray-500"}`} aria-live="off">
                {!timerRunning && timerSeconds > 0 && <span className="mr-1">❚❚</span>}
                {Math.floor(timerSeconds / 60)}:{(timerSeconds % 60).toString().padStart(2, "0")}
              </div>
            </div>
          ) : (
            <span className={`text-xl font-mono tabular-nums transition-colors duration-150 ${timerRunning ? "text-white" : "text-gray-400"}`} aria-live="off">
              {!timerRunning && timerSeconds > 0 && <span className="text-gray-500 mr-1 text-base">❚❚</span>}
              {Math.floor(timerSeconds / 60)}:{(timerSeconds % 60).toString().padStart(2, "0")}
            </span>
          )}
        </button>
      </FloatingTimerDock>

      {/* Progress bar */}
      {totalSets > 0 && (
        <div className="flex items-center gap-2 mb-3">
          <div
            className="flex-1 h-2.5 bg-gray-800 rounded-full overflow-hidden"
            role="progressbar"
            aria-valuenow={doneSets}
            aria-valuemin={0}
            aria-valuemax={totalSets}
            aria-label={`Workout progress: ${doneSets} of ${totalSets} sets completed`}
          >
            <div
              className={`h-full rounded-full transition-all duration-500 ease-out ${barColorClass} ${
                progressPct >= 90 ? "progress-glow" : ""
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span className={`text-xs tabular-nums ${progressPct >= 100 ? "text-green-400" : "text-gray-300"}`} aria-hidden="true">
            {doneSets}/{totalSets}{progressPct > 0 && progressPct < 100 ? ` (${Math.round(progressPct)}%)` : ""}
          </span>
        </div>
      )}

      {/* Exercise cards */}
      <section aria-label="Exercises">
        {groupExercises(mergedExercises).map((group) => (
          <div key={group.groupId} className={group.isSuperset ? "border-l-2 border-blue-500/70 pl-3 mb-3" : ""}>
            {group.isSuperset && (
              <div className="flex items-center gap-2 mb-1 sticky top-0 z-10 -ml-3 pl-3 py-1 bg-gray-950/80 backdrop-blur-sm rounded-r-lg">
                <span className="text-xs font-semibold text-blue-400">Superset</span>
                <span className="text-xs bg-gray-800/70 text-gray-300 px-1.5 py-0.5 rounded">
                  {group.exercises[0].sets} sets
                </span>
                <button
                  type="button"
                  onClick={() => handleSupersetSkipToggle(group.exercises)}
                  aria-label={group.exercises.every((ex) => skippedExercises.has(ex.sheet_row))
                    ? "Unskip all exercises in this superset"
                    : "Skip all exercises in this superset"}
                  className={`ml-auto text-xs font-medium px-2 py-2.5 rounded-lg transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    group.exercises.every((ex) => skippedExercises.has(ex.sheet_row))
                      ? "bg-amber-900/50 text-amber-400 ring-1 ring-amber-700/50"
                      : "bg-gray-800/50 text-gray-500 hover:text-gray-400 hover:bg-gray-800"
                  }`}
                >
                  {group.exercises.every((ex) => skippedExercises.has(ex.sheet_row))
                    ? "Unskip All"
                    : "Skip All"}
                </button>
              </div>
            )}
            {group.exercises.map((ex, i) => (
              <ExerciseCard
                key={`${selectedType}-${resetKey}-${group.groupId}-${i}`}
                exercise={ex}
                timerSeconds={timerSeconds}
                lastGroupSetTime={groupLastSetTime.get(ex.superset_group) ?? null}
                onSetComplete={(setIdx, reps) => handleSetComplete(ex, setIdx, reps)}
                onSetUndo={(setIdx) => handleSetUndo(ex, setIdx)}
                onSetRepsChange={(setIdx, reps) => handleSetRepsChange(ex, setIdx, reps)}
                rir={sessionState.rir?.[ex.name] ?? ""}
                onRirChange={(v) => handleRirChange(ex, v)}
                onSetTimeCapture={(setIdx, time) => handleSetTimeCapture(ex, setIdx, time)}
                initialSetTimes={sessionState.setTimes[ex.name]}
                onWeightChange={(w) => handleWeightChange(ex, w)}
                onNotesChange={(notes) => handleNotesChange(ex, notes)}
                onProgressChange={(done, total) =>
                  handleProgressChange(`${group.groupId}-${i}`, done, total)
                }
                isDeload={isDeload}
                isSkipped={skippedExercises.has(ex.sheet_row)}
                onSkipToggle={() => handleSkipToggle(ex)}
                hideSetInfo={group.isSuperset}
                className={group.isSuperset ? "mb-1" : "mb-3"}
                expanded={expandedGroups.has(group.groupId)}
                onToggleExpand={() => toggleGroup(group.groupId)}
              />
            ))}
          </div>
        ))}
      </section>

      {/* Complete workout button */}
      <button
        onClick={() => setConfirmVisible(true)}
        disabled={completeMutation.isPending}
        className="w-full mt-6 py-4 bg-gradient-to-r from-green-600 to-emerald-600 text-white rounded-2xl font-bold text-lg touch-target disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 shadow-lg shadow-green-700/25 hover:brightness-110 active:scale-[0.98] transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950"
      >
        {completeMutation.isPending
          ? "Saving..."
          : completeMutation.isSuccess
            ? "Saved!"
            : "Complete Workout"}
      </button>
      {saveFailed && !completeMutation.isPending && (
        <div role="alert" className="mt-3 rounded-2xl bg-amber-900/40 ring-1 ring-amber-700/60 px-4 py-3">
          <p className="text-base font-bold text-amber-200">! Workout not saved yet</p>
          <p className="mt-1 text-sm text-gray-200">Your sets are still on this phone. Tap Complete Workout to try again.</p>
        </div>
      )}

      {/* Reset workout confirmation */}
      {resetConfirmVisible && (
        <ConfirmModal
          title="Reset workout?"
          summary="This will clear all logged sets, weights, notes, and the timer for this session. This cannot be undone."
          onCancel={() => setResetConfirmVisible(false)}
          onConfirm={handleWorkoutReset}
        />
      )}

      {/* Type switch confirmation */}
      {pendingTypeSwitch && (
        <ConfirmModal
          title={`Switch to ${TYPE_LABELS[pendingTypeSwitch]}?`}
          summary="Your current workout timer will reset. Logged sets are saved and will restore if you switch back."
          onCancel={() => setPendingTypeSwitch(null)}
          onConfirm={() => switchToType(pendingTypeSwitch)}
        />
      )}

      {/* Confirm modal */}
      {confirmVisible && (
        <ConfirmModal
          title="Complete workout?"
          summary={`${isDeload ? "Deload workout: " : ""}${exerciseCount} exercises${skippedCount > 0 ? ` (${skippedCount} skipped)` : ""}, ${doneSets}/${totalSets} sets completed`}
          onCancel={() => setConfirmVisible(false)}
          onConfirm={() => {
            setConfirmVisible(false);
            // Build CompletedExercise[] from current state
            const completed: CompletedExercise[] = mergedExercises
              .filter((ex) => !skippedExercises.has(ex.sheet_row))
              .map((ex) => ({
                name: ex.name,
                weight: ex.weight,
                sets: ex.sets,
                reps: ex.reps,
                target: ex.target,
                set_results: ex.set_results,
                rest_times: (sessionState.setTimes[ex.name] || [])
                  .slice(0, 4)
                  .map((t) => (t !== null ? String(t) : "")),
                notes: ex.notes,
                rir: sessionState.rir?.[ex.name] ?? "",
              }));
            completeMutation.mutate({
              type: selectedType,
              day: session.day,
              exercises: completed,
              is_deload: isDeload,
              date: workoutDate(sessionStartedAtRef.current, Date.now()),
            });
          }}
        />
      )}

      {/* Toast */}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onDismiss={() => setToast(null)}
        />
      )}

      {/* Post-workout summary */}
      {summaryData && (
        <WorkoutSummary
          data={summaryData}
          totalSets={doneSets}
          duration={timerSeconds}
          setTimesMap={sessionState.setTimes}
          onDismiss={() => {
            setSummaryData(null);
            finishSaved();
          }}
        />
      )}

      {/* Spacer so the floating clock doesn't cover the last content */}
      <div aria-hidden="true" className="h-20" />
    </div>
  );
}
