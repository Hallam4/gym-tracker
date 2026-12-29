import { describe, expect, it } from "vitest";
import { ensureDay, LogDay } from "./prehabLog";
import { emptyQueue, enqueue } from "./syncQueue";
import {
  PILL_AFTER_MS, WAKING_AFTER_MS, chipView, fmtDuration, fmtTime, oldestUnsentDate, pillVisible, receiptView,
  savedAtFor, setsTicked, trackPending,
} from "./saveFeedback";

const at = (h: number, m: number) => new Date(2026, 11, 29, h, m).getTime();
const T0 = at(18, 0);

const base = {
  status: "saved" as const, failures: 0, online: true, pendingSince: null, now: T0, savedAt: at(18, 42),
  retriedAt: null, inFlight: false, done: 7, total: 7, sets: 21, seconds: 32 * 60 + 10,
};

describe("the pill under the clock only shows when something is stuck", () => {
  it("stays hidden for the first 20 s of a pending save", () => {
    expect(pillVisible("saving", T0, T0 + PILL_AFTER_MS - 1, false)).toBe(false);
    expect(pillVisible("saving", T0, T0 + PILL_AFTER_MS + 1, false)).toBe(true);
    expect(pillVisible("not saved yet", T0, T0 + PILL_AFTER_MS + 1, false)).toBe(true);
  });
  it("never shows once saved, or while the receipt is up", () => {
    expect(pillVisible("saved", T0, T0 + 60_000, false)).toBe(false);
    expect(pillVisible("saving", T0, T0 + 60_000, true)).toBe(false);
    expect(pillVisible("saving", null, T0 + 60_000, false)).toBe(false);
  });
});

describe("trackPending", () => {
  it("starts the clock on the first unsaved status and keeps the first time", () => {
    expect(trackPending({ pendingSince: null }, "saving", T0)).toEqual({ pendingSince: T0, savedNow: false });
    expect(trackPending({ pendingSince: T0 }, "not saved yet", T0 + 5000)).toEqual({ pendingSince: T0, savedNow: false });
  });
  it("clears it and reports the save when everything has gone", () => {
    expect(trackPending({ pendingSince: T0 }, "saved", T0 + 3000)).toEqual({ pendingSince: null, savedNow: true });
    expect(trackPending({ pendingSince: null }, "saved", T0)).toEqual({ pendingSince: null, savedNow: false });
  });
});

describe("day helpers", () => {
  const day: LogDay = {
    date: "2026-12-29", notes: "",
    exercises: {
      a: { sets: { "1": { done: true, amount: "", weight: "" }, "2": { done: false, amount: "", weight: "" } } },
      b: { sets: { "1L": { done: true, amount: "", weight: "" }, "1R": { done: true, amount: "", weight: "" } } },
    },
  };
  it("counts only ticked sets", () => expect(setsTicked(day)).toBe(3));
  it("a new day drops the finished receipt", () => {
    const fresh = ensureDay({ ...day, finishedAt: T0, finishedSeconds: 100 }, "2026-12-30");
    expect(fresh.finishedAt).toBeUndefined();
    expect(fresh.finishedSeconds).toBeUndefined();
  });
  it("a saved time from another date never shows", () => {
    expect(savedAtFor({ date: "2026-12-28", at: T0 }, "2026-12-29")).toBeNull();
    expect(savedAtFor({ date: "2026-12-29", at: T0 }, "2026-12-29")).toBe(T0);
    expect(savedAtFor(null, "2026-12-29")).toBeNull();
  });
});

describe("oldestUnsentDate", () => {
  const body = (date: string) => ({ date, exercise_id: "e", exercise: "E", effort: "" as const, sets: [] });
  it("finds an earlier day still waiting, ignoring today's jobs", () => {
    let q = enqueue(emptyQueue(), { key: "2026-12-29|e", kind: "sets", body: body("2026-12-29") });
    expect(oldestUnsentDate(q, "2026-12-29")).toBeNull();
    q = enqueue(q, { key: "2026-12-28|e", kind: "sets", body: body("2026-12-28") });
    q = enqueue(q, { key: "2026-12-27|e", kind: "sets", body: body("2026-12-27") });
    expect(oldestUnsentDate(q, "2026-12-29")).toBe("2026-12-27");
  });
});

describe("formats", () => {
  it("clock time and session length", () => {
    expect(fmtTime(at(18, 42))).toBe("18:42");
    expect(fmtTime(at(9, 5))).toBe("09:05");
    expect(fmtDuration(32 * 60 + 10)).toBe("32:10");
    expect(fmtDuration(65 * 60 + 3)).toBe("65:03");
  });
});

describe("the receipt", () => {
  it("saved: says so, with what and when", () => {
    expect(receiptView(base)).toEqual({
      tone: "saved", heading: "✓ Session saved", summary: "Rehab 7/7 · 21 sets · 32:10",
      lines: ["On your sheet at 18:42"], retry: null,
    });
  });
  it("saved with no stored time still says it's on the sheet", () => {
    expect(receiptView({ ...base, savedAt: null }).lines).toEqual(["On your sheet"]);
  });
  it("hides the time when the clock wasn't running, and says 1 set", () => {
    expect(receiptView({ ...base, sets: 1, seconds: 0 }).summary).toBe("Rehab 7/7 · 1 set");
  });
  it("sending: reassures, then explains a slow server after 8 s", () => {
    const sending = { ...base, status: "saving" as const, pendingSince: T0 };
    expect(receiptView({ ...sending, now: T0 + 1000 })).toMatchObject({
      tone: "sending", heading: "◌ Sending to your sheet…", lines: ["Already safe on this phone."], retry: null,
    });
    expect(receiptView({ ...sending, now: T0 + WAKING_AFTER_MS + 1 }).lines).toEqual([
      "Already safe on this phone.", "Server waking up, can take a minute.",
    ]);
  });
  it("failed: leads with what is true and offers Try again", () => {
    const failed = { ...base, status: "not saved yet" as const, failures: 1, pendingSince: T0 };
    expect(receiptView(failed)).toMatchObject({
      tone: "failed", heading: "! Saved on this phone only",
      lines: ["Sends by itself when Prehab is open with signal."], retry: "Try again",
    });
    expect(receiptView({ ...failed, online: false }).lines).toEqual([
      "You're offline. Sends by itself when Prehab is open with signal.",
    ]);
  });
  it("failed while a retry is on the wire: Trying…", () => {
    // The queue's status stays "not saved yet" while it retries after a failure; only inFlight says it's trying.
    const trying = { ...base, status: "not saved yet" as const, failures: 1, pendingSince: T0, retriedAt: at(18, 45), inFlight: true };
    expect(receiptView(trying)).toMatchObject({ tone: "failed", retry: "Trying…" });
  });
  it("failed again after a retry: says when it last tried", () => {
    const again = { ...base, status: "not saved yet" as const, failures: 2, pendingSince: T0, retriedAt: at(18, 45) };
    expect(receiptView(again).lines).toEqual([
      "Sends by itself when Prehab is open with signal.", "Still not sent at 18:45.",
    ]);
  });
});

describe("the chip by 'this week'", () => {
  const c = { finished: true, status: "saved" as const, failures: 0, savedAt: at(18, 42), unsentBefore: null };
  it("only once finished today", () => {
    expect(chipView({ ...c, finished: false })).toBeNull();
    expect(chipView(c)).toEqual({ tone: "saved", text: "✓ saved 18:42" });
    expect(chipView({ ...c, savedAt: null })).toEqual({ tone: "saved", text: "✓ saved" });
    expect(chipView({ ...c, status: "saving" })).toEqual({ tone: "sending", text: "sending…" });
    expect(chipView({ ...c, status: "not saved yet", failures: 1 })).toEqual({ tone: "failed", text: "! not sent yet" });
  });
  it("an earlier day still waiting shows even before today is finished", () => {
    expect(chipView({ ...c, finished: false, status: "not saved yet", failures: 1, unsentBefore: "2026-12-28" }))
      .toEqual({ tone: "failed", text: "! Mon not sent yet" });
  });
});
