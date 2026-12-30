import { describe, expect, it, vi } from "vitest";
import type { CompletedExercise, HistorySession, WorkoutSummaryResponse } from "../api/gym";
import { loggedNames, saveWorkout } from "./workoutSave";

const ex = (name: string, set_results: string[]): CompletedExercise => ({
  name, weight: "45", sets: "3", reps: "8", target: "8", set_results, rest_times: [], notes: "",
});
const data = { day: "U1", is_deload: false, exercises: [ex("Seated OHP", ["5", "5", ""]), ex("Bench", ["10"]), ex("Curl", ["", ""])] };
const summary = { status: "ok" } as unknown as WorkoutSummaryResponse;
const onSheet = (...names: string[]) => ({ date: "2026-12-29", day: "U1", exercises: names.map((exercise) => ({ exercise })) }) as unknown as HistorySession;

describe("loggedNames", () => {
  it("only exercises with a logged set, as the server saves them", () => {
    expect(loggedNames(data.exercises)).toEqual(["Seated OHP", "Bench"]);
  });
});

describe("saveWorkout", () => {
  it("a normal save returns the summary", async () => {
    const r = await saveWorkout(data, { complete: async () => summary, getSession: vi.fn(), today: () => "2026-12-29" });
    expect(r).toEqual({ kind: "saved", summary });
  });

  it("a failed reply whose workout did reach the sheet counts as saved", async () => {
    const getSession = vi.fn(async () => onSheet("Seated OHP", "Bench", "Squat"));
    const r = await saveWorkout(data, { complete: async () => { throw new Error("timeout"); }, getSession, today: () => "2026-12-29" });
    expect(r).toEqual({ kind: "on-sheet" });
    expect(getSession).toHaveBeenCalledWith("2026-12-29", "U1");
  });

  it("still fails when any logged exercise is missing from the sheet", async () => {
    const err = new Error("timeout");
    await expect(saveWorkout(data, { complete: async () => { throw err; }, getSession: async () => onSheet("Seated OHP"), today: () => "2026-12-29" }))
      .rejects.toBe(err);
  });

  it("still fails, with the save's own error, when the sheet can't be checked", async () => {
    const err = new Error("API error: 500");
    await expect(saveWorkout(data, { complete: async () => { throw err; }, getSession: async () => { throw new Error("API error: 404"); }, today: () => "2026-12-29" }))
      .rejects.toBe(err);
  });

  it("checks the workout's own date when the phone sent one", async () => {
    const getSession = vi.fn(async () => onSheet("Seated OHP", "Bench"));
    await saveWorkout({ ...data, date: "2026-12-29" }, { complete: async () => { throw new Error("timeout"); }, getSession, today: () => "2026-12-30" });
    expect(getSession).toHaveBeenCalledWith("2026-12-29", "U1");
  });

  it("checks the date the save was sent on, not the date it failed on", async () => {
    let day = "2026-12-29";
    const getSession = vi.fn(async () => onSheet("Seated OHP", "Bench"));
    await saveWorkout(data, { complete: async () => { day = "2026-12-30"; throw new Error("timeout"); }, getSession, today: () => day });
    expect(getSession).toHaveBeenCalledWith("2026-12-29", "U1");
  });
});
