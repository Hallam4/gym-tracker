import { describe, expect, it } from "vitest";
import { groupProgress, nextOpenGroup } from "./cardFlow";

describe("which exercise is open", () => {
  const groups = [{ groupId: 0, size: 1 }, { groupId: 1, size: 2 }, { groupId: 2, size: 1 }];
  it("totals each group from its cards (keys are groupId-index)", () => {
    const p = new Map([["0-0", { done: 3, total: 3 }], ["1-0", { done: 4, total: 4 }], ["1-1", { done: 2, total: 4 }], ["2-0", { done: 0, total: 3 }]]);
    expect(groupProgress(groups, p)).toEqual([
      { groupId: 0, done: 3, total: 3, known: true },
      { groupId: 1, done: 6, total: 8, known: true },
      { groupId: 2, done: 0, total: 3, known: true },
    ]);
  });
  it("the first group with required sets left; skipped groups (0 of 0) count as done", () => {
    expect(nextOpenGroup([{ groupId: 0, done: 0, total: 0, known: true }, { groupId: 1, done: 1, total: 8, known: true }])).toBe(1);
    expect(nextOpenGroup([{ groupId: 0, done: 3, total: 3, known: true }])).toBeNull();
  });
  it("waits until every card has reported", () => {
    const p = new Map([["0-0", { done: 0, total: 3 }]]);
    expect(groupProgress(groups, p)[1].known).toBe(false);
  });
  it("after a given group, the next unfinished one", () => {
    const gp = [{ groupId: 0, done: 3, total: 3, known: true }, { groupId: 1, done: 0, total: 8, known: true }, { groupId: 2, done: 0, total: 3, known: true }];
    expect(nextOpenGroup(gp, 1)).toBe(2);
    expect(nextOpenGroup(gp, 2)).toBe(1); // wraps to an earlier unfinished one
  });
});

import { flowStep } from "./cardFlow";

describe("flowStep: opening and folding as he logs", () => {
  const g = (groupId: number, done: number, total: number) => ({ groupId, done, total, known: true });
  it("opens the first unfinished exercise when the workout loads", () => {
    const r = flowStep(null, "U1-0", [g(0, 0, 3), g(1, 0, 4)]);
    expect(r).toMatchObject({ reset: true, open: [0], close: [] });
  });
  it("finishing one opens the next but keeps it open, so its last set can still be fixed", () => {
    let r = flowStep(null, "U1-0", [g(0, 2, 3), g(1, 0, 4)]);
    r = flowStep(r.state, "U1-0", [g(0, 3, 3), g(1, 0, 4)]);
    expect(r).toMatchObject({ reset: false, open: [1], close: [] });
  });
  it("it folds once a set is logged on the next one", () => {
    let r = flowStep(null, "U1-0", [g(0, 2, 3), g(1, 0, 4)]);
    r = flowStep(r.state, "U1-0", [g(0, 3, 3), g(1, 0, 4)]);
    r = flowStep(r.state, "U1-0", [g(0, 3, 3), g(1, 1, 4)]);
    expect(r).toMatchObject({ open: [], close: [0] });
  });
  it("an optional extra set on the finished one doesn't fold it", () => {
    let r = flowStep(null, "U1-0", [g(0, 2, 3), g(1, 0, 4)]);
    r = flowStep(r.state, "U1-0", [g(0, 3, 3), g(1, 0, 4)]);
    r = flowStep(r.state, "U1-0", [g(0, 4, 3), g(1, 0, 4)]);
    expect(r).toMatchObject({ open: [], close: [] });
  });
  it("waits while any card hasn't reported", () => {
    const r = flowStep(null, "U1-0", [g(0, 0, 3), { groupId: 1, done: 0, total: 0, known: false }]);
    expect(r).toMatchObject({ state: null, open: [], close: [], reset: false });
  });
  it("a new workout or a reset starts over", () => {
    const r1 = flowStep(null, "U1-0", [g(0, 3, 3), g(1, 0, 4)]);
    const r2 = flowStep(r1.state, "U1-1", [g(0, 0, 3), g(1, 0, 4)]);
    expect(r2).toMatchObject({ reset: true, open: [0] });
  });
});

describe("skipping", () => {
  const g = (groupId: number, done: number, total: number) => ({ groupId, done, total, known: true });
  it("a skipped exercise folds at once (nothing to fix on it) and the next opens", () => {
    let r = flowStep(null, "U1-0", [g(0, 0, 3), g(1, 0, 4)]);
    r = flowStep(r.state, "U1-0", [g(0, 0, 0), g(1, 0, 4)]);
    expect(r).toMatchObject({ open: [1], close: [0] });
  });
});
