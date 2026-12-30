import { describe, expect, it } from "vitest";
import { KEEP_PAST_MIDNIGHT_MS, latestInProgress, readSession, sessionKey, workoutDate, writeSession } from "./sessionStore";

class MemStorage {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const state = (o = {}) => ({
  setResults: { Squat: [5, 5, null] }, weights: {}, notes: {}, setTimes: {}, timerSeconds: 100, timerRunning: true,
  sessionStartedAt: at(29, 23, 30), ...o,
});

describe("an unfinished workout on the phone", () => {
  it("survives midnight while he's still training (was wiped at 00:00 UTC)", () => {
    const s = new MemStorage();
    writeSession(s, "U1", state(), at(29, 23, 55));
    expect(readSession(s, "U1", at(30, 0, 20))?.setResults).toEqual({ Squat: [5, 5, null] });
  });

  it("survives a long gap on the same day (morning and afternoon halves)", () => {
    const s = new MemStorage();
    writeSession(s, "U1", state(), at(30, 7, 0));
    expect(readSession(s, "U1", at(30, 19, 30))).not.toBeNull();
  });

  it("is dropped once it's from an earlier day and untouched for over 6 hours", () => {
    const s = new MemStorage();
    writeSession(s, "U1", state(), at(29, 18, 0));
    expect(readSession(s, "U1", at(29, 18, 0) + KEEP_PAST_MIDNIGHT_MS + 60_000 + 6 * 3600_000)).toBeNull();
    expect(s.getItem(sessionKey("U1"))).toBeNull();
  });

  it("only a real change keeps it alive: the clock ticking or reopening the app doesn't", () => {
    const s = new MemStorage();
    writeSession(s, "U1", state(), at(29, 21, 0));                      // last set logged 21:00
    writeSession(s, "U1", state({ timerSeconds: 999 }), at(30, 0, 30));  // app reopened, clock ticking
    expect(readSession(s, "U1", at(30, 5, 0))).toBeNull();               // 8 h after the last real change
  });

  it("a new set does keep it alive", () => {
    const s = new MemStorage();
    writeSession(s, "U1", state(), at(29, 21, 0));
    writeSession(s, "U1", state({ setResults: { Squat: [5, 5, 5] } }), at(30, 0, 30));
    expect(readSession(s, "U1", at(30, 5, 0))).not.toBeNull();
  });

  it("a corrupted copy is dropped, not loaded", () => {
    const s = new MemStorage();
    s.setItem(sessionKey("U1"), JSON.stringify({ setResults: { Squat: "oops" }, weights: {}, notes: {}, setTimes: {}, timerSeconds: 0, updatedAt: at(30, 9) }));
    expect(readSession(s, "U1", at(30, 9, 1))).toBeNull();
    s.setItem(sessionKey("U1"), "{not json");
    expect(readSession(s, "U1", at(30, 9, 1))).toBeNull();
  });

  it("picks up a workout saved by the old app version (date in the key, UTC) and clears old keys", () => {
    const s = new MemStorage();
    const utcToday = new Date(at(30, 10)).toISOString().slice(0, 10);
    s.setItem(`gym-session-U1-${utcToday}`, JSON.stringify(state()));
    s.setItem("gym-session-U1-2026-12-01", JSON.stringify(state()));
    s.setItem("gym-session-L1-2026-12-01", JSON.stringify(state())); // another workout: left alone
    expect(readSession(s, "U1", at(30, 10))?.setResults).toEqual({ Squat: [5, 5, null] });
    expect([...s.m.keys()].filter((k) => k.startsWith("gym-session-U1-"))).toEqual([]);
    expect(s.getItem("gym-session-L1-2026-12-01")).not.toBeNull();
  });

  it("each workout type has its own slot", () => {
    const s = new MemStorage();
    writeSession(s, "U1", state(), at(30, 9));
    expect(readSession(s, "L1", at(30, 9, 5))).toBeNull();
  });
});

describe("workoutDate: the date a workout is saved under", () => {
  it("is the phone's date when the first set was logged", () => {
    expect(workoutDate(at(29, 23, 30), at(30, 0, 40))).toBe("2026-12-29");
  });
  it("is today when no set has been logged", () => {
    expect(workoutDate(null, at(30, 0, 40))).toBe("2026-12-30");
  });
});

describe("latestInProgress: the workout to reopen", () => {
  it("is the one with sets logged, changed most recently", () => {
    const s = new MemStorage();
    writeSession(s, "U1", state(), at(30, 9));
    writeSession(s, "L1", state(), at(30, 10));
    writeSession(s, "U2", state({ setResults: {} }), at(30, 11)); // opened, nothing logged
    expect(latestInProgress(s, ["U1", "L1", "U2", "L2", "Arm"], at(30, 12))).toBe("L1");
  });
  it("none when nothing is in progress or it's abandoned", () => {
    const s = new MemStorage();
    expect(latestInProgress(s, ["U1"], at(30, 12))).toBeNull();
    writeSession(s, "U1", state({ setResults: { Squat: [null, null] } }), at(30, 9));
    expect(latestInProgress(s, ["U1"], at(30, 12))).toBeNull();
    writeSession(s, "L1", state(), at(28, 9));
    expect(latestInProgress(s, ["L1"], at(30, 12))).toBeNull();
  });
});
