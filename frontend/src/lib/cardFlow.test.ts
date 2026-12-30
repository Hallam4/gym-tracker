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
