import { PrehabExercise, SectionId } from "../data/prehabData";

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

/** The unit as a word for this value: "kg", or "step" for exactly 1 and "steps" otherwise. */
export function unitWord(unit: "kg" | "steps", value: string): string {
  if (unit === "kg") return "kg";
  return parseFloat(value) === 1 ? "step" : "steps";
}

/** The label under the load box. kg cards default to "kg in hand"; an exercise can override it (e.g. an ankle weight). */
export function loadLabel(unit: "kg" | "steps", value: string, kgLabel = "kg in hand"): string {
  return unit === "kg" ? kgLabel : `${unitWord(unit, value)} from anchor`;
}

export function weekStartMonday(dateStr: string): string {
  const d = new Date(dateStr + "T12:00:00");
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return d.toISOString().slice(0, 10);
}
