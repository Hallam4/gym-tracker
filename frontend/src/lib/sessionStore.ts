// An unfinished Today workout, kept on the phone until it's saved.
// One slot per workout type. It used to be keyed by the UTC date, so at 00:00 UTC (midnight in
// winter, 1am in summer) a workout in progress was silently wiped and Complete saved nothing
// (29 Dec review). Now it lasts while it's in use: kept on the day it was last changed, or for
// 6 hours across midnight; dropped after that.

export interface SessionState {
  setResults: Record<string, (number | null)[]>; // keyed by exercise name
  weights: Record<string, string>;
  notes: Record<string, string>;
  setTimes: Record<string, (number | null)[]>; // timer timestamps per set
  timerSeconds: number;
  timerRunning: boolean;
  restTimerEnd?: number | null; // absolute timestamp (ms) when rest countdown expires
  sessionStartedAt?: number | null; // wall-clock (epoch ms) anchor for set timestamps
  rir?: Record<string, string>; // reps left in the tank after the last set, by exercise name
}

export const EMPTY_STATE: SessionState = {
  setResults: {},
  weights: {},
  notes: {},
  setTimes: {},
  timerSeconds: 0,
  timerRunning: false,
  sessionStartedAt: null,
};

/** A workout last changed before midnight is kept this long into the next day. */
export const KEEP_PAST_MIDNIGHT_MS = 6 * 3600_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export const sessionKey = (type: string): string => `gym-session-${type}`;
/** The old app's keys: `gym-session-<type>-<UTC date>`. */
const legacyPrefix = (type: string): string => `gym-session-${type}-`;

const localDate = (ms: number): string => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** The date a workout is saved under: the phone's date when its first set was logged (else today). */
export const workoutDate = (sessionStartedAt: number | null | undefined, now: number): string =>
  localDate(sessionStartedAt ?? now);

function valid(p: unknown): p is SessionState {
  if (typeof p !== "object" || p === null) return false;
  const s = p as Record<string, unknown>;
  if (typeof s.setResults !== "object" || s.setResults === null || typeof s.weights !== "object" || typeof s.notes !== "object"
    || typeof s.setTimes !== "object" || typeof s.timerSeconds !== "number") return false;
  return Object.values(s.setResults as Record<string, unknown>).every(Array.isArray);
}

const parse = (raw: string | null): unknown => {
  if (raw === null) return null;
  try { return JSON.parse(raw); } catch { return undefined; }
};

const stillCurrent = (updatedAt: number, now: number): boolean =>
  localDate(updatedAt) === localDate(now) || now - updatedAt <= KEEP_PAST_MIDNIGHT_MS;

function clearLegacy(s: Store, type: string): void {
  const prefix = legacyPrefix(type);
  const old: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k && k.startsWith(prefix)) old.push(k);
  }
  old.forEach((k) => s.removeItem(k));
}

/** The workout in progress for `type`, or null (none, corrupted, or abandoned). */
export function readSession(s: Store, type: string, now: number): SessionState | null {
  const key = sessionKey(type);
  const p = parse(s.getItem(key));
  if (p !== null) {
    const updatedAt = (p as { updatedAt?: unknown })?.updatedAt;
    if (!valid(p) || typeof updatedAt !== "number" || !stillCurrent(updatedAt, now)) {
      s.removeItem(key);
      return null;
    }
    const { updatedAt: _drop, ...state } = p as SessionState & { updatedAt: number };
    return state;
  }
  // Nothing in the new slot: take over today's copy from the old app version, if any.
  const legacy = parse(s.getItem(legacyPrefix(type) + new Date(now).toISOString().slice(0, 10)));
  clearLegacy(s, type);
  if (!valid(legacy)) return null;
  writeSession(s, type, legacy, now);
  return legacy;
}

/** What he logged: sets, weights, notes, set times. The clock and rest timer don't count as a change. */
const logged = (st: SessionState): string =>
  JSON.stringify([st.setResults, st.weights, st.notes, st.setTimes, st.sessionStartedAt ?? null, st.rir ?? {}]);

/**
 * Save `state`. Its age (`updatedAt`) moves only when what he logged changed, so the clock ticking,
 * or reopening the app, doesn't keep an abandoned workout alive into the next day.
 */
export function writeSession(s: Store, type: string, state: SessionState, now: number): void {
  const prev = parse(s.getItem(sessionKey(type)));
  const prevAt = (prev as { updatedAt?: unknown } | null)?.updatedAt;
  const unchanged = valid(prev) && typeof prevAt === "number" && logged(prev) === logged(state);
  s.setItem(sessionKey(type), JSON.stringify({ ...state, updatedAt: unchanged ? prevAt : now }));
}

export function clearSession(s: Store, type: string): void {
  s.removeItem(sessionKey(type));
  clearLegacy(s, type);
}

/** The workout type to reopen: one with a set logged, still current, changed most recently. */
export function latestInProgress(s: Store, types: string[], now: number): string | null {
  let best: { type: string; at: number } | null = null;
  for (const type of types) {
    const p = parse(s.getItem(sessionKey(type)));
    const at = (p as { updatedAt?: unknown } | null)?.updatedAt;
    if (!valid(p) || typeof at !== "number" || !stillCurrent(at, now)) continue;
    const anySet = Object.values(p.setResults).some((sets) => sets.some((r) => r !== null));
    if (anySet && (!best || at > best.at)) best = { type, at };
  }
  return best?.type ?? null;
}
