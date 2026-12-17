import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, PrehabSetRow } from "../api/gym";
import { PREHAB_SECTIONS, PrehabExercise } from "../data/prehabData";
import {
  Effort, ExerciseDay, LogDay, RowView, SetEntry,
  dayRowPayload, ensureDay, exercisePayload, lastSets, localDateStr, logId, rowsFor, tickSet,
} from "../lib/prehabLog";
import { LogEntry, activeExercise, clampLevel, lastLoads } from "../lib/prehabSession";
import {
  Queue, deserialize, enqueue, markFailed, markSent, retryNow, serialize, status as queueStatus, takeNext,
} from "../lib/syncQueue";

// The Prehab tab's day: kept on the phone, saved as you go through a one-at-a-time queue.

const DAY_KEY = "gym-prehab-v3-day";
const QUEUE_KEY = "gym-prehab-v3-queue";
/** { date, sig } of the last daily-row job queued, so an unchanged row isn't re-sent. */
const DAY_SENT_KEY = "gym-prehab-v3-day-sent";
const DAY_DEBOUNCE_MS = 2000;
const HISTORY_DAYS = 120;
const EMPTY_ROWS: PrehabSetRow[] = [];
const EMPTY_LOG: LogEntry[] = [];

/**
 * The request on the wire, shared by every mount. The tab unmounts when you switch tabs; a
 * remount waits for an earlier mount's send to settle, so two sends never overlap and an
 * older snapshot can't land after a newer one.
 */
let onTheWire: Promise<void> | null = null;

/** The active exercise and its log id, resolved the same way sectionDone does. */
export function resolveExercise(def: PrehabExercise, levels: Record<string, number>): { ex: PrehabExercise; id: string; level: number | null } {
  const level = def.levels ? clampLevel(levels[def.id] ?? 1, def.levels.length) : null;
  return { ex: activeExercise(def, level ?? 1), id: logId(def.id, level), level };
}

export const hasTickedSet = (d: LogDay): boolean =>
  Object.values(d.exercises).some((e) => Object.values(e.sets).some((s) => s.done));

// Every log id (each ladder level is its own) to its active exercise and the name saved with its sets.
const BY_LOG_ID = new Map<string, { ex: PrehabExercise; name: string }>();
for (const def of PREHAB_SECTIONS.flatMap((s) => s.exercises)) {
  if (!def.levels) {
    BY_LOG_ID.set(def.id, { ex: def, name: def.name });
    continue;
  }
  for (let n = 1; n <= def.levels.length; n++) {
    const ex = activeExercise(def, n);
    BY_LOG_ID.set(logId(def.id, n), { ex, name: `${def.name} · ${ex.name}` });
  }
}

// ── Storage ────────────────────────────────────────────────────────────────

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage blocked or full: state still lives in memory */ }
}

function readDay(): LogDay | null {
  try {
    const p = JSON.parse(read(DAY_KEY) ?? "null");
    if (p && typeof p.date === "string" && p.exercises && typeof p.exercises === "object" && typeof p.notes === "string") return p as LogDay;
  } catch { /* unreadable: start a fresh day */ }
  return null;
}

function readSent(): { date: string; sig: string } | null {
  try {
    const p = JSON.parse(read(DAY_SENT_KEY) ?? "null");
    return p && typeof p.date === "string" && typeof p.sig === "string" ? p : null;
  } catch { return null; }
}

// ── The daily row ──────────────────────────────────────────────────────────

/** Worth a daily row: a ticked set, notes, or a row already queued for this date (so unticking resets it). */
function wantsDayRow(d: LogDay): boolean {
  const sent = readSent();
  return hasTickedSet(d) || d.notes.trim() !== "" || (sent !== null && sent.date === d.date);
}

/** The daily row's counts depend only on ticks (it carries no weights), so no history is passed. */
const daySig = (d: LogDay, levels: Record<string, number>): string => JSON.stringify(dayRowPayload(d, levels, {}, {}));

/** Queue the daily row for `d` if it changed since the last one queued and is worth a row. */
function withDayJob(q: Queue, d: LogDay, levels: Record<string, number>): Queue {
  const body = dayRowPayload(d, levels, {}, {});
  const sig = JSON.stringify(body);
  const sent = readSent();
  if (sent !== null && sent.date === d.date && sent.sig === sig) return q;
  if (!wantsDayRow(d)) return q;
  write(DAY_SENT_KEY, JSON.stringify({ date: d.date, sig }));
  return enqueue(q, { key: `day|${d.date}`, kind: "day", body });
}

function loadInitial(levels: Record<string, number>): { day: LogDay; queue: Queue } {
  const today = localDateStr();
  let queue = deserialize(read(QUEUE_KEY));
  const stored = readDay();
  // A day left from before: its last daily-row change still goes to its own date.
  if (stored && stored.date !== today) queue = withDayJob(queue, stored, levels);
  const day = ensureDay(stored ?? { date: "", exercises: {}, notes: "" }, today);
  write(DAY_KEY, JSON.stringify(day));
  write(QUEUE_KEY, serialize(queue));
  return { day, queue };
}

const daysAgo = (n: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDateStr(d);
};

function entryWith(cur: ExerciseDay | undefined, key: string, patch: Partial<SetEntry>): ExerciseDay {
  const base = cur ?? { sets: {} };
  const prev: SetEntry = base.sets[key] ?? { done: false, amount: "", weight: "" };
  return { ...base, sets: { ...base.sets, [key]: { ...prev, ...patch } } };
}

// ── The hook ───────────────────────────────────────────────────────────────

/** `levels` = the current ladder levels (usePrehabLevels); the daily row's counts follow them. */
export function usePrehabLog(levels: Record<string, number>) {
  const [init] = useState(() => loadInitial(levels));
  const [day, setDay] = useState(init.day);
  const [queue, setQueue] = useState(init.queue);
  const [dayPending, setDayPending] = useState(false);

  // The refs are the source of truth for the runner and the mutators; state mirrors them for rendering.
  const dayRef = useRef(init.day);
  const queueRef = useRef(init.queue);
  const levelsRef = useRef(levels);
  const sendTimer = useRef<ReturnType<typeof setTimeout>>();
  const dayTimer = useRef<ReturnType<typeof setTimeout>>();
  const alive = useRef(false);
  const waiting = useRef(false);

  const setsQuery = useQuery({ queryKey: ["prehab-sets"], queryFn: () => api.getPrehabSets(daysAgo(HISTORY_DAYS)) });
  const historyQuery = useQuery({ queryKey: ["prehab-history"], queryFn: () => api.getPrehabHistory(200) });
  const setRows = setsQuery.data?.sets ?? EMPTY_ROWS;
  const legacy = (historyQuery.data?.sessions as LogEntry[] | undefined) ?? EMPTY_LOG;
  const setRowsRef = useRef(setRows);
  const legacyRef = useRef(legacy);
  useLayoutEffect(() => {
    levelsRef.current = levels;
    setRowsRef.current = setRows;
    legacyRef.current = legacy;
  });

  const last = useMemo(() => lastSets(setRows, day.date), [setRows, day.date]);
  const legacyLoads = useMemo(() => lastLoads(legacy, day.date), [legacy, day.date]);

  const saveQueue = useCallback((q: Queue) => {
    queueRef.current = q;
    write(QUEUE_KEY, serialize(q));
    setQueue(q);
  }, []);

  const saveDay = useCallback((d: LogDay) => {
    dayRef.current = d;
    write(DAY_KEY, JSON.stringify(d));
    setDay(d);
  }, []);

  /** Queue the pending daily row now instead of waiting out the debounce. */
  const flushDayRow = useCallback((d: LogDay) => {
    if (dayTimer.current) clearTimeout(dayTimer.current);
    dayTimer.current = undefined;
    setDayPending(false);
    saveQueue(withDayJob(queueRef.current, d, levelsRef.current));
  }, [saveQueue]);

  /** The day check: a new local date starts a fresh day; the old day's last daily row keeps its own date. */
  const rollDay = useCallback((): LogDay => {
    const cur = dayRef.current;
    const next = ensureDay(cur, localDateStr());
    if (next === cur) return cur;
    flushDayRow(cur);
    saveDay(next);
    return next;
  }, [flushDayRow, saveDay]);

  /** Send the next job, one at a time; after a failure, try again at nextAttemptAt. */
  const pump = useCallback(() => {
    if (!alive.current) return;
    if (sendTimer.current) clearTimeout(sendTimer.current);
    sendTimer.current = undefined;
    if (queueRef.current.inFlight) return; // ours: it pumps again when it settles
    if (onTheWire) {
      // An earlier mount's send: wait for it to settle first.
      if (!waiting.current) {
        waiting.current = true;
        onTheWire.finally(() => {
          waiting.current = false;
          pump();
        });
      }
      return;
    }
    rollDay();
    const now = Date.now();
    const { q, job } = takeNext(queueRef.current, now);
    if (!job) {
      const w = queueRef.current;
      if (w.jobs.length > 0) sendTimer.current = setTimeout(pump, Math.max(0, w.nextAttemptAt - now));
      return;
    }
    saveQueue(q);
    const send = job.kind === "sets" ? api.putPrehabSets(job.body) : api.completePrehab(job.body);
    // A result arriving after unmount is dropped: the job stays queued and the next mount re-sends it (harmless).
    const wire = send.then(
      () => { if (alive.current) saveQueue(markSent(queueRef.current, job)); },
      () => { if (alive.current) saveQueue(markFailed(queueRef.current, job, Date.now())); },
    );
    onTheWire = wire;
    wire.finally(() => {
      if (onTheWire === wire) onTheWire = null;
      pump();
    });
  }, [rollDay, saveQueue]);

  // Runner + listeners: back on screen re-checks the day and retries now; so does the network returning.
  useEffect(() => {
    alive.current = true;
    const back = () => {
      rollDay();
      saveQueue(retryNow(queueRef.current));
      pump();
    };
    const onVisibility = () => { if (document.visibilityState === "visible") back(); };
    const onOnline = () => {
      saveQueue(retryNow(queueRef.current));
      pump();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", back);
    window.addEventListener("online", onOnline);
    pump();
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", back);
      window.removeEventListener("online", onOnline);
      if (sendTimer.current) clearTimeout(sendTimer.current);
      sendTimer.current = undefined;
    };
  }, [pump, rollDay, saveQueue]);

  // The daily row: 2 s after the notes or the done counts last changed. Each change restarts the wait.
  useEffect(() => {
    const sent = readSent();
    const unchanged = sent !== null && sent.date === day.date && sent.sig === daySig(day, levels);
    if (unchanged || !wantsDayRow(day)) {
      setDayPending(false);
      return;
    }
    setDayPending(true);
    const t = setTimeout(() => {
      dayTimer.current = undefined;
      setDayPending(false);
      saveQueue(withDayJob(queueRef.current, dayRef.current, levelsRef.current));
      pump();
    }, DAY_DEBOUNCE_MS);
    dayTimer.current = t;
    return () => {
      clearTimeout(t);
      if (dayTimer.current === t) dayTimer.current = undefined;
    };
  }, [day, levels, pump, saveQueue]);

  /** Apply one exercise's change to today (after the day check); queue its sets when `send` says so. */
  const change = useCallback(
    (id: string, edit: (cur: ExerciseDay | undefined, rows: RowView[]) => ExerciseDay, send: (next: ExerciseDay) => boolean): ExerciseDay | null => {
      const info = BY_LOG_ID.get(id);
      if (!info) return null;
      const rowsOf = (d: LogDay): RowView[] =>
        rowsFor(info.ex, id, d.exercises[id], lastSets(setRowsRef.current, d.date), lastLoads(legacyRef.current, d.date));
      const d0 = rollDay();
      const next = edit(d0.exercises[id], rowsOf(d0));
      const d1: LogDay = { ...d0, exercises: { ...d0.exercises, [id]: next } };
      saveDay(d1);
      if (send(next)) {
        const body = exercisePayload(d1.date, info.ex, id, info.name, next, rowsOf(d1));
        saveQueue(enqueue(queueRef.current, { key: `${body.date}|${body.exercise_id}`, kind: "sets", body }));
        pump();
      }
      return next;
    },
    [pump, rollDay, saveDay, saveQueue],
  );

  /** Tick or untick a set (freezing the numbers it shows). Returns true if the set is now ticked. */
  const toggleSet = useCallback(
    (id: string, key: string): boolean => change(id, (cur, rows) => tickSet(cur, rows, key), () => true)?.sets[key]?.done ?? false,
    [change],
  );

  const setWeight = useCallback((id: string, key: string, v: string) => {
    change(id, (cur) => entryWith(cur, key, { weight: v }), (next) => next.sets[key]?.done === true);
  }, [change]);

  const setAmount = useCallback((id: string, key: string, v: string) => {
    change(id, (cur) => entryWith(cur, key, { amount: v }), (next) => next.sets[key]?.done === true);
  }, [change]);

  const setEffort = useCallback((id: string, e?: Effort) => {
    change(id, (cur) => ({ ...(cur ?? { sets: {} }), effort: e }), () => true);
  }, [change]);

  const setNotes = useCallback((text: string) => {
    const d0 = rollDay();
    saveDay({ ...d0, notes: text });
  }, [rollDay, saveDay]);

  /** Send everything now: the pending daily row too, and no waiting out a backoff. */
  const flush = useCallback(() => {
    rollDay();
    if (dayTimer.current) flushDayRow(dayRef.current);
    saveQueue(retryNow(queueRef.current));
    pump();
  }, [flushDayRow, pump, rollDay, saveQueue]);

  const saved = queueStatus(queue);
  const status: typeof saved = saved === "saved" && dayPending ? "saving" : saved;

  return {
    day,
    setRows,
    legacy,
    last,
    legacyLoads,
    status,
    loading: setsQuery.isPending || historyQuery.isPending,
    loadFailed: setsQuery.isError || historyQuery.isError,
    setAmount,
    setWeight,
    toggleSet,
    setEffort,
    setNotes,
    flush,
  };
}

export type PrehabLog = ReturnType<typeof usePrehabLog>;
