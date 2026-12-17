import { PREHAB_SECTIONS, PrehabExercise, measureOf } from "../data/prehabData";
import type { PrehabSetRow } from "../api/gym";
import { LogEntry, weekStartMonday } from "./prehabSession";
import { Side, countedSide, localDateStr, logExercise } from "./prehabLog";

// Pure "For Adham" summary: what was done over a date range. No React, no DOM, no network.
// Dates are plain YYYY-MM-DD strings, compared lexically.

export const PROGRAMME_START = "2026-08-12";

const parseLocal = (s: string): Date => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (s: string, n: number): string => {
  const d = parseLocal(s);
  d.setDate(d.getDate() + n);
  return localDateStr(d);
};
/** Inclusive number of days from..to (DST-safe). */
const inclusiveDays = (from: string, to: string): number => {
  const a = parseLocal(from), b = parseLocal(to);
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000) + 1;
};

export function rangeFor(
  preset: "2w" | "4w" | "since-programme" | "custom",
  today: string,
  custom?: string,
): { from: string; to: string } {
  switch (preset) {
    case "2w": return { from: addDays(today, -13), to: today };
    case "4w": return { from: addDays(today, -27), to: today };
    case "since-programme": return { from: PROGRAMME_START, to: today };
    default: return { from: custom ?? today, to: today };
  }
}

const REHAB_DEFS: PrehabExercise[] = PREHAB_SECTIONS.find((s) => s.id === "shoulderrehab")?.exercises ?? [];
const isRehabId = (id: string): boolean => id.startsWith("sr-");

export function isRehabSessionDay(date: string, setRows: PrehabSetRow[], legacy?: LogEntry): boolean {
  const dayRows = setRows.filter((r) => r.date === date);
  // A date with any set rows is decided by those rows alone; its legacy row is ignored.
  if (dayRows.length > 0) return dayRows.some((r) => isRehabId(r.exercise_id));
  const d = legacy?.detail;
  if (!d) return false;
  return (d.shoulderrehab?.done ?? 0) > 0 || Object.keys(d.weights ?? {}).some(isRehabId);
}

export function sessionsThisWeek(today: string, setRows: PrehabSetRow[], legacy: LogEntry[]): number {
  const start = weekStartMonday(today);
  const end = addDays(start, 6);
  const dates = new Set<string>();
  for (const r of setRows) if (r.date >= start && r.date <= end) dates.add(r.date);
  for (const l of legacy) if (l.date >= start && l.date <= end) dates.add(l.date);
  let n = 0;
  dates.forEach((d) => {
    if (isRehabSessionDay(d, setRows, legacy.find((l) => l.date === d))) n++;
  });
  return n;
}

export interface SummaryLine {
  date: string;
  legacy: boolean;
  sides: { side: Side; weightText: string; amounts: string[] }[];
  effort: string;
}

export interface PhysioSummary {
  from: string;
  to: string;
  sessions: { date: string; completed: number; legacy: boolean }[];
  perWeek: number;
  rehab: { id: string; name: string; lines: SummaryLine[] }[];
  other: { id: string; name: string; lines: SummaryLine[] }[];
  notes: { date: string; text: string }[];
}

/**
 * Same weight on every set gives "2.5 kg", else per set: "2.5 2.5 2.0 kg". A set with no weight shows
 * as "-" in place ("2.5 - 2.5 kg"), so every number stays with its own set. No unit = a bodyweight
 * exercise (only loaded sets carry a unit): no weight text at all.
 */
export function weightText(weights: string[], unit: string): string {
  if (!unit && weights.every((x) => x === "")) return "";
  const blank = weights.some((x) => x === "");
  const body = !blank && weights.every((x) => x === weights[0]) ? weights[0] : weights.map((x) => x || "-").join(" ");
  return unit ? `${body} ${unit}` : body;
}

export function effortText(effort: string): string {
  return effort === "easy" ? "easy" : effort === "right" ? "about right" : effort === "hard" ? "too hard" : "";
}

const SIDE_ORDER: Side[] = ["R", "L", ""];

/** One entry per set ("-" for a set saved with no amount); none for a tick-only exercise. */
function amountsFor(rs: PrehabSetRow[]): string[] {
  const ex = logExercise(rs[0]?.exercise_id ?? "")?.ex;
  if (ex && measureOf(ex) === "none") return [];
  return rs.map((r) => (r.reps != null ? String(r.reps) : r.seconds != null ? `${r.seconds}s` : "-"));
}

function lineFor(date: string, rows: PrehabSetRow[]): SummaryLine {
  const sides = SIDE_ORDER.map((side) => {
    const rs = rows.filter((r) => r.side === side).sort((a, b) => a.set - b.set);
    if (rs.length === 0) return null;
    const unit = rs.find((r) => r.unit !== "")?.unit ?? "";
    return { side, weightText: weightText(rs.map((r) => r.weight), unit), amounts: amountsFor(rs) };
  }).filter((s): s is NonNullable<typeof s> => s !== null);
  const newest = [...rows].filter((r) => r.effort !== "").sort((a, b) => (a.saved_at < b.saved_at ? 1 : -1))[0];
  return { date, legacy: false, sides, effort: effortText(newest?.effort ?? "") };
}

const byDateDesc = (a: { date: string }, b: { date: string }) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

function loggedCompleted(rows: PrehabSetRow[]): number {
  return REHAB_DEFS.filter((def) => {
    const side = countedSide(def);
    const sets = new Set(rows.filter((r) => r.exercise_id === def.id && r.side === side).map((r) => r.set));
    return sets.size >= def.sets;
  }).length;
}

export function buildPhysioSummary(setRows: PrehabSetRow[], legacy: LogEntry[], from: string, to: string): PhysioSummary {
  const inRange = (d: string) => d >= from && d <= to;
  const rows = setRows.filter((r) => inRange(r.date));
  const legs = legacy.filter((l) => inRange(l.date));
  const loggedDates = new Set(rows.map((r) => r.date));
  const legacyOnly = legs.filter((l) => !loggedDates.has(l.date));

  // Sessions
  const sessions: PhysioSummary["sessions"] = [];
  loggedDates.forEach((date) => {
    if (isRehabSessionDay(date, rows)) sessions.push({ date, completed: loggedCompleted(rows.filter((r) => r.date === date)), legacy: false });
  });
  for (const l of legacyOnly) {
    if (isRehabSessionDay(l.date, [], l)) sessions.push({ date: l.date, completed: l.detail?.shoulderrehab?.done ?? 0, legacy: true });
  }
  sessions.sort(byDateDesc);
  const perWeek = Math.round((sessions.length / Math.max(1, inclusiveDays(from, to) / 7)) * 10) / 10;

  const loggedLines = (id: string): SummaryLine[] => {
    const mine = rows.filter((r) => r.exercise_id === id);
    const dates = Array.from(new Set(mine.map((r) => r.date)));
    return dates.map((d) => lineFor(d, mine.filter((r) => r.date === d)));
  };

  // Adham's block, in prescribed order. An exercise's daily-row weight shows as an old-style line on any
  // date it has no set rows: a date from before the set log, or one where the older app saved it and
  // the set log has other exercises (the changeover day).
  const rehab = REHAB_DEFS.map((def) => {
    const unit = def.unit === "steps" ? "band steps" : "kg";
    const setDates = new Set(rows.filter((r) => r.exercise_id === def.id).map((r) => r.date));
    const legacyLines: SummaryLine[] = [];
    for (const l of legs) {
      const w = l.detail?.weights?.[def.id];
      if (w && !setDates.has(l.date)) legacyLines.push({ date: l.date, legacy: true, sides: [{ side: "", weightText: weightText([w], unit), amounts: [] }], effort: "" });
    }
    return { id: def.id, name: def.name, lines: [...loggedLines(def.id), ...legacyLines].sort(byDateDesc) };
  });

  // Other prehab: only if logged in range, in order of first appearance
  const otherIds: string[] = [];
  for (const r of [...rows].sort((a, b) => (a.date + a.saved_at < b.date + b.saved_at ? -1 : 1))) {
    if (!isRehabId(r.exercise_id) && !otherIds.includes(r.exercise_id)) otherIds.push(r.exercise_id);
  }
  const other = otherIds.map((id) => {
    const mine = rows.filter((r) => r.exercise_id === id);
    const newest = [...mine].sort((a, b) => (a.date + a.saved_at < b.date + b.saved_at ? 1 : -1))[0];
    return { id, name: newest.exercise, lines: loggedLines(id).sort(byDateDesc) };
  });

  const notes = legs
    .filter((l) => (l.notes ?? "").trim() !== "")
    .map((l) => ({ date: l.date, text: (l.notes as string).trim() }))
    .sort(byDateDesc);

  return { from, to, sessions, perWeek, rehab, other, notes };
}
