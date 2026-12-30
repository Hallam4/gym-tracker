import { describe, expect, it } from "vitest";
import type { ExerciseDay, RowView } from "./prehabLog";
import { carryLoad } from "./prehabLog";

const row = (key: string): RowView => ({ key, side: key[0] as RowView["side"], set: Number(key.split(":")[1]), last: "-", weight: "2", amount: "10", done: false });
const ROWS = ["R:1", "R:2", "R:3", "L:1", "L:2", "L:3"].map(row);

describe("a load change carries to the later sets not yet logged or set", () => {
  it("copies to every later untouched set, both sides", () => {
    const next = carryLoad(undefined, ROWS, "R:1", "3");
    expect(Object.fromEntries(Object.entries(next.sets).map(([k, v]) => [k, v.weight]))).toEqual({
      "R:1": "3", "R:2": "3", "R:3": "3", "L:1": "3", "L:2": "3", "L:3": "3",
    });
  });
  it("leaves earlier sets, logged sets, and sets with their own load alone", () => {
    const cur: ExerciseDay = { sets: {
      "R:1": { done: true, amount: "10", weight: "2", frozen: true },
      "R:3": { done: false, amount: "", weight: "2.5" },
      "L:1": { done: true, amount: "10", weight: "2", frozen: true },
    } };
    const next = carryLoad(cur, ROWS, "R:2", "3");
    expect(next.sets["R:1"].weight).toBe("2");     // earlier and logged
    expect(next.sets["R:2"].weight).toBe("3");
    expect(next.sets["R:3"].weight).toBe("2.5");   // its own load
    expect(next.sets["L:1"].weight).toBe("2");     // logged
    expect(next.sets["L:2"].weight).toBe("3");
    expect(next.sets["L:3"].weight).toBe("3");
    expect(next.sets["L:2"].done).toBe(false);     // copying never ticks a set
  });
  it("keeps the exercise's effort and typed amounts", () => {
    const cur: ExerciseDay = { effort: "right", sets: { "R:2": { done: false, amount: "8", weight: "" } } };
    const next = carryLoad(cur, ROWS, "R:1", "3");
    expect(next.effort).toBe("right");
    expect(next.sets["R:2"]).toEqual({ done: false, amount: "8", weight: "3" });
  });
});
