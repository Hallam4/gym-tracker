import type { PrehabCompleteRequest } from "../api/gym";
import { LogDay, dayRowPayload, ensureDay } from "./prehabLog";
import { Queue, enqueue } from "./syncQueue";

// The day's life on the phone: the day check, the daily row's gating, and today's row from the
// sheet. Pure: the hook owns storage, timers and the clock, and passes them in.

/** The day check: a new local date starts a fresh day. `rolled` = the date moved on. */
export function rollDay(day: LogDay, today: string): { day: LogDay; rolled: boolean } {
  const next = ensureDay(day, today);
  return { day: next, rolled: next !== day };
}

/**
 * An edit made on screen, against `day` (what the screen shows). If the local date has moved on,
 * the edit was made on a day that's over: it is dropped, not applied to the fresh day, and the
 * fresh day is returned to show instead. Otherwise the edit is applied.
 */
export function applyEdit(day: LogDay, today: string, edit: (d: LogDay) => LogDay): { day: LogDay; rolled: boolean } {
  const r = rollDay(day, today);
  return r.rolled ? r : { day: edit(day), rolled: false };
}

export const hasTickedSet = (d: LogDay): boolean =>
  Object.values(d.exercises).some((e) => Object.values(e.sets).some((s) => s.done));

/** Something he did today: a ticked set, or notes that differ from what the sheet already had. */
export function dayActive(d: LogDay): boolean {
  return hasTickedSet(d) || d.notes.trim() !== (d.sheetRow?.notes ?? "").trim();
}

/** The last daily row queued: its date and the payload's signature. */
export interface SentMark { date: string; sig: string }

/** Worth a daily row: something he did, or a row already queued for this date (so unticking everything resets it). */
export function wantsDayRow(d: LogDay, sent: SentMark | null): boolean {
  return dayActive(d) || (sent !== null && sent.date === d.date);
}

/** The daily row to queue for `d`, or null when it's unchanged since `sent` or not worth a row. */
export function pendingDayRow(d: LogDay, levels: Record<string, number>, sent: SentMark | null): { body: PrehabCompleteRequest; sig: string } | null {
  // The counts depend only on ticks, so no history is passed; the weights are the sheet row's own.
  const body = dayRowPayload(d, levels, {}, {}, d.sheetRow?.weights ?? {});
  const sig = JSON.stringify(body);
  if (sent !== null && sent.date === d.date && sent.sig === sig) return null;
  if (!wantsDayRow(d, sent)) return null;
  return { body, sig };
}

/** Queue the daily row for `d` if one is pending. Returns the queue and the marker to store (both unchanged if not). */
export function withDayJob(q: Queue, d: LogDay, levels: Record<string, number>, sent: SentMark | null): { q: Queue; sent: SentMark | null } {
  const p = pendingDayRow(d, levels, sent);
  if (!p) return { q, sent };
  return { q: enqueue(q, { key: `day|${d.date}`, kind: "day", body: p.body }), sent: { date: d.date, sig: p.sig } };
}

/** The fields of a fetched daily row that seeding reads (PrehabSession and LogEntry both fit). */
export interface SheetDay { date: string; notes?: string; detail?: { weights?: Record<string, string> } }

/**
 * Today's row from the sheet, taken once (the first fetch that has one). Its weights are kept so
 * the daily row we send carries them; its notes fill the notes box only if he hasn't typed there.
 * Taking it doesn't make the day active, so seeding alone sends nothing.
 */
export function seedFromSheet(d: LogDay, sessions: SheetDay[]): LogDay {
  if (d.sheetRow) return d;
  const row = sessions.find((s) => s.date === d.date);
  if (!row) return d;
  const sheetRow = { notes: row.notes ?? "", weights: { ...(row.detail?.weights ?? {}) } };
  const notes = !d.notesEdited && d.notes === "" ? sheetRow.notes : d.notes;
  return { ...d, notes, sheetRow };
}
