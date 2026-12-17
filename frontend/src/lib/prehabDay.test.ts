import { describe, it, expect } from "vitest";
import type { PrehabSession } from "../api/gym";
import { PREHAB_SECTIONS } from "../data/prehabData";
import { LogDay, rowsFor, tickSet } from "./prehabLog";
import { emptyQueue } from "./syncQueue";
import {
  SentMark, SheetDay, applyEdit, dayActive, hasTickedSet, pendingDayRow, rollDay, seedFromSheet, wantsDayRow, withDayJob,
} from "./prehabDay";

const yesterday = "2026-12-16";
const today = "2026-12-17";
const ex = PREHAB_SECTIONS.flatMap((s) => s.exercises).find((e) => e.id === "sr-scaption")!;
const id = "sr-scaption";
const tick = { done: true, amount: "10", weight: "2.5", frozen: true };
const day = (o: Partial<LogDay> = {}): LogDay => ({ date: today, exercises: {}, notes: "", ...o });
// All three Right sets: Scaption counts as done, so the daily row reads 1/7.
const ticked = (date = today): LogDay => day({ date, exercises: { [id]: { sets: { "R:1": tick, "R:2": tick, "R:3": tick } } } });
const markFor = (d: LogDay): SentMark => ({ date: d.date, sig: pendingDayRow(d, {}, null)!.sig });

describe("the day check", () => {
  it("keeps the current day", () => {
    const d = ticked();
    expect(rollDay(d, today)).toEqual({ day: d, rolled: false });
    expect(rollDay(d, today).day).toBe(d);
  });
  it("starts a fresh day on a new date", () => {
    expect(rollDay(ticked(yesterday), today)).toEqual({ day: { date: today, exercises: {}, notes: "" }, rolled: true });
  });
});

describe("an edit made on screen", () => {
  it("an edit applied to a stale day is dropped and the day rolls", () => {
    let called = false;
    const r = applyEdit(ticked(yesterday), today, (d) => { called = true; return { ...d, notes: "x" }; });
    expect(r).toEqual({ day: { date: today, exercises: {}, notes: "" }, rolled: true });
    expect(called).toBe(false);
  });
  it("an edit on the current day is applied", () => {
    const r = applyEdit(ticked(), today, (d) => ({ ...d, notes: "felt fine" }));
    expect(r.rolled).toBe(false);
    expect(r.day).toEqual({ ...ticked(), notes: "felt fine" });
  });
  it("unticking yesterday's set after midnight doesn't tick today's", () => {
    const untick = (d: LogDay): LogDay => {
      const rows = rowsFor(ex, id, d.exercises[id], {}, {});
      return { ...d, exercises: { ...d.exercises, [id]: tickSet(d.exercises[id], rows, "R:1") } };
    };
    // On the current day the same edit unticks
    expect(applyEdit(ticked(), today, untick).day.exercises[id].sets["R:1"].done).toBe(false);
    const r = applyEdit(ticked(yesterday), today, untick);
    expect(r.rolled).toBe(true);
    expect(hasTickedSet(r.day)).toBe(false);
    expect(r.day.exercises).toEqual({});
  });
  it("yesterday's notes text doesn't carry into today", () => {
    const r = applyEdit(day({ date: yesterday, notes: "sore" }), today, (d) => ({ ...d, notes: "sore!" }));
    expect(r.day.notes).toBe("");
  });
});

describe("the daily row's gating", () => {
  it("nothing done is no row", () => {
    expect(wantsDayRow(day(), null)).toBe(false);
    expect(pendingDayRow(day(), {}, null)).toBeNull();
  });
  it("a ticked set is a row", () => {
    expect(wantsDayRow(ticked(), null)).toBe(true);
    expect(pendingDayRow(ticked(), {}, null)!.body).toMatchObject({ date: today, done: 1, total: 7, notes: "" });
  });
  it("notes are a row", () => {
    expect(pendingDayRow(day({ notes: "clicky" }), {}, null)!.body.notes).toBe("clicky");
    expect(pendingDayRow(day({ notes: "   " }), {}, null)).toBeNull();
  });
  it("already sent and unchanged is no row; any change is", () => {
    const d = ticked();
    expect(pendingDayRow(d, {}, markFor(d))).toBeNull();
    expect(pendingDayRow({ ...d, notes: "more" }, {}, markFor(d))).not.toBeNull();
  });
  it("a row sent for another date doesn't count", () => {
    expect(wantsDayRow(day(), { date: yesterday, sig: "x" })).toBe(false);
  });
  it("unticking everything after a send still sends", () => {
    const sent = markFor(ticked());
    const off = { ...tick, done: false };
    const unticked = day({ exercises: { [id]: { sets: { "R:1": off, "R:2": off, "R:3": off } } } });
    expect(wantsDayRow(unticked, sent)).toBe(true);
    expect(pendingDayRow(unticked, {}, sent)!.body.done).toBe(0);
  });
  it("withDayJob queues the row under its own date and returns the new marker", () => {
    const r = withDayJob(emptyQueue(), ticked(yesterday), {}, null);
    expect(r.q.jobs.map((j) => [j.key, j.kind, j.body.date])).toEqual([[`day|${yesterday}`, "day", yesterday]]);
    expect(r.sent).toEqual(markFor(ticked(yesterday)));
    const again = withDayJob(r.q, ticked(yesterday), {}, r.sent);
    expect(again.q).toBe(r.q);
    expect(again.sent).toBe(r.sent);
  });
});

describe("today's daily row from the sheet (written by the older app or another phone)", () => {
  // As /api/prehab/history returns them: 17 Dec saved by the older app (2/7, two weights).
  const sheet: PrehabSession[] = [
    { date: today, done: 2, total: 7, sections: {}, notes: "old app notes", detail: { shoulderrehab: { done: 2, total: 7 }, weights: { "sr-prone-ha": "1", "sr-supine-rotation": "3" } } },
    { date: yesterday, done: 1, total: 7, sections: {}, notes: "yesterday", detail: { weights: { "sr-prone-ha": "9" } } },
  ];
  it("seeds an untouched day's notes and keeps the row's weights", () => {
    const s = seedFromSheet(day(), sheet);
    expect(s.notes).toBe("old app notes");
    expect(s.sheetRow).toEqual({ notes: "old app notes", weights: { "sr-prone-ha": "1", "sr-supine-rotation": "3" } });
  });
  it("never overwrites notes he typed, even if he cleared them", () => {
    expect(seedFromSheet(day({ notes: "mine", notesEdited: true }), sheet).notes).toBe("mine");
    expect(seedFromSheet(day({ notes: "", notesEdited: true }), sheet).notes).toBe("");
    // the weights are still carried
    expect(seedFromSheet(day({ notes: "mine", notesEdited: true }), sheet).sheetRow?.weights).toEqual({ "sr-prone-ha": "1", "sr-supine-rotation": "3" });
  });
  it("seeds once only", () => {
    const s = seedFromSheet(day(), sheet);
    const later: SheetDay[] = [{ ...sheet[0], notes: "changed", detail: { weights: {} } }];
    expect(seedFromSheet(s, later)).toBe(s);
  });
  it("no row for today leaves the day as it is", () => {
    const d = ticked();
    expect(seedFromSheet(d, [sheet[1]])).toBe(d);
  });
  it("seeding alone sends nothing; his first change sends the row with the old weights", () => {
    const s = seedFromSheet(day(), sheet);
    expect(dayActive(s)).toBe(false);
    expect(pendingDayRow(s, {}, null)).toBeNull();
    const t = { ...s, exercises: { [id]: { sets: { "R:1": tick } } } };
    expect(pendingDayRow(t, {}, null)!.body).toMatchObject({
      notes: "old app notes",
      detail: { shoulderrehab: { done: 0, total: 7 }, weights: { "sr-prone-ha": "1", "sr-supine-rotation": "3" } },
    });
  });
  it("changing the seeded notes is his change", () => {
    const s = seedFromSheet(day(), sheet);
    expect(dayActive({ ...s, notes: "old app notes, then more" })).toBe(true);
    expect(dayActive({ ...s, notes: "" })).toBe(true);
  });
  it("weights arriving after a send re-send the row", () => {
    const sent = markFor(ticked());
    const seeded = seedFromSheet({ ...ticked(), notesEdited: true }, sheet);
    expect(pendingDayRow(seeded, {}, sent)!.body.detail?.weights).toEqual({ "sr-prone-ha": "1", "sr-supine-rotation": "3" });
  });
});
