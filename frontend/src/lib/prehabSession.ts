import { PREHAB_SECTIONS, PrehabExercise, SectionId } from "../data/prehabData";

export interface ExerciseEntry {
  setsDone: number;
  weight?: string;
}

export interface DayState {
  date: string; // YYYY-MM-DD
  entries: Record<string, ExerciseEntry>;
  notes?: string;
}

export interface SectionProgress {
  done: number;
  total: number;
}

export interface LogEntry {
  date: string;
  done: number;
  total: number;
  sections: Record<SectionId, SectionProgress>;
  notes?: string;
  detail?: PrehabDetail;
}

export interface PrehabDetail {
  shoulderrehab?: SectionProgress;
  weights: Record<string, string>;
}

export function emptyDayState(date: string): DayState {
  return { date, entries: {} };
}

export function rollIfNewDay(state: DayState, today: string): DayState {
  return state.date === today ? state : emptyDayState(today);
}

export function isExerciseDone(ex: PrehabExercise, entry?: ExerciseEntry): boolean {
  if (!entry) return false;
  return entry.setsDone >= ex.sets;
}

export function clampLevel(level: number, count: number): number {
  if (count <= 0) return 1;
  if (!Number.isFinite(level)) return 1; // guard corrupted persisted values (e.g. NaN)
  return Math.min(Math.max(Math.round(level), 1), count);
}

export function activeExercise(ex: PrehabExercise, level: number): PrehabExercise {
  if (!ex.levels || ex.levels.length === 0) return ex;
  const lvl = ex.levels[clampLevel(level, ex.levels.length) - 1];
  return { ...ex, name: lvl.name, kind: lvl.kind, sets: lvl.sets, prescription: lvl.prescription, tags: lvl.tags, weightStep: lvl.weightStep, perSide: lvl.perSide, measure: lvl.measure, target: lvl.target };
}

export function sectionProgress(sectionId: SectionId, state: DayState, levels: Record<string, number> = {}): SectionProgress {
  const section = PREHAB_SECTIONS.find((s) => s.id === sectionId);
  if (!section) return { done: 0, total: 0 };
  const done = section.exercises.filter((ex) =>
    isExerciseDone(activeExercise(ex, levels[ex.id] ?? 1), state.entries[ex.id])
  ).length;
  return { done, total: section.exercises.length };
}

// Sections that count toward the overall daily total/%. Only the one-off
// "assessment" tool is excluded; shoulder rehab counts toward the total
// (user decision, 17 Aug 2026) even though daily:false keeps it out of the
// three sheet section-columns.
export function countsTowardTotal(id: SectionId): boolean {
  return id !== "assessment";
}

export function overallProgress(state: DayState, levels: Record<string, number> = {}): SectionProgress {
  return PREHAB_SECTIONS.filter((s) => countsTowardTotal(s.id)).reduce<SectionProgress>(
    (acc, s) => {
      const p = sectionProgress(s.id, state, levels);
      return { done: acc.done + p.done, total: acc.total + p.total };
    },
    { done: 0, total: 0 }
  );
}

// ── Weight entry ────────────────────────────────────────────────────────────
// The load shown on a card is what's in the user's hand: typed, stepped, or
// carried over from the last session before today.

export interface LastLoad {
  weight: string;
  date: string; // YYYY-MM-DD of the session it came from
}

/** While typing: comma → point; keep digits and the first point only ("6." survives). */
export function sanitizeWeightDraft(raw: string): string {
  let seenPoint = false;
  let out = "";
  for (const ch of raw.replace(/,/g, ".")) {
    if (ch >= "0" && ch <= "9") out += ch;
    else if (ch === "." && !seenPoint) { out += ch; seenPoint = true; }
  }
  return out;
}

/** On blur: an empty or bare-point draft reverts to `previous`; otherwise a normalised number. */
export function commitWeight(draft: string, previous: string): string {
  const n = parseFloat(draft);
  return Number.isFinite(n) ? String(n) : previous;
}

/** ± button: rounded to 2 dp (no float drift), never below 0. */
export function stepWeight(current: string, delta: number): string {
  const next = Math.round(((parseFloat(current) || 0) + delta) * 100) / 100;
  return String(Math.max(0, next));
}

/** Newest non-empty logged load per exercise from sessions dated strictly before `before`. */
export function lastLoads(log: LogEntry[], before: string): Record<string, LastLoad> {
  const out: Record<string, LastLoad> = {};
  const older = log.filter((e) => e.date < before).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const entry of older) {
    for (const [exId, weight] of Object.entries(entry.detail?.weights ?? {})) {
      if (weight !== "" && !(exId in out)) out[exId] = { weight, date: entry.date };
    }
  }
  return out;
}

/** Today's value if set, else last session's, else "". */
export function effectiveWeight(entry: ExerciseEntry | undefined, last: LastLoad | undefined): string {
  if (entry?.weight != null && entry.weight !== "") return entry.weight;
  return last?.weight ?? "";
}

/** The unit as a word for this value: "kg", or "step" for exactly 1 and "steps" otherwise. */
export function unitWord(unit: "kg" | "steps", value: string): string {
  if (unit === "kg") return "kg";
  return parseFloat(value) === 1 ? "step" : "steps";
}

/** The label under the load box. kg cards default to "kg in hand"; an exercise can override it (e.g. an ankle weight). */
export function loadLabel(unit: "kg" | "steps", value: string, kgLabel = "kg in hand"): string {
  return unit === "kg" ? kgLabel : `${unitWord(unit, value)} from anchor`;
}

export function formatLastTime(last: LastLoad, unit: "kg" | "steps"): string {
  const d = new Date(last.date + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `last time ${last.weight} ${unitWord(unit, last.weight)} · ${d}`;
}

export function buildLogEntry(
  state: DayState,
  levels: Record<string, number> = {},
  last: Record<string, LastLoad> = {},
): LogEntry {
  const sections = Object.fromEntries(
    PREHAB_SECTIONS.filter((s) => s.daily !== false).map((s) => [s.id, sectionProgress(s.id, state, levels)])
  ) as Record<SectionId, SectionProgress>;
  const overall = overallProgress(state, levels);
  // Only exercises actually done today log a load (typed, or carried over untouched),
  // and only at a level that uses one: a bodyweight back-extension level logs no kg.
  const weights: Record<string, string> = {};
  for (const [exId, entry] of Object.entries(state.entries)) {
    if (entry.setsDone < 1) continue;
    const def = PREHAB_SECTIONS.flatMap((s) => s.exercises).find((e) => e.id === exId);
    if (def && activeExercise(def, levels[exId] ?? 1).kind !== "loaded") continue;
    const w = effectiveWeight(entry, last[exId]);
    if (w !== "") weights[exId] = w;
  }
  const detail: PrehabDetail = { shoulderrehab: sectionProgress("shoulderrehab", state, levels), weights };
  return { date: state.date, done: overall.done, total: overall.total, sections, notes: state.notes ?? "", detail };
}

/**
 * Displayed total for a logged session = the daily section-columns plus the
 * shoulder-rehab block (from detail). Reconstructed from stored parts rather
 * than the row's Total cell, so rows saved before rehab counted toward the
 * total (Total="0/7") still display correctly (e.g. 7/14, not 0/7).
 */
export function sessionTotal(entry: LogEntry): SectionProgress {
  const daily = Object.values(entry.sections).reduce<SectionProgress>(
    (acc, p) => ({ done: acc.done + p.done, total: acc.total + p.total }),
    { done: 0, total: 0 }
  );
  const sr = entry.detail?.shoulderrehab;
  return { done: daily.done + (sr?.done ?? 0), total: daily.total + (sr?.total ?? 0) };
}

export function weekStartMonday(dateStr: string): string {
  const d = new Date(dateStr + "T12:00:00");
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return d.toISOString().slice(0, 10);
}

export function shoulderRehabThisWeek(log: LogEntry[], today: string): number {
  const start = weekStartMonday(today);
  return log.filter(
    (e) => e.date >= start && e.date <= today && (e.detail?.shoulderrehab?.done ?? 0) > 0
  ).length;
}
