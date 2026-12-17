import { describe, it, expect } from "vitest";
import { PREHAB_SECTIONS } from "../data/prehabData";
import {
  clampLevel, activeExercise, weekStartMonday, LogEntry,
  sanitizeWeightDraft, commitWeight, stepWeight, lastLoads, unitWord, loadLabel,
} from "./prehabSession";

const srExercise = PREHAB_SECTIONS[0].exercises[0]; // sr-prone-ha from shoulderrehab, sets: 3
const backExt = PREHAB_SECTIONS[2].exercises[0]; // lowerback progression, id "back-ext-progression"

describe("prehabSession", () => {
  it("clampLevel bounds to [1, count]", () => {
    expect(clampLevel(0, 5)).toBe(1);
    expect(clampLevel(-3, 5)).toBe(1);
    expect(clampLevel(3, 5)).toBe(3);
    expect(clampLevel(9, 5)).toBe(5);
    expect(clampLevel(2, 0)).toBe(1);
    expect(clampLevel(NaN, 5)).toBe(1);       // corrupted persisted value
    expect(clampLevel(Infinity, 5)).toBe(1);
  });

  it("activeExercise resolves the active level's tracking fields", () => {
    expect(activeExercise(backExt, 1).kind).toBe("hold");
    expect(activeExercise(backExt, 1).sets).toBe(1);
    expect(activeExercise(backExt, 3).kind).toBe("reps");
    expect(activeExercise(backExt, 3).sets).toBe(3);
    expect(activeExercise(backExt, 5).kind).toBe("loaded");
    expect(activeExercise(backExt, 99).sets).toBe(backExt.levels![4].sets); // clamps to L5
    expect(activeExercise(backExt, 1)).not.toBe(backExt); // progression returns a distinct copy
  });

  it("activeExercise returns simple exercises unchanged", () => {
    expect(activeExercise(srExercise, 3)).toBe(srExercise);
  });

  it("pull ladder resolves its levels like other progressions", () => {
    const pull = PREHAB_SECTIONS[1].exercises.find((e) => e.id === "pull-ladder")!;
    expect(pull.levels).toHaveLength(3);
    expect(activeExercise(pull, 1).sets).toBe(3);
    expect(activeExercise(pull, 3).kind).toBe("reps");
    expect(activeExercise(pull, 99).sets).toBe(pull.levels![2].sets);
  });

  it("pack ladder resolves its levels like other progressions", () => {
    const pack = PREHAB_SECTIONS[1].exercises.find((e) => e.id === "closed-chain-progression")!;
    expect(pack.levels).toHaveLength(3);
    expect(activeExercise(pack, 1).kind).toBe("hold");
    expect(activeExercise(pack, 3).kind).toBe("reps");
    expect(activeExercise(pack, 99).sets).toBe(pack.levels![2].sets);
  });

});

describe("week start", () => {
  it("weekStartMonday returns the Monday of that week", () => {
    expect(weekStartMonday("2026-08-13")).toBe("2026-08-10"); // Thu → Mon 10 Aug
  });
});

describe("weight input rules", () => {
  it("reads a comma as a decimal point", () => expect(sanitizeWeightDraft("6,1")).toBe("6.1"));
  it("ignores characters that aren't part of a number", () => expect(sanitizeWeightDraft("6.1kg")).toBe("6.1"));
  it("keeps only the first decimal point", () => expect(sanitizeWeightDraft("6.1.2")).toBe("6.12"));
  it("keeps a half-typed value while typing", () => expect(sanitizeWeightDraft("6.")).toBe("6."));

  it("commits a normalised number", () => {
    expect(commitWeight("6.", "3.6")).toBe("6");
    expect(commitWeight("06.10", "")).toBe("6.1");
    expect(commitWeight("0", "3.6")).toBe("0");
  });
  it("reverts an empty or bare-point draft to the previous value", () => {
    expect(commitWeight("", "6.1")).toBe("6.1");
    expect(commitWeight(".", "6.1")).toBe("6.1");
  });

  it("steps without float drift and never below 0", () => {
    expect(stepWeight("3.6", 2.5)).toBe("6.1");
    expect(stepWeight("6.1", -2.5)).toBe("3.6");
    expect(stepWeight("0.1", 0.2)).toBe("0.3");
    expect(stepWeight("1", -2.5)).toBe("0");
    expect(stepWeight("", 2.5)).toBe("2.5");
  });
});

describe("last loads (prefill)", () => {
  const row = (date: string, weights: Record<string, string> | null): LogEntry => ({
    date, done: 0, total: 14,
    sections: { shoulders: { done: 0, total: 2 }, lowerback: { done: 0, total: 4 }, proprioception: { done: 0, total: 1 } } as LogEntry["sections"],
    detail: weights === null ? undefined : { weights },
  });
  const log = [
    row("2026-12-07", { "sr-scaption": "9" }),            // today, already saved
    row("2026-12-06", { "sr-scaption": "6.1" }),
    row("2026-12-01", { "sr-scaption": "3.6", "sr-prone-t": "1.25" }),
    row("2026-07-27", null),                                // pre-detail row
  ];

  it("takes the newest load before today, per exercise", () => {
    expect(lastLoads(log, "2026-12-07")).toEqual({
      "sr-scaption": { weight: "6.1", date: "2026-12-06" },
      "sr-prone-t": { weight: "1.25", date: "2026-12-01" },
    });
  });
  it("doesn't depend on the order of the log", () => {
    expect(lastLoads([...log].reverse(), "2026-12-07")).toEqual(lastLoads(log, "2026-12-07"));
  });
});

describe("load wording", () => {
  it("says 1 step, not 1 steps", () => {
    expect(unitWord("steps", "1")).toBe("step");
    expect(unitWord("steps", "0")).toBe("steps");
    expect(unitWord("steps", "2")).toBe("steps");
    expect(unitWord("kg", "1")).toBe("kg");
  });
  it("labels the box by what the load is", () => {
    expect(loadLabel("steps", "1")).toBe("step from anchor");
    expect(loadLabel("steps", "3")).toBe("steps from anchor");
    expect(loadLabel("kg", "2.5")).toBe("kg in hand");
    expect(loadLabel("kg", "1.5", "kg on ankle")).toBe("kg on ankle");
  });
});
