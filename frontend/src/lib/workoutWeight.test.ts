import { describe, expect, it } from "vitest";
import type { Exercise } from "../api/gym";
import { startingWeight } from "./workoutWeight";

const ex = (o: Partial<Exercise>): Exercise => ({
  name: "X", reps: "8-12", sets: "4", weight: "47.5", target: "10", set_results: [], rest_times: [], notes: "",
  notes_col: null, sheet_row: 1, superset_group: 0, ...o,
});

describe("the weight a card starts at (and the save sends, untouched)", () => {
  it("evolve with a suggestion starts at the suggestion", () => {
    // 29 Dec: French Press showed 40.0 but saved the sheet's 47.5
    expect(startingWeight(ex({ mode: "evolve", suggested_weight: "40.0", weight: "47.5" }))).toBe("40");
  });

  it("strength starts where he left off, not at a stale sheet weight", () => {
    // 29 Dec: U2 Bench showed 110 (sheet) though the last session was 80 x 3,3,3
    expect(startingWeight(ex({ mode: "strength", weight: "110", prev_weight: 80, suggested_weight: "82.5" }))).toBe("80");
  });

  it("after a deload week, strength starts at the last working weight, not the deload", () => {
    expect(startingWeight(ex({ mode: "strength", weight: "110", prev_weight: 56, working_weight: 80 }))).toBe("80");
  });

  it("back after time off, any mode starts at the lighter suggestion its tag shows", () => {
    expect(startingWeight(ex({ mode: "volume", weight: "40", suggested_weight: "32.5", reentry_percent: 80 }))).toBe("32.5");
    expect(startingWeight(ex({ mode: "strength", weight: "110", working_weight: 85, suggested_weight: "85.0", reentry_percent: 80 }))).toBe("85");
  });

  it("with no history it starts at the sheet weight", () => {
    expect(startingWeight(ex({ mode: "strength", weight: "45", prev_weight: null }))).toBe("45");
    expect(startingWeight(ex({ mode: "evolve", weight: "45", suggested_weight: null }))).toBe("45");
  });

  it("volume and AMRAP keep the sheet weight", () => {
    expect(startingWeight(ex({ mode: "volume", weight: "30", prev_weight: 25, suggested_weight: "27.5" }))).toBe("30");
    expect(startingWeight(ex({ mode: "amrap", weight: "95", prev_weight: 96 }))).toBe("95");
  });

  it("an empty mode is treated as evolve, as the card does", () => {
    expect(startingWeight(ex({ mode: "", suggested_weight: "50" }))).toBe("50");
  });

  it("drops a trailing kg so the card never shows 45kgkg", () => {
    expect(startingWeight(ex({ mode: "strength", weight: "117.5kg", prev_weight: null }))).toBe("117.5");
    expect(startingWeight(ex({ mode: "volume", weight: "85 KG" }))).toBe("85");
  });
});
