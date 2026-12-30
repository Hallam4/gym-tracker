import { workoutDate } from "../lib/sessionStore";

export const ROTATION = ["U1", "L1", "U2", "L2"] as const;

const LABEL_TO_CODE: Record<string, string> = {
  "Upper 1": "U1",
  "Lower 1": "L1",
  "Upper 2": "U2",
  "Lower 2": "L2",
  Arms: "Arm",
};

const CODE_TO_LABEL: Record<string, string> = {
  U1: "Upper 1 — Strength",
  L1: "Lower 1 — Strength",
  U2: "Upper 2 — Hypertrophy",
  L2: "Lower 2 — Hypertrophy",
};

/**
 * Next up: of the four rotation workouts, the one that has waited longest (one never done comes
 * first), with the days since. Arms never counts. 29 Dec review: the old "day after the last one"
 * rule let L2 slip to 4 of his last 60 sessions. Ties go in rotation order.
 */
export function getNextWorkoutType(sessions: { date: string; day: string }[], today: string = workoutDate(null, Date.now())): {
  code: string;
  label: string;
  daysSince: number | null;
} | null {
  const last = new Map<string, string>();
  for (const s of sessions) {
    const code = LABEL_TO_CODE[s.day];
    if (!code || code === "Arm") continue;
    if (!last.has(code) || s.date > last.get(code)!) last.set(code, s.date);
  }
  let pick: string = ROTATION[0];
  for (const code of ROTATION) {
    const a = last.get(code);
    const b = last.get(pick);
    if (b === undefined) break; // pick has never been done: nothing waits longer
    if (a === undefined || a < b) pick = code;
  }
  const lastDate = last.get(pick);
  const daysSince = lastDate === undefined ? null
    : Math.round((Date.parse(today + "T12:00:00Z") - Date.parse(lastDate + "T12:00:00Z")) / 86_400_000);
  return { code: pick, label: CODE_TO_LABEL[pick], daysSince };
}
