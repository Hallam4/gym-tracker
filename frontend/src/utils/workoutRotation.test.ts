import { describe, expect, it } from "vitest";
import { getNextWorkoutType } from "./workoutRotation";

const s = (date: string, day: string) => ({ date, day });
const TODAY = "2026-12-30";

describe("Next up: the workout that has waited longest", () => {
  it("picks the one done longest ago, with the days since", () => {
    // newest first, as /api/history/sessions returns them
    const sessions = [s("2026-12-28", "Upper 1"), s("2026-12-20", "Lower 1"), s("2026-12-18", "Upper 2"), s("2026-03-19", "Lower 2")];
    expect(getNextWorkoutType(sessions, TODAY)).toMatchObject({ code: "L2", daysSince: 286 });
  });

  it("a workout never done comes first", () => {
    const sessions = [s("2026-12-28", "Upper 1"), s("2026-12-20", "Lower 1"), s("2026-12-18", "Upper 2")];
    expect(getNextWorkoutType(sessions, TODAY)).toMatchObject({ code: "L2", daysSince: null });
  });

  it("Arms never counts", () => {
    const sessions = [s("2026-12-29", "Arms"), s("2026-12-28", "Upper 1"), s("2026-12-27", "Lower 1"), s("2026-12-26", "Upper 2"), s("2026-12-25", "Lower 2")];
    expect(getNextWorkoutType(sessions, TODAY)?.code).toBe("L2");
  });

  it("no history: U1", () => {
    expect(getNextWorkoutType([], TODAY)).toMatchObject({ code: "U1", daysSince: null });
  });

  it("ties go in rotation order", () => {
    const sessions = [s("2026-12-28", "Upper 1"), s("2026-12-20", "Lower 1"), s("2026-12-20", "Upper 2"), s("2026-12-20", "Lower 2")];
    expect(getNextWorkoutType(sessions, TODAY)?.code).toBe("L1");
  });
});
