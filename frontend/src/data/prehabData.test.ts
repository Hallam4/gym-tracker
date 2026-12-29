import { describe, it, expect } from "vitest";
import { PREHAB_SECTIONS, measureOf } from "./prehabData";
import { activeExercise } from "../lib/prehabSession";

describe("prehabData", () => {
  it("has shoulderrehab first, then the daily trio, then non-daily assessment", () => {
    expect(PREHAB_SECTIONS.map((s) => s.id)).toEqual([
      "shoulderrehab", "shoulders", "lowerback", "proprioception", "assessment",
    ]);
    expect(PREHAB_SECTIONS.filter((s) => s.daily !== false).map((s) => s.id)).toEqual([
      "shoulders", "lowerback", "proprioception",
    ]);
    expect(PREHAB_SECTIONS.find((s) => s.id === "shoulderrehab")!.daily).toBe(false);
    expect(PREHAB_SECTIONS.find((s) => s.id === "assessment")!.daily).toBe(false);
  });

  it("has 7 daily exercises (15 including shoulder-rehab + assessment)", () => {
    const daily = PREHAB_SECTIONS.filter((s) => s.daily !== false).reduce((n, s) => n + s.exercises.length, 0);
    const all = PREHAB_SECTIONS.reduce((n, s) => n + s.exercises.length, 0);
    expect(daily).toBe(7);
    expect(all).toBe(15);
  });

  it("has unique exercise ids", () => {
    const ids = PREHAB_SECTIONS.flatMap((s) => s.exercises.map((e) => e.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every exercise has a valid kind and sets >= 1", () => {
    for (const s of PREHAB_SECTIONS) {
      for (const e of s.exercises) {
        expect(["loaded", "hold", "reps"]).toContain(e.kind);
        expect(e.sets).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("lower back still has 4 exercises incl. the 5-level back-extension progression", () => {
    const lb = PREHAB_SECTIONS.find((s) => s.id === "lowerback")!;
    expect(lb.exercises).toHaveLength(4);
    expect(lb.exercises[0].id).toBe("back-ext-progression");
    expect(lb.exercises[0].levels!.map((l) => l.level)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("shoulders section (own additions only)", () => {
  const sh = PREHAB_SECTIONS.find((s) => s.id === "shoulders")!;
  it("holds only the Pack and Pull ladders", () => {
    expect(sh.exercises.map((e) => e.id)).toEqual(["closed-chain-progression", "pull-ladder"]);
  });
  it("pack and pull are still 3-level progressions", () => {
    for (const id of ["closed-chain-progression", "pull-ladder"]) {
      const prog = sh.exercises.find((e) => e.id === id)!;
      expect(prog.levels!.map((l) => l.level)).toEqual([1, 2, 3]);
    }
  });
});

describe("shoulderrehab section (Adham's prescription)", () => {
  const sr = PREHAB_SECTIONS.find((s) => s.id === "shoulderrehab")!;
  it("has the 7 prescribed exercises in order", () => {
    expect(sr.exercises.map((e) => e.id)).toEqual([
      "sr-prone-ha", "sr-prone-l", "sr-prone-t", "sr-supine-rotation",
      "sr-side-lying-er", "sr-scaption", "sr-banded-ir-90",
    ]);
  });
  it("all 7 are loaded, 3 sets, with a positive weight step", () => {
    for (const e of sr.exercises) {
      expect(e.kind).toBe("loaded");
      expect(e.sets).toBe(3);
      expect(e.weightStep ?? 0).toBeGreaterThan(0);
      expect(e.levels).toBeUndefined();
    }
  });
  it("dumbbell and ball exercises step 1 kg; banded IR counts steps from the anchor", () => {
    // User, 29 Dec: not 2.5 kg steps; everything logged since November is a whole kilo (1-4 kg).
    const byId = Object.fromEntries(sr.exercises.map((e) => [e.id, e]));
    for (const id of ["sr-prone-ha", "sr-prone-l", "sr-prone-t", "sr-supine-rotation", "sr-side-lying-er", "sr-scaption"]) {
      expect(byId[id].weightStep).toBe(1);
      expect(byId[id].unit ?? "kg").toBe("kg");
    }
    expect(byId["sr-banded-ir-90"].unit).toBe("steps");
    expect(byId["sr-banded-ir-90"].weightStep).toBe(1);
  });
});

describe("load labels", () => {
  it("the outer-hip drop set is an ankle weight, not a weight in the hand", () => {
    const hip = PREHAB_SECTIONS.flatMap((s) => s.exercises).find((e) => e.id === "outer-hip-drop-set")!;
    expect(hip.loadLabel).toBe("kg on ankle");
  });
});

describe("sides, measure, target and group", () => {
  const all = PREHAB_SECTIONS.flatMap((s) => s.exercises);
  const byId = Object.fromEntries(all.map((e) => [e.id, e]));
  const adham = ["sr-prone-ha", "sr-prone-l", "sr-prone-t", "sr-supine-rotation", "sr-side-lying-er", "sr-scaption", "sr-banded-ir-90"];

  it("Adham's 4-7 are per side, 1-3 are not", () => {
    for (const id of adham.slice(0, 3)) expect(byId[id].perSide ?? false).toBe(false);
    for (const id of adham.slice(3)) expect(byId[id].perSide).toBe(true);
  });
  it("Adham's exercises are 3 x 10 reps", () => {
    expect(adham).toHaveLength(7);
    for (const id of adham) {
      expect(byId[id].sets).toBe(3);
      expect(measureOf(byId[id])).toBe("reps");
      expect(byId[id].target).toBe(10);
    }
  });
  it("lower-body and proprioception targets", () => {
    expect(byId["outer-hip-drop-set"]).toMatchObject({ perSide: true, measure: "seconds", target: 90 });
    expect(byId["split-squat-hold"]).toMatchObject({ perSide: true, measure: "seconds", target: 60 });
    expect(byId["deep-squat-hold"].perSide ?? false).toBe(false);
    expect(byId["deep-squat-hold"]).toMatchObject({ measure: "seconds", target: 60 });
    expect(byId["single-leg-stand"]).toMatchObject({ perSide: true, measure: "seconds", target: 30 });
  });
  it("only shoulderrehab is in the main group", () => {
    for (const s of PREHAB_SECTIONS) expect(s.group).toBe(s.id === "shoulderrehab" ? "main" : "other");
  });
  it("back-extension L2 and L4 are per side", () => {
    const def = byId["back-ext-progression"];
    const flags = [1, 2, 3, 4, 5].map((l) => activeExercise(def, l).perSide ?? false);
    expect(flags).toEqual([false, true, false, true, false]);
    expect([1, 2, 3, 4, 5].map((l) => measureOf(activeExercise(def, l)))).toEqual(["seconds", "seconds", "reps", "reps", "reps"]);
    for (const l of [1, 2, 3, 4, 5]) expect(activeExercise(def, l).target).toBeUndefined();
  });
  it("measureOf defaults hold to seconds", () => {
    expect(measureOf({ kind: "hold" })).toBe("seconds");
    expect(measureOf({ kind: "reps" })).toBe("reps");
    expect(measureOf({ kind: "loaded" })).toBe("reps");
    expect(measureOf({ kind: "hold", measure: "reps" })).toBe("reps");
  });
  it("the rotation check is tick only", () => {
    const def = byId["shoulder-rotation-assessment"];
    expect(def.levels).toHaveLength(3);
    for (let l = 1; l <= 3; l++) expect(measureOf(activeExercise(def, l))).toBe("none");
  });
});
