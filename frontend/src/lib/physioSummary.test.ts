import { describe, it, expect } from "vitest";
import {
  rangeFor, isRehabSessionDay, sessionsThisWeek, buildPhysioSummary, weightText, effortText,
} from "./physioSummary";
import type { PrehabSetRow } from "../api/gym";
import type { LogEntry } from "./prehabSession";

const row = (o: Partial<PrehabSetRow>): PrehabSetRow => ({
  date: "2026-12-14", exercise_id: "sr-prone-ha", exercise: "Prone Horizontal Abduction", side: "", set: 1,
  reps: 10, seconds: null, weight: "2.5", unit: "kg", effort: "", saved_at: "2026-12-14T10:00:00", ...o,
});
const leg = (date: string, o: Partial<LogEntry> = {}): LogEntry => ({
  date, done: 0, total: 0, sections: {} as LogEntry["sections"], ...o,
});
const rehabLeg = (date: string, done: number, weights: Record<string, string> = {}, notes?: string): LogEntry =>
  leg(date, { notes, detail: { shoulderrehab: { done, total: 7 }, weights } });

describe("ranges", () => {
  it("gives the four presets", () => {
    const t = "2026-12-17";
    expect(rangeFor("2w", t)).toEqual({ from: "2026-12-04", to: t });
    expect(rangeFor("4w", t)).toEqual({ from: "2026-11-20", to: t });
    expect(rangeFor("since-programme", t)).toEqual({ from: "2026-08-12", to: t });
    expect(rangeFor("custom", t, "2026-10-01")).toEqual({ from: "2026-10-01", to: t });
  });
});

describe("session rule", () => {
  it("counts set rows only, legacy done, legacy weight, and not a 0/7 row", () => {
    expect(isRehabSessionDay("2026-12-14", [row({})])).toBe(true);
    expect(isRehabSessionDay("2026-12-14", [row({ exercise_id: "back-ext-progression.L2" })])).toBe(false);
    expect(isRehabSessionDay("2026-12-16", [], rehabLeg("2026-12-16", 2))).toBe(true);
    expect(isRehabSessionDay("2026-12-16", [], rehabLeg("2026-12-16", 0, { "sr-prone-ha": "1" }))).toBe(true);
    expect(isRehabSessionDay("2026-12-15", [], rehabLeg("2026-12-15", 0))).toBe(false);
  });
});

describe("a date with set rows", () => {
  it("takes its session from the set rows only", () => {
    const s = buildPhysioSummary([row({})], [rehabLeg("2026-12-14", 7, { "sr-prone-l": "5" })], "2026-12-01", "2026-12-17");
    expect(s.sessions).toEqual([{ date: "2026-12-14", completed: 0, legacy: false }]);
  });
  it("still shows the daily row's weight for an Adham exercise with no set rows that day (changeover day)", () => {
    // 17 Dec: the older app saved prone-ha 1 kg and supine 3 kg; the new app then logged Scaption sets.
    const rows = [1, 2, 3].map((set) => row({ date: "2026-12-17", exercise_id: "sr-scaption", side: "R", set }));
    const s = buildPhysioSummary(rows, [rehabLeg("2026-12-17", 1, { "sr-prone-ha": "1", "sr-supine-rotation": "3", "sr-scaption": "2" })], "2026-12-01", "2026-12-17");
    const lines = (id: string) => s.rehab.find((b) => b.id === id)!.lines;
    expect(lines("sr-prone-ha")).toEqual([{ date: "2026-12-17", legacy: true, sides: [{ side: "", weightText: "1 kg", amounts: [] }], effort: "" }]);
    expect(lines("sr-supine-rotation").map((l) => [l.legacy, l.sides[0].weightText])).toEqual([[true, "3 kg"]]);
    // Scaption has set rows that day: only those, no old-style line
    expect(lines("sr-scaption").map((l) => l.legacy)).toEqual([false]);
    expect(lines("sr-prone-l")).toEqual([]);
    expect(s.sessions).toEqual([{ date: "2026-12-17", completed: 1, legacy: false }]);
  });
  it("completed counts exercises with every prescribed set on the counted side", () => {
    const rows = [1, 2, 3].map((set) => row({ set })).concat(
      [1, 2, 3].map((set) => row({ exercise_id: "sr-scaption", side: "L", set })),
      [1, 2, 3].map((set) => row({ exercise_id: "sr-supine-rotation", side: "R", set })),
      [1, 2].map((set) => row({ exercise_id: "sr-prone-t", set })),
    );
    const s = buildPhysioSummary(rows, [], "2026-12-01", "2026-12-17");
    expect(s.sessions[0].completed).toBe(2); // prone-ha, supine-rotation (R)
  });
});

describe("legacy lines say reps not recorded and show only the saved weight", () => {
  it("builds one legacy line per weighted exercise", () => {
    const s = buildPhysioSummary([], [
      rehabLeg("2026-12-16", 2, { "sr-supine-rotation": "2", "sr-banded-ir-90": "3" }),
      rehabLeg("2026-12-15", 0),
    ], "2026-12-01", "2026-12-17");
    expect(s.sessions).toEqual([{ date: "2026-12-16", completed: 2, legacy: true }]);
    expect(s.rehab.find((b) => b.id === "sr-supine-rotation")!.lines).toEqual([
      { date: "2026-12-16", legacy: true, sides: [{ side: "", weightText: "2 kg", amounts: [] }], effort: "" },
    ]);
    expect(s.rehab.find((b) => b.id === "sr-banded-ir-90")!.lines[0].sides[0].weightText).toBe("3 band steps");
    expect(s.rehab.map((b) => b.name)[0]).toBe("Prone Horizontal Abduction");
  });
});

describe("weight text", () => {
  it("same, mixed, band, bodyweight", () => {
    expect(weightText(["2.5", "2.5", "2.5"], "kg")).toBe("2.5 kg");
    expect(weightText(["2.5", "2.5", "2.0"], "kg")).toBe("2.5 2.5 2.0 kg");
    expect(weightText(["3", "3"], "band steps")).toBe("3 band steps");
    expect(weightText(["", ""], "")).toBe("");
  });
  it("a blank weight shows as - and the text goes per set", () => {
    expect(weightText(["2.5", "", "2.5"], "kg")).toBe("2.5 - 2.5 kg");
    expect(weightText(["", "", ""], "kg")).toBe("- - - kg");
  });
  it("a set with no weight or amount keeps its place in the line", () => {
    const rows = [
      row({ set: 1 }),
      row({ set: 2, weight: "", reps: null }),
      row({ set: 3, reps: 8 }),
    ];
    const l = buildPhysioSummary(rows, [], "2026-12-01", "2026-12-17").rehab.find((b) => b.id === "sr-prone-ha")!.lines[0];
    expect(l.sides).toEqual([{ side: "", weightText: "2.5 - 2.5 kg", amounts: ["10", "-", "8"] }]);
  });
  it("a loaded set ticked with no weight says so", () => {
    const rows = [1, 2].map((set) => row({ set, weight: "" }));
    const l = buildPhysioSummary(rows, [], "2026-12-01", "2026-12-17").rehab.find((b) => b.id === "sr-prone-ha")!.lines[0];
    expect(l.sides[0]).toEqual({ side: "", weightText: "- - kg", amounts: ["10", "10"] });
  });
  it("a tick-only exercise has no amounts, a bodyweight hold no weight", () => {
    const rows = [
      row({ exercise_id: "shoulder-rotation-assessment.L1", exercise: "Rotation check", reps: null, seconds: null, weight: "", unit: "" }),
      row({ exercise_id: "deep-squat-hold", exercise: "Deep Squat Hold", reps: null, seconds: 60, weight: "", unit: "", set: 1 }),
      row({ exercise_id: "deep-squat-hold", exercise: "Deep Squat Hold", reps: null, seconds: null, weight: "", unit: "", set: 2 }),
    ];
    const o = buildPhysioSummary(rows, [], "2026-12-01", "2026-12-17").other;
    expect(o.find((b) => b.id === "shoulder-rotation-assessment.L1")!.lines[0].sides).toEqual([{ side: "", weightText: "", amounts: [] }]);
    expect(o.find((b) => b.id === "deep-squat-hold")!.lines[0].sides).toEqual([{ side: "", weightText: "", amounts: ["60s", "-"] }]);
  });
  it("effort wording", () => {
    expect([effortText("easy"), effortText("right"), effortText("hard"), effortText("")]).toEqual(["easy", "about right", "too hard", ""]);
  });
  it("builds logged lines with sides, amounts and effort", () => {
    const rows = [
      row({ exercise_id: "sr-scaption", side: "R", set: 1, effort: "right" }),
      row({ exercise_id: "sr-scaption", side: "R", set: 2, effort: "right", weight: "2.5" }),
      row({ exercise_id: "sr-scaption", side: "L", set: 1, effort: "right", reps: 8, weight: "2.0" }),
    ];
    const l = buildPhysioSummary(rows, [], "2026-12-01", "2026-12-17").rehab.find((b) => b.id === "sr-scaption")!.lines[0];
    expect(l).toEqual({ date: "2026-12-14", legacy: false, effort: "about right", sides: [
      { side: "R", weightText: "2.5 kg", amounts: ["10", "10"] },
      { side: "L", weightText: "2.0 kg", amounts: ["8"] },
    ] });
  });
});

describe("per week", () => {
  it("6 sessions over 28 days is 1.5", () => {
    const rows = ["01", "03", "05", "08", "10", "12"].map((d) => row({ date: `2026-12-${d}` }));
    expect(buildPhysioSummary(rows, [], "2026-11-20", "2026-12-17").perWeek).toBe(1.5);
  });
  it("1 session over 3 days is 1", () => {
    expect(buildPhysioSummary([row({})], [], "2026-12-13", "2026-12-15").perWeek).toBe(1);
  });
});

describe("other prehab appears only if logged in range", () => {
  it("groups by exercise_id, named from the newest row, in order of appearance", () => {
    const rows = [
      row({ date: "2026-12-10", exercise_id: "back-ext-progression.L2", exercise: "Old name", seconds: 60, reps: null, weight: "", unit: "" }),
      row({ date: "2026-12-12", exercise_id: "back-ext-progression.L2", exercise: "Single-Leg Isometric Hold", seconds: 45, reps: null, weight: "", unit: "", side: "R" }),
      row({ date: "2026-11-01", exercise_id: "pull-ladder.L1", exercise: "Dead hang" }),
    ];
    const o = buildPhysioSummary(rows, [], "2026-12-01", "2026-12-17").other;
    expect(o.map((b) => [b.id, b.name])).toEqual([["back-ext-progression.L2", "Single-Leg Isometric Hold"]]);
    expect(o[0].lines.map((l) => l.date)).toEqual(["2026-12-12", "2026-12-10"]);
    expect(o[0].lines[0].sides[0]).toEqual({ side: "R", weightText: "", amounts: ["45s"] });
  });
});

describe("notes come from daily rows in range", () => {
  it("lists non-empty notes in range, newest first", () => {
    const s = buildPhysioSummary([], [
      leg("2026-12-12", { notes: "shoulder clicky" }), leg("2026-12-13", { notes: "  " }),
      leg("2026-11-01", { notes: "too old" }), leg("2026-12-15", { notes: "ok" }),
    ], "2026-12-01", "2026-12-17");
    expect(s.notes).toEqual([{ date: "2026-12-15", text: "ok" }, { date: "2026-12-12", text: "shoulder clicky" }]);
  });
});

describe("sessionsThisWeek counts Monday to Sunday", () => {
  it("counts the week of Thu 17 Dec (Mon 14 to Sun 20)", () => {
    const rows = [row({ date: "2026-12-13" }), row({ date: "2026-12-14" }), row({ date: "2026-12-14", set: 2 })];
    const legacy = [rehabLeg("2026-12-16", 2), rehabLeg("2026-12-15", 0), rehabLeg("2026-12-14", 5)];
    expect(sessionsThisWeek("2026-12-17", rows, legacy)).toBe(2);
  });
});
