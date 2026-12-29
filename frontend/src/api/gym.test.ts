import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REQUEST_TIMEOUT_MS, WORKOUT_SAVE_TIMEOUT_MS, api } from "./gym";

// A connection that never answers: the request only ends if its signal aborts it.
const stalled = vi.fn((_url: string, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  }),
);

describe("a stalled request", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", stalled);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    stalled.mockClear();
  });

  it("is given 90 s", () => {
    expect(REQUEST_TIMEOUT_MS).toBe(90_000);
  });

  for (const [name, call] of [
    ["GET", () => api.getPrehabSets("2026-12-01")],
    ["POST", () => api.completePrehab({ date: "2026-12-17", done: 0, total: 7, sections: {}, notes: "" })],
    ["PUT", () => api.putPrehabSets({ date: "2026-12-17", exercise_id: "sr-prone-ha", exercise: "x", effort: "", sets: [] })],
  ] as const) {
    it(`${name} fails after the timeout, so the queue can retry`, async () => {
      let settled = false;
      const p = call().finally(() => { settled = true; });
      const failed = expect(p).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await failed;
      expect(stalled).toHaveBeenCalledTimes(1);
    });
  }

  it("a finished workout gets 3 minutes: a sleeping server can take over 90 s to wake and write it", async () => {
    expect(WORKOUT_SAVE_TIMEOUT_MS).toBe(180_000);
    let settled = false;
    const p = api.completeWorkoutNew({ day: "U1", exercises: [], is_deload: false }).finally(() => { settled = true; });
    const failed = expect(p).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(WORKOUT_SAVE_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await failed;
  });
});
