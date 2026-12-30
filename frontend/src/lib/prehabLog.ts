import { PREHAB_SECTIONS, PrehabExercise, SectionId, measureOf } from "../data/prehabData";
import type { PrehabCompleteRequest, PrehabExerciseLogReq, PrehabSetIn, PrehabSetRow } from "../api/gym";
import { activeExercise, clampLevel, LastLoad } from "./prehabSession";

// Pure day model for the set-by-set prehab log. No React, no DOM, no network.

export type Side = "R" | "L" | "";
export type Effort = "easy" | "right" | "hard";

/**
 * Only for rows the user touched. `amount` = reps or seconds as typed; "" = not typed, so the row
 * shows its prefill. `frozen` = set by a tick: while ticked, the row shows exactly what's stored,
 * even "" (a set ticked with no weight stays blank when history arrives later).
 */
export interface SetEntry { done: boolean; amount: string; weight: string; frozen?: boolean }
export interface ExerciseDay { effort?: Effort; sets: Record<string, SetEntry> }
export interface LogDay {
  date: string;
  exercises: Record<string, ExerciseDay>;
  notes: string;
  /** Set once he types in the notes this day, so notes from the sheet never replace his (see seedFromSheet). */
  notesEdited?: boolean;
  /**
   * This day's daily row as first fetched from the sheet (the older app or another phone wrote it).
   * Kept once: its notes seed an untouched day; its weights are carried into the daily row we send.
   */
  sheetRow?: { notes: string; weights: Record<string, string> };
  /** When he tapped Finish this day (ms), and the clock's seconds then: the receipt replaces the button. */
  finishedAt?: number;
  finishedSeconds?: number;
}

export const rowKey = (side: Side, set: number): string => `${side}:${set}`;

export function localDateStr(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Ladder exercises log each level under its own id. */
export function logId(exId: string, level: number | null): string {
  return level == null ? exId : `${exId}.L${level}`;
}

export function ensureDay(day: LogDay, today: string): LogDay {
  return day.date === today ? day : { date: today, exercises: {}, notes: "" };
}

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

/** The active exercise a log id stands for (a ladder level resolved), and the name saved with its sets. */
export function logExercise(id: string): { ex: PrehabExercise; name: string } | undefined {
  return BY_LOG_ID.get(id);
}

type Active = Pick<PrehabExercise, "perSide">;
export function sidesOf(ex: Active): Side[] { return ex.perSide ? ["R", "L"] : [""]; }
export function countedSide(ex: Active): Side { return ex.perSide ? "R" : ""; }

// ── History ─────────────────────────────────────────────────────────────────

export interface LastSet { weight: string; amount: string; date: string }

/** Newest set per `${exercise_id}|${side}:${set}` from days strictly before `before`. */
export function lastSets(rows: PrehabSetRow[], before: string): Record<string, LastSet> {
  const out: Record<string, LastSet> = {};
  const stamps: Record<string, string> = {};
  for (const r of rows) {
    if (r.date >= before) continue;
    const k = `${r.exercise_id}|${r.side}:${r.set}`;
    const stamp = `${r.date}|${r.saved_at}`;
    if (k in out && stamps[k] >= stamp) continue;
    stamps[k] = stamp;
    out[k] = { weight: r.weight, amount: r.reps != null ? String(r.reps) : r.seconds != null ? String(r.seconds) : "", date: r.date };
  }
  return out;
}

// ── Rows ────────────────────────────────────────────────────────────────────

export interface RowView { key: string; side: Side; set: number; last: string; weight: string; amount: string; done: boolean }

function lastText(l: LastSet | undefined, seconds: boolean): string {
  if (!l) return "-";
  const amt = l.amount === "" ? "" : seconds ? `${l.amount} s` : l.amount;
  if (l.weight !== "" && amt !== "") return `${l.weight} x ${amt}`;
  return l.weight !== "" ? l.weight : amt !== "" ? amt : "-";
}

/** Weight from last time: this exact set if it had a weight, else the highest set of that side that had one. */
function lastWeightFor(last: Record<string, LastSet>, id: string, side: Side, set: number): LastSet | undefined {
  const exact = last[`${id}|${side}:${set}`];
  if (exact && exact.weight !== "") return exact;
  const prefix = `${id}|${side}:`;
  let best = -1;
  let found: LastSet | undefined;
  for (const [k, v] of Object.entries(last)) {
    if (!k.startsWith(prefix) || v.weight === "") continue;
    const n = Number(k.slice(prefix.length));
    if (Number.isInteger(n) && n > best) { best = n; found = v; }
  }
  return found;
}

/** `ex` is the ACTIVE exercise (see activeExercise); `id` is its logId. */
export function rowsFor(
  ex: PrehabExercise,
  id: string,
  day: ExerciseDay | undefined,
  last: Record<string, LastSet>,
  legacy: Record<string, LastLoad>,
): RowView[] {
  const measure = measureOf(ex);
  const loaded = ex.kind === "loaded";
  const plainId = id.replace(/\.L\d+$/, "");
  const rows: RowView[] = [];
  let above = ""; // carries across sides: Left set 1 sits under Right's last set
  for (const side of sidesOf(ex)) {
    for (let set = 1; set <= ex.sets; set++) {
      const key = rowKey(side, set);
      const typed = day?.sets[key];
      const pinned = typed?.done === true && typed.frozen === true; // a ticked set shows what it froze, blanks included
      const l = lastWeightFor(last, id, side, set);
      let weight = "";
      if (loaded) {
        if (pinned || (typed && typed.weight !== "")) weight = typed.weight;
        else if (l && l.weight !== "") weight = l.weight;
        else if ((side === "R" || side === "") && legacy[plainId]?.weight) weight = legacy[plainId].weight;
        else weight = above;
      }
      above = weight;
      const amount = measure === "none" ? "" : pinned || (typed && typed.amount !== "") ? typed.amount : ex.target != null ? String(ex.target) : "";
      rows.push({ key, side, set, last: lastText(last[`${id}|${side}:${set}`], measure === "seconds"), weight, amount, done: typed?.done ?? false });
    }
  }
  return rows;
}

export function isLogDone(ex: PrehabExercise, rows: RowView[]): boolean {
  const counted = rows.filter((r) => r.side === countedSide(ex));
  return counted.length > 0 && counted.every((r) => r.done);
}

// ── Payloads ────────────────────────────────────────────────────────────────

function toInt(s: string): number | null {
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

export function exercisePayload(
  date: string,
  ex: PrehabExercise,
  id: string,
  name: string,
  day: ExerciseDay | undefined,
  rows: RowView[],
): PrehabExerciseLogReq {
  const measure = measureOf(ex);
  const loaded = ex.kind === "loaded";
  const sets: PrehabSetIn[] = rows.filter((r) => r.done).map((r) => {
    const n = measure === "none" ? null : toInt(r.amount);
    return {
      side: r.side,
      set: r.set,
      reps: measure === "reps" ? n : null,
      seconds: measure === "seconds" ? n : null,
      weight: loaded ? r.weight : "",
      unit: loaded ? (ex.unit === "steps" ? "band steps" : "kg") : "",
    };
  });
  return { date, exercise_id: id, exercise: name, effort: day?.effort ?? "", sets };
}

// ── Progress ────────────────────────────────────────────────────────────────

interface Progress { done: number; total: number }

export function sectionDone(
  sectionId: SectionId,
  day: LogDay,
  levels: Record<string, number>,
  last: Record<string, LastSet>,
  legacy: Record<string, LastLoad>,
): Progress {
  const section = PREHAB_SECTIONS.find((s) => s.id === sectionId);
  if (!section) return { done: 0, total: 0 };
  const done = section.exercises.filter((d) => {
    const level = d.levels ? clampLevel(levels[d.id] ?? 1, d.levels.length) : null;
    const ex = activeExercise(d, level ?? 1);
    const id = logId(d.id, level);
    return isLogDone(ex, rowsFor(ex, id, day.exercises[id], last, legacy));
  }).length;
  return { done, total: section.exercises.length };
}

/** Subscap Rehab, out of 7. */
export function mainProgress(day: LogDay, levels: Record<string, number>, last: Record<string, LastSet>, legacy: Record<string, LastLoad>): Progress {
  return sectionDone("shoulderrehab", day, levels, last, legacy);
}

/**
 * The existing daily row: the three old columns; done/total = Subscap Rehab. This app records weights
 * in the set log, so `weights` is only what the sheet's row already held (the older app's), carried
 * forward so the overwrite doesn't erase them.
 */
export function dayRowPayload(
  day: LogDay,
  levels: Record<string, number>,
  last: Record<string, LastSet>,
  legacy: Record<string, LastLoad>,
  weights: Record<string, string> = {},
): PrehabCompleteRequest {
  const main = mainProgress(day, levels, last, legacy);
  const sections = Object.fromEntries(
    (["shoulders", "lowerback", "proprioception"] as SectionId[]).map((s) => [s, sectionDone(s, day, levels, last, legacy)]),
  );
  return { date: day.date, done: main.done, total: main.total, sections, notes: day.notes, detail: { shoulderrehab: main, weights: { ...weights } } };
}

/**
 * Toggle a set. Ticking freezes the values the row shows right now into the
 * entry, so later edits above or late-arriving history never change a ticked
 * set. Unticking keeps the stored values.
 */
export function tickSet(day: ExerciseDay | undefined, rows: RowView[], key: string): ExerciseDay {
  const base: ExerciseDay = day ?? { sets: {} };
  const row = rows.find((r) => r.key === key);
  if (!row) return base;
  const cur = base.sets[key];
  const next: SetEntry = cur?.done
    ? { ...cur, done: false }
    : { done: true, amount: row.amount, weight: row.weight, frozen: true };
  return { ...base, sets: { ...base.sets, [key]: next } };
}

/**
 * Set one set's load and copy it to the later sets (in row order, both sides) that aren't logged and
 * have no load of their own yet (29 Dec review: a heavier band meant up to 6 separate edits). Copying
 * never ticks a set; it only saves typing, and suggests nothing.
 */
export function carryLoad(cur: ExerciseDay | undefined, rows: RowView[], key: string, weight: string): ExerciseDay {
  const base = cur ?? { sets: {} };
  const sets: Record<string, SetEntry> = { ...base.sets };
  const blank: SetEntry = { done: false, amount: "", weight: "" };
  sets[key] = { ...(sets[key] ?? blank), weight };
  const at = rows.findIndex((r) => r.key === key);
  for (const r of rows.slice(at + 1)) {
    const e = sets[r.key];
    if (!e || (!e.done && e.weight === "")) sets[r.key] = { ...(e ?? blank), weight };
  }
  return { ...base, sets };
}
