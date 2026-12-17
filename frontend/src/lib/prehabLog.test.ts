import { describe, it, expect } from "vitest";
import { PREHAB_SECTIONS, PrehabExercise } from "../data/prehabData";
import { activeExercise } from "./prehabSession";
import {
  localDateStr, ensureDay, logId, sidesOf, countedSide, lastSets, rowsFor, isLogDone,
  exercisePayload, tickSet, mainProgress, sectionDone, dayRowPayload, LogDay, ExerciseDay, LastSet,
} from "./prehabLog";
import type { PrehabSetRow } from "../api/gym";

const def = (id: string): PrehabExercise => {
  const d = PREHAB_SECTIONS.flatMap((s) => s.exercises).find((e) => e.id === id);
  if (!d) throw new Error(`no exercise ${id}`);
  return d;
};
const keys = (rows: { key: string }[]) => rows.map((r) => r.key);
const tick = (amount = "", weight = ""): { done: boolean; amount: string; weight: string } => ({ done: true, amount, weight });
const L = (weight: string, amount: string, date = "2026-12-10"): LastSet => ({ weight, amount, date });
const today = "2026-12-17";

describe("dates and days", () => {
  it("localDateStr uses the local date after midnight", () => {
    expect(localDateStr(new Date(2026, 5, 1, 0, 30))).toBe("2026-06-01");
  });
  it("ensureDay keeps today and starts fresh on a new day", () => {
    const d: LogDay = { date: today, exercises: {}, notes: "x" };
    expect(ensureDay(d, today)).toBe(d);
    expect(ensureDay(d, "2026-12-18")).toEqual({ date: "2026-12-18", exercises: {}, notes: "" });
  });
  it("ladder levels log under their own id", () => {
    expect(logId("back-ext-progression", 2)).toBe("back-ext-progression.L2");
    expect(logId("sr-scaption", null)).toBe("sr-scaption");
  });
});

describe("rowsFor", () => {
  it("gives Right then Left for sided exercises", () => {
    const rows = rowsFor(def("sr-side-lying-er"), "sr-side-lying-er", undefined, {}, {});
    expect(keys(rows)).toEqual(["R:1", "R:2", "R:3", "L:1", "L:2", "L:3"]);
    expect(keys(rowsFor(def("sr-prone-ha"), "sr-prone-ha", undefined, {}, {}))).toEqual([":1", ":2", ":3"]);
    expect(sidesOf(def("sr-prone-ha"))).toEqual([""]);
    expect(countedSide(def("sr-scaption"))).toBe("R");
  });

  it("weight prefill order", () => {
    const ex = def("sr-side-lying-er");
    const id = "sr-side-lying-er";
    const w = (day: ExerciseDay | undefined, last: Record<string, LastSet>, legacy = {}) =>
      rowsFor(ex, id, day, last, legacy).map((r) => r.weight);
    // 1. typed wins
    expect(w({ sets: { "R:1": { done: false, amount: "", weight: "5" } } }, { [`${id}|R:1`]: L("3", "10") })[0]).toBe("5");
    // 2. last time same side and set
    expect(w(undefined, { [`${id}|R:2`]: L("3", "10"), [`${id}|R:3`]: L("4", "10") }).slice(0, 3)).toEqual(["4", "3", "4"]);
    // 3. same side, highest set when this set was not done last time
    expect(w(undefined, { [`${id}|R:1`]: L("2", "10"), [`${id}|R:2`]: L("2.5", "10") })).toEqual(["2", "2.5", "2.5", "2.5", "2.5", "2.5"]);
    // 4. legacy load: R directly; L only via the set above
    const legacy = { [id]: { weight: "6", date: "2026-12-01" } };
    expect(w(undefined, {}, legacy)).toEqual(["6", "6", "6", "6", "6", "6"]);
    // 4b. exact entry with a blank weight falls through to the highest set with one
    expect(w(undefined, { [`${id}|R:1`]: L("", "10"), [`${id}|R:2`]: L("3", "10"), [`${id}|R:3`]: L("", "10") }).slice(0, 3)).toEqual(["3", "3", "3"]);
    // 5. set above, when nothing else exists (typed set 1 flows down)
    expect(w({ sets: { "L:1": { done: false, amount: "", weight: "7" } } }, {}).slice(3)).toEqual(["7", "7", "7"]);
    // 6. nothing
    expect(w(undefined, {})).toEqual(["", "", "", "", "", ""]);
  });

  it("legacy load is keyed by the plain id for ladder levels", () => {
    const d = def("back-ext-progression");
    const ex = activeExercise(d, 5);
    const rows = rowsFor(ex, logId(d.id, 5), undefined, {}, { [d.id]: { weight: "10", date: "2026-12-01" } });
    expect(rows.map((r) => r.weight)).toEqual(["10", "10", "10"]);
  });

  it("amount prefill is the target, typed wins", () => {
    const ex = def("sr-scaption");
    expect(rowsFor(ex, ex.id, undefined, {}, {})[0].amount).toBe("10");
    expect(rowsFor(ex, ex.id, { sets: { "R:1": { done: false, amount: "8", weight: "" } } }, {}, {})[0].amount).toBe("8");
  });

  it("Left set 1 takes the Right carry but the legacy load is R only", () => {
    const ex = def("sr-scaption");
    const rows = rowsFor(ex, ex.id, { sets: { "R:3": { done: false, amount: "", weight: "4" } } }, {}, { [ex.id]: { weight: "6", date: "2026-12-01" } });
    expect(rows.map((r) => r.weight)).toEqual(["4", "4", "4", "4", "4", "4"].map((v, i) => (i < 2 ? "6" : v)));
  });

  it("none-measure rows have no amount", () => {
    const d = def("shoulder-rotation-assessment");
    const ex = activeExercise(d, 1);
    expect(rowsFor(ex, logId(d.id, 1), undefined, {}, {})[0].amount).toBe("");
  });

  it("last column text", () => {
    const ex = def("sr-scaption");
    const r = (last: Record<string, LastSet>) => rowsFor(ex, ex.id, undefined, last, {})[0].last;
    expect(r({ "sr-scaption|R:1": L("2.5", "10") })).toBe("2.5 x 10");
    expect(r({})).toBe("-");
    // R:3 not done last time: last is "-" but the weight comes from the highest set done
    const rows = rowsFor(ex, ex.id, undefined, { "sr-scaption|R:2": L("3", "9") }, {});
    expect(rows[2].last).toBe("-");
    expect(rows[2].weight).toBe("3");
    expect(rows[1].last).toBe("3 x 9");
    const hold = def("split-squat-hold");
    expect(rowsFor(hold, hold.id, undefined, { [`${hold.id}|R:1`]: L("", "60") }, {})[0].last).toBe("60 s");
    expect(rowsFor(hold, hold.id, undefined, { [`${hold.id}|R:1`]: L("2.5", "60") }, {})[0].last).toBe("2.5 x 60 s");
  });
});

describe("lastSets", () => {
  const row = (date: string, set: number, weight: string, reps: number | null, seconds: number | null = null): PrehabSetRow => ({
    date, exercise_id: "e", exercise: "E", side: "R", set, reps, seconds, weight, unit: "kg", effort: "", saved_at: date,
  });
  it("takes the newest date before the given day", () => {
    const out = lastSets([row("2026-12-01", 1, "2", 10), row("2026-12-10", 1, "3", 8), row("2026-12-17", 1, "9", 9), row("2026-12-12", 2, "", null, 45)], today);
    expect(out["e|R:1"]).toEqual({ weight: "3", amount: "8", date: "2026-12-10" });
    expect(out["e|R:2"]).toEqual({ weight: "", amount: "45", date: "2026-12-12" });
  });
});

describe("done and payload", () => {
  const ex = def("sr-side-lying-er");
  const mk = (sets: ExerciseDay["sets"]): ExerciseDay => ({ sets });
  it("done counts the right side only", () => {
    const r = mk({ "R:1": tick(), "R:2": tick(), "R:3": tick() });
    expect(isLogDone(ex, rowsFor(ex, ex.id, r, {}, {}))).toBe(true);
    const l = mk({ "L:1": tick(), "L:2": tick(), "L:3": tick() });
    expect(isLogDone(ex, rowsFor(ex, ex.id, l, {}, {}))).toBe(false);
  });

  it("payload has ticked sets only, effective values", () => {
    const day = mk({ "R:1": tick(), "R:2": { done: false, amount: "7", weight: "4" } });
    const rows = rowsFor(ex, ex.id, day, { [`${ex.id}|R:1`]: L("2.5", "10") }, {});
    const p = exercisePayload(today, ex, ex.id, ex.name, day, rows);
    expect(p.sets).toEqual([{ side: "R", set: 1, reps: 10, seconds: null, weight: "2.5", unit: "kg" }]);
    expect(p).toMatchObject({ date: today, exercise_id: ex.id, exercise: ex.name, effort: "" });
  });

  it("payload keeps a blank weight blank", () => {
    const day = mk({ "R:1": tick("") });
    const x = { ...ex, target: undefined };
    const rows = rowsFor(x, x.id, day, {}, {});
    const s = exercisePayload(today, x, x.id, x.name, day, rows).sets[0];
    expect(s.weight).toBe("");
    expect(s.reps).toBeNull();
  });

  it("ticking freezes the shown values", () => {
    let day: ExerciseDay | undefined = mk({ "R:1": { done: false, amount: "", weight: "4" } });
    day = tickSet(day, rowsFor(ex, ex.id, day, {}, {}), "R:2"); // R:2 shows the set-above 4
    day = { ...day, sets: { ...day.sets, "R:1": { done: false, amount: "", weight: "6" } } };
    const rows = rowsFor(ex, ex.id, day, {}, {});
    expect(rows[1].weight).toBe("4");
    expect(exercisePayload(today, ex, ex.id, ex.name, day, rows).sets[0]).toMatchObject({ set: 2, weight: "4", reps: 10 });
  });

  it("unticking keeps the values but drops the set from the payload", () => {
    let day: ExerciseDay | undefined = mk({ "R:1": { done: false, amount: "", weight: "4" } });
    day = tickSet(day, rowsFor(ex, ex.id, day, {}, {}), "R:1");
    day = tickSet(day, rowsFor(ex, ex.id, day, {}, {}), "R:1");
    expect(day.sets["R:1"]).toEqual({ done: false, amount: "10", weight: "4", frozen: true });
    expect(exercisePayload(today, ex, ex.id, ex.name, day, rowsFor(ex, ex.id, day, {}, {})).sets).toEqual([]);
  });

  it("a blank tick stays blank when history arrives later", () => {
    const prone = def("sr-prone-ha");
    // Ticked before history loaded: nothing to prefill, so the row showed (and froze) a blank weight.
    const day = tickSet(undefined, rowsFor(prone, prone.id, undefined, {}, {}), ":1");
    expect(day.sets[":1"]).toEqual({ done: true, amount: "10", weight: "", frozen: true });
    // History arrives: last time and the old daily-row load both have a weight now.
    const last = { [`${prone.id}|:1`]: L("2.5", "8") };
    const legacy = { [prone.id]: { weight: "3", date: "2026-12-01" } };
    const rows = rowsFor(prone, prone.id, day, last, legacy);
    expect(rows[0]).toMatchObject({ done: true, weight: "", amount: "10" });
    expect(rows[1].weight).toBe("2.5"); // unticked rows still take the prefill
    expect(exercisePayload(today, prone, prone.id, prone.name, day, rows).sets).toEqual([
      { side: "", set: 1, reps: 10, seconds: null, weight: "", unit: "kg" },
    ]);
    // Typing on the frozen ticked row still stores what was typed.
    const typed: ExerciseDay = { ...day, sets: { ...day.sets, ":1": { ...day.sets[":1"], weight: "5" } } };
    expect(rowsFor(prone, prone.id, typed, last, legacy)[0].weight).toBe("5");
  });

  it("a frozen tick keeps its amount even if the target changes", () => {
    const pack = activeExercise(def("closed-chain-progression"), 1); // a build-to level: no target
    const id = logId("closed-chain-progression", 1);
    const day = tickSet(undefined, rowsFor(pack, id, undefined, {}, {}), ":1");
    expect(day.sets[":1"]).toMatchObject({ done: true, amount: "", frozen: true });
    expect(rowsFor({ ...pack, target: 30 }, id, day, {}, {})[0].amount).toBe("");
    const sr = def("sr-prone-ha");
    const d2 = tickSet(undefined, rowsFor(sr, sr.id, undefined, {}, {}), ":1");
    expect(rowsFor({ ...sr, target: 12 }, sr.id, d2, {}, {})[0].amount).toBe("10");
  });

  it("carries effort", () => {
    const day: ExerciseDay = { effort: "hard", sets: { "R:1": tick() } };
    expect(exercisePayload(today, ex, ex.id, ex.name, day, rowsFor(ex, ex.id, day, {}, {})).effort).toBe("hard");
  });

  it("payload unit mapping", () => {
    const ir = def("sr-banded-ir-90");
    const day = mk({ "R:1": tick("10", "2") });
    const p = exercisePayload(today, ir, ir.id, ir.name, day, rowsFor(ir, ir.id, day, {}, {}));
    expect(p.sets[0]).toMatchObject({ weight: "2", unit: "band steps" });
    const be = def("back-ext-progression");
    const lvl1 = activeExercise(be, 1);
    const id = logId(be.id, 1);
    const d2 = mk({ ":1": tick("30", "5") });
    const p2 = exercisePayload(today, lvl1, id, lvl1.name, d2, rowsFor(lvl1, id, d2, {}, {}));
    expect(p2.sets[0]).toMatchObject({ weight: "", unit: "", seconds: 30, reps: null });
  });

  it("none-measure payload is a tick only", () => {
    const d = def("shoulder-rotation-assessment");
    const a = activeExercise(d, 1);
    const id = logId(d.id, 1);
    const day = mk({ ":1": tick() });
    const s = exercisePayload(today, a, id, a.name, day, rowsFor(a, id, day, {}, {})).sets[0];
    expect(s).toMatchObject({ reps: null, seconds: null, weight: "", unit: "" });
  });
});

describe("progress", () => {
  const full = (id: string, sides: string[], n: number): [string, ExerciseDay] => {
    const sets: ExerciseDay["sets"] = {};
    for (const s of sides) for (let i = 1; i <= n; i++) sets[`${s}:${i}`] = tick();
    return [id, { sets }];
  };
  it("mainProgress is out of 7 and ignores other prehab", () => {
    const day: LogDay = {
      date: today, notes: "",
      exercises: Object.fromEntries([full("sr-prone-ha", [""], 3), full("sr-scaption", ["R"], 3), full("single-leg-stand", ["R"], 1)]),
    };
    expect(mainProgress(day, {}, {}, {})).toEqual({ done: 2, total: 7 });
    expect(sectionDone("proprioception", day, {}, {}, {})).toEqual({ done: 1, total: 1 });
  });

  it("dayRowPayload keeps the old columns and has no weights of its own", () => {
    const day: LogDay = { date: today, notes: "n", exercises: Object.fromEntries([full("sr-prone-ha", [""], 3)]) };
    const p = dayRowPayload(day, {}, {}, {});
    expect(Object.keys(p.sections).sort()).toEqual(["lowerback", "proprioception", "shoulders"]);
    expect(p).toMatchObject({ date: today, done: 1, total: 7, notes: "n" });
    expect(p.detail).toEqual({ shoulderrehab: { done: 1, total: 7 }, weights: {} });
  });

  it("dayRowPayload carries forward the weights passed in (the older app's, from today's daily row)", () => {
    const day: LogDay = { date: today, notes: "", exercises: Object.fromEntries([full("sr-prone-ha", [""], 3)]) };
    const old = { "sr-prone-ha": "1", "sr-supine-rotation": "3" };
    expect(dayRowPayload(day, {}, {}, {}, old).detail).toEqual({ shoulderrehab: { done: 1, total: 7 }, weights: old });
  });
});
