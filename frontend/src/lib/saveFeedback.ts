import type { LogDay } from "./prehabLog";
import type { Queue, status as queueStatus } from "./syncQueue";

// What the Prehab screen says about saving (design: docs/superpowers/specs/2026-12-29-prehab-save-feedback-design.md).
// Saving is automatic; these only decide when to mention it and what to say.

export type SaveStatus = ReturnType<typeof queueStatus>;
export type Tone = "saved" | "sending" | "failed";

/** The pill under the clock shows only once something has waited this long. */
export const PILL_AFTER_MS = 20_000;
/** The receipt explains a slow (sleeping) server once a send has waited this long. */
export const WAKING_AFTER_MS = 8_000;

/** Start the pending clock on the first unsaved status; clear it, and report the save, when everything has gone. */
export function trackPending(prev: { pendingSince: number | null }, status: SaveStatus, now: number): { pendingSince: number | null; savedNow: boolean } {
  if (status === "saved") return { pendingSince: null, savedNow: prev.pendingSince !== null };
  return { pendingSince: prev.pendingSince ?? now, savedNow: false };
}

export function pillVisible(status: SaveStatus, pendingSince: number | null, now: number, finished: boolean): boolean {
  return !finished && status !== "saved" && pendingSince !== null && now - pendingSince > PILL_AFTER_MS;
}

export const setsTicked = (day: LogDay): number =>
  Object.values(day.exercises).reduce((n, e) => n + Object.values(e.sets).filter((s) => s.done).length, 0);

/** The earliest date before `today` that still has a job waiting, or null. */
export function oldestUnsentDate(q: Queue, today: string): string | null {
  const earlier = q.jobs.map((j) => j.body.date).filter((d) => d < today).sort();
  return earlier[0] ?? null;
}

export const savedAtFor = (stored: { date: string; at: number } | null, today: string): number | null =>
  stored && stored.date === today ? stored.at : null;

export const fmtTime = (ms: number): string =>
  new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export const fmtDuration = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

const toneOf = (status: SaveStatus, failures: number): Tone =>
  status === "saved" ? "saved" : failures > 0 ? "failed" : "sending";

export interface ReceiptInput {
  status: SaveStatus;
  failures: number;
  online: boolean;
  pendingSince: number | null;
  now: number;
  savedAt: number | null;
  retriedAt: number | null;
  /** A send is on the wire (the queue's status stays "not saved yet" while it retries after a failure). */
  inFlight: boolean;
  done: number;
  total: number;
  sets: number;
  seconds: number;
}

export interface ReceiptView {
  tone: Tone;
  heading: string;
  summary: string;
  lines: string[];
  retry: null | "Try again" | "Trying…";
}

const SENDS_ITSELF = "Sends by itself when Prehab is open with signal.";

export function receiptView(i: ReceiptInput): ReceiptView {
  const tone = toneOf(i.status, i.failures);
  const summary = `Rehab ${i.done}/${i.total} · ${i.sets} ${i.sets === 1 ? "set" : "sets"}` +
    (i.seconds > 0 ? ` · ${fmtDuration(i.seconds)}` : "");
  if (tone === "saved") {
    return { tone, heading: "✓ Session saved", summary, lines: [i.savedAt !== null ? `On your sheet at ${fmtTime(i.savedAt)}` : "On your sheet"], retry: null };
  }
  if (tone === "sending") {
    const lines = ["Already safe on this phone."];
    if (i.pendingSince !== null && i.now - i.pendingSince > WAKING_AFTER_MS) lines.push("Server waking up, can take a minute.");
    return { tone, heading: "◌ Sending to your sheet…", summary, lines, retry: null };
  }
  const lines = [i.online ? SENDS_ITSELF : `You're offline. ${SENDS_ITSELF}`];
  const trying = i.inFlight;
  if (!trying && i.retriedAt !== null) lines.push(`Still not sent at ${fmtTime(i.retriedAt)}.`);
  return { tone, heading: "! Saved on this phone only", summary, lines, retry: trying ? "Trying…" : "Try again" };
}

const weekday = (iso: string): string =>
  new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short" });

/** The chip beside "this week x/3": an earlier day still waiting, else today's state once finished. */
export function chipView(i: { finished: boolean; status: SaveStatus; failures: number; savedAt: number | null; unsentBefore: string | null }): { tone: Tone; text: string } | null {
  if (i.unsentBefore !== null) return { tone: "failed", text: `! ${weekday(i.unsentBefore)} not sent yet` };
  if (!i.finished) return null;
  const tone = toneOf(i.status, i.failures);
  if (tone === "saved") return { tone, text: i.savedAt !== null ? `✓ saved ${fmtTime(i.savedAt)}` : "✓ saved" };
  return tone === "sending" ? { tone, text: "sending…" } : { tone, text: "! not sent yet" };
}
