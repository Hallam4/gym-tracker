import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, PREHAB_HISTORY_LIMIT, PrehabSetRow } from "../api/gym";
import { PrehabExercise } from "../data/prehabData";
import {
  Effort, ExerciseDay, LogDay, RowView, SetEntry, carryLoad,
  ensureDay, exercisePayload, lastSets, localDateStr, logExercise, logId, rowsFor, tickSet,
} from "../lib/prehabLog";
import { SentMark, applyEdit, pendingDayRow, rollDay, seedFromSheet, withDayJob } from "../lib/prehabDay";
import { LogEntry, activeExercise, clampLevel, lastLoads } from "../lib/prehabSession";
import {
  Queue, deserialize, enqueue, markFailed, markSent, retryNow, serialize, status as queueStatus, takeNext,
} from "../lib/syncQueue";
import { oldestUnsentDate, savedAtFor, trackPending } from "../lib/saveFeedback";

// The Prehab tab's day: kept on the phone, saved as you go through a one-at-a-time queue.

const DAY_KEY = "gym-prehab-v3-day";
const QUEUE_KEY = "gym-prehab-v3-queue";
/** { date, sig } of the last daily-row job queued, so an unchanged row isn't re-sent. */
const DAY_SENT_KEY = "gym-prehab-v3-day-sent";
/** { date, at } of the last time everything reached the sheet (the receipt's "On your sheet at"). */
const SAVED_AT_KEY = "gym-prehab-v3-saved-at";
const DAY_DEBOUNCE_MS = 2000;
/** While the page is visible, how often the day is checked (an open screen may get no focus or visibility event at midnight). */
const DAY_CHECK_MS = 60_000;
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
    if (p && typeof p.date === "string" && p.exercises && typeof p.exercises === "object" && typeof p.notes === "string") {
      // A malformed copy of the sheet's row is dropped, so its weights can't leak into the daily row.
      const sr = p.sheetRow;
      if (sr !== undefined && !(sr && typeof sr.notes === "string" && sr.weights && typeof sr.weights === "object")) delete p.sheetRow;
      return p as LogDay;
    }
  } catch { /* unreadable: start a fresh day */ }
  return null;
}

function readSent(): SentMark | null {
  try {
    const p = JSON.parse(read(DAY_SENT_KEY) ?? "null");
    return p && typeof p.date === "string" && typeof p.sig === "string" ? p : null;
  } catch { return null; }
}

function readSavedAt(): { date: string; at: number } | null {
  try {
    const p = JSON.parse(read(SAVED_AT_KEY) ?? "null");
    return p && typeof p.date === "string" && typeof p.at === "number" ? p : null;
  } catch { return null; }
}

// ── The daily row ──────────────────────────────────────────────────────────

/** Queue the daily row for `d` if one is pending (lib/prehabDay decides), keeping the stored marker in step. */
function queueDayRow(q: Queue, d: LogDay, levels: Record<string, number>): Queue {
  const sent = readSent();
  const r = withDayJob(q, d, levels, sent);
  if (r.sent !== sent) write(DAY_SENT_KEY, JSON.stringify(r.sent));
  return r.q;
}

function loadInitial(levels: Record<string, number>): { day: LogDay; queue: Queue } {
  const today = localDateStr();
  let queue = deserialize(read(QUEUE_KEY));
  const stored = readDay();
  // A day left from before: its last daily-row change still goes to its own date.
  if (stored && stored.date !== today) queue = queueDayRow(queue, stored, levels);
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

/**
 * `levels` = the current ladder levels (usePrehabLevels); the daily row's counts follow them.
 * `onNewDay` runs when a new local date starts a fresh day while the tab is open (an edit made on
 * the old day's screen is then dropped, not applied to the new day).
 */
export function usePrehabLog(levels: Record<string, number>, onNewDay?: () => void) {
  const [init] = useState(() => loadInitial(levels));
  const [day, setDay] = useState(init.day);
  const [queue, setQueue] = useState(init.queue);
  const [dayPending, setDayPending] = useState(false);
  const [pendingSince, setPendingSince] = useState<number | null>(null);
  const [savedStored, setSavedStored] = useState(readSavedAt);
  const pendingRef = useRef<number | null>(null);

  // The refs are the source of truth for the runner and the mutators; state mirrors them for rendering.
  const dayRef = useRef(init.day);
  const queueRef = useRef(init.queue);
  const levelsRef = useRef(levels);
  const sendTimer = useRef<ReturnType<typeof setTimeout>>();
  const dayTimer = useRef<ReturnType<typeof setTimeout>>();
  const alive = useRef(false);
  const waiting = useRef(false);
  const onNewDayRef = useRef(onNewDay);

  const setsQuery = useQuery({ queryKey: ["prehab-sets"], queryFn: () => api.getPrehabSets(daysAgo(HISTORY_DAYS)) });
  const historyQuery = useQuery({ queryKey: ["prehab-history"], queryFn: () => api.getPrehabHistory(PREHAB_HISTORY_LIMIT) });
  const setRows = setsQuery.data?.sets ?? EMPTY_ROWS;
  const legacy = (historyQuery.data?.sessions as LogEntry[] | undefined) ?? EMPTY_LOG;
  const setRowsRef = useRef(setRows);
  const legacyRef = useRef(legacy);
  useLayoutEffect(() => {
    levelsRef.current = levels;
    setRowsRef.current = setRows;
    legacyRef.current = legacy;
    onNewDayRef.current = onNewDay;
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
    saveQueue(queueDayRow(queueRef.current, d, levelsRef.current));
  }, [saveQueue]);

  /** Show the fresh day; the old day's last daily row is queued first, under its own date. */
  const startNewDay = useCallback((old: LogDay, fresh: LogDay) => {
    flushDayRow(old);
    saveDay(fresh);
    onNewDayRef.current?.();
  }, [flushDayRow, saveDay]);

  /** The day check. True if the date moved on and a fresh day started (the old day's row is queued, not sent: pump). */
  const checkDay = useCallback((): boolean => {
    const cur = dayRef.current;
    const r = rollDay(cur, localDateStr());
    if (r.rolled) startNewDay(cur, r.day);
    return r.rolled;
  }, [startNewDay]);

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
    checkDay();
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
  }, [checkDay, saveQueue]);

  // Runner + listeners: back on screen re-checks the day and retries now; so does the network returning.
  // While the page is visible the day is also checked every minute, for a screen left open past midnight.
  useEffect(() => {
    alive.current = true;
    let dayCheck: ReturnType<typeof setInterval> | undefined;
    const watchDay = (on: boolean) => {
      if (on && !dayCheck) dayCheck = setInterval(() => { if (checkDay()) pump(); }, DAY_CHECK_MS);
      if (!on && dayCheck) {
        clearInterval(dayCheck);
        dayCheck = undefined;
      }
    };
    const back = () => {
      checkDay();
      saveQueue(retryNow(queueRef.current));
      pump();
    };
    const onVisibility = () => {
      const visible = document.visibilityState === "visible";
      watchDay(visible);
      if (visible) back();
    };
    const onOnline = () => {
      saveQueue(retryNow(queueRef.current));
      pump();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", back);
    window.addEventListener("online", onOnline);
    watchDay(document.visibilityState === "visible");
    pump();
    return () => {
      alive.current = false;
      watchDay(false);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", back);
      window.removeEventListener("online", onOnline);
      if (sendTimer.current) clearTimeout(sendTimer.current);
      sendTimer.current = undefined;
    };
  }, [checkDay, pump, saveQueue]);

  // Today's daily row from the sheet (the older app's, or another phone's), taken once when history
  // loads: its weights are carried into the row we send; its notes fill an untouched notes box.
  // Taking it sends nothing by itself (lib/prehabDay: seedFromSheet, dayActive).
  const sheetSessions = historyQuery.data?.sessions;
  useEffect(() => {
    if (!sheetSessions) return;
    const cur = dayRef.current;
    const next = seedFromSheet(cur, sheetSessions);
    if (next !== cur) saveDay(next);
  }, [sheetSessions, day.date, saveDay]);

  // The daily row: 2 s after the notes or the done counts last changed. Each change restarts the wait.
  useEffect(() => {
    if (pendingDayRow(day, levels, readSent()) === null) {
      setDayPending(false);
      return;
    }
    setDayPending(true);
    const t = setTimeout(() => {
      dayTimer.current = undefined;
      setDayPending(false);
      saveQueue(queueDayRow(queueRef.current, dayRef.current, levelsRef.current));
      pump();
    }, DAY_DEBOUNCE_MS);
    dayTimer.current = t;
    return () => {
      clearTimeout(t);
      if (dayTimer.current === t) dayTimer.current = undefined;
    };
  }, [day, levels, pump, saveQueue]);

  /**
   * Apply one exercise's change to the day on screen; queue its sets when `send` says so. If the
   * date has moved on since the screen was drawn, the change is dropped and the fresh day shows
   * (returns null): a tap on yesterday's screen never lands on today.
   */
  const change = useCallback(
    (id: string, edit: (cur: ExerciseDay | undefined, rows: RowView[]) => ExerciseDay, send: (next: ExerciseDay) => boolean): ExerciseDay | null => {
      const info = logExercise(id);
      if (!info) return null;
      const rowsOf = (d: LogDay): RowView[] =>
        rowsFor(info.ex, id, d.exercises[id], lastSets(setRowsRef.current, d.date), lastLoads(legacyRef.current, d.date));
      const shown = dayRef.current;
      const r = applyEdit(shown, localDateStr(), (d) => ({ ...d, exercises: { ...d.exercises, [id]: edit(d.exercises[id], rowsOf(d)) } }));
      if (r.rolled) {
        startNewDay(shown, r.day);
        pump();
        return null;
      }
      saveDay(r.day);
      const next = r.day.exercises[id];
      if (send(next)) {
        const body = exercisePayload(r.day.date, info.ex, id, info.name, next, rowsOf(r.day));
        saveQueue(enqueue(queueRef.current, { key: `${body.date}|${body.exercise_id}`, kind: "sets", body }));
        pump();
      }
      return next;
    },
    [pump, saveDay, saveQueue, startNewDay],
  );

  /** Tick or untick a set (freezing the numbers it shows). Returns true if the set is now ticked. */
  const toggleSet = useCallback(
    (id: string, key: string): boolean => change(id, (cur, rows) => tickSet(cur, rows, key), () => true)?.sets[key]?.done ?? false,
    [change],
  );

  const setWeight = useCallback((id: string, key: string, v: string) => {
    // The load carries to the later sets not yet logged or set (lib/prehabLog.carryLoad).
    change(id, (cur, rows) => carryLoad(cur, rows, key, v), (next) => next.sets[key]?.done === true);
  }, [change]);

  const setAmount = useCallback((id: string, key: string, v: string) => {
    change(id, (cur) => entryWith(cur, key, { amount: v }), (next) => next.sets[key]?.done === true);
  }, [change]);

  const setEffort = useCallback((id: string, e?: Effort) => {
    change(id, (cur) => ({ ...(cur ?? { sets: {} }), effort: e }), () => true);
  }, [change]);

  /** Notes typed on the day on screen; dropped like `change` if the date has moved on. */
  const setNotes = useCallback((text: string) => {
    const shown = dayRef.current;
    const r = applyEdit(shown, localDateStr(), (d) => ({ ...d, notes: text, notesEdited: true }));
    if (r.rolled) {
      startNewDay(shown, r.day);
      pump();
      return;
    }
    saveDay(r.day);
  }, [pump, saveDay, startNewDay]);

  /** Send everything now: the pending daily row too, and no waiting out a backoff. */
  const flush = useCallback(() => {
    checkDay();
    if (dayTimer.current) flushDayRow(dayRef.current);
    saveQueue(retryNow(queueRef.current));
    pump();
  }, [checkDay, flushDayRow, pump, saveQueue]);

  const saved = queueStatus(queue);
  const status: typeof saved = saved === "saved" && dayPending ? "saving" : saved;

  // How long something has waited (the pill shows only when it's stuck), and when everything last reached the sheet.
  useEffect(() => {
    const now = Date.now();
    const r = trackPending({ pendingSince: pendingRef.current }, status, now);
    if (r.pendingSince !== pendingRef.current) {
      pendingRef.current = r.pendingSince;
      setPendingSince(r.pendingSince);
    }
    if (r.savedNow) {
      const mark = { date: dayRef.current.date, at: now };
      write(SAVED_AT_KEY, JSON.stringify(mark));
      setSavedStored(mark);
    }
  }, [status]);

  /**
   * Finish: mark the day finished (the receipt replaces the button) with the clock's seconds, then send
   * everything now. False if the date moved on since the screen was drawn (the fresh day shows instead).
   */
  const finish = useCallback((seconds: number): boolean => {
    const shown = dayRef.current;
    const r = applyEdit(shown, localDateStr(), (d) => ({ ...d, finishedAt: Date.now(), finishedSeconds: seconds }));
    if (r.rolled) {
      startNewDay(shown, r.day);
      pump();
      return false;
    }
    saveDay(r.day);
    flush();
    return true;
  }, [flush, pump, saveDay, startNewDay]);

  return {
    day,
    setRows,
    legacy,
    last,
    legacyLoads,
    status,
    pendingSince,
    savedAt: savedAtFor(savedStored, day.date),
    failures: queue.failures,
    inFlight: queue.inFlight !== null,
    unsentBefore: oldestUnsentDate(queue, day.date),
    finish,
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
