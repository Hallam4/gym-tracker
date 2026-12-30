import { api } from "../api/gym";
import type { CompleteWorkoutRequest, CompletedExercise, HistorySession, WorkoutSummaryResponse } from "../api/gym";

// Saving a finished workout. A save can fail on the phone yet land on the sheet (the reply is lost,
// or the app gave up while a sleeping server was still writing), so a failure is checked against
// the sheet before it is reported. Re-sending is safe either way: the server skips any exercise
// already saved under the same date.

export type SaveResult = { kind: "saved"; summary: WorkoutSummaryResponse } | { kind: "on-sheet" };

/** The exercises the server will write: those with at least one logged set (history.append_completed_workout). */
export const loggedNames = (exercises: CompletedExercise[]): string[] =>
  exercises.filter((e) => e.set_results.some((s) => s !== "")).map((e) => e.name);

/** The server's own date (UTC on Render), used only when the phone sends no date. */
export const serverDate = (): string => new Date().toISOString().slice(0, 10);

export interface SaveDeps {
  complete: (data: CompleteWorkoutRequest) => Promise<WorkoutSummaryResponse>;
  getSession: (date: string, day: string) => Promise<HistorySession>;
  today: () => string;
}

const DEFAULT_DEPS: SaveDeps = { complete: api.completeWorkoutNew, getSession: api.getHistorySession, today: serverDate };

/** Save; on failure, "on-sheet" if every logged exercise is already in that day's session, else the save's own error. */
export async function saveWorkout(data: CompleteWorkoutRequest, deps: SaveDeps = DEFAULT_DEPS): Promise<SaveResult> {
  const date = data.date ?? deps.today();
  try {
    return { kind: "saved", summary: await deps.complete(data) };
  } catch (err) {
    let session: HistorySession;
    try {
      session = await deps.getSession(date, data.day);
    } catch {
      throw err;
    }
    const there = new Set(session.exercises.map((e) => e.exercise));
    if (loggedNames(data.exercises).every((n) => there.has(n))) return { kind: "on-sheet" };
    throw err;
  }
}
