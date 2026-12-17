import { describe, it, expect } from "vitest";
import {
  emptyQueue, enqueue, takeNext, markSent, markFailed, backoffMs, retryNow, status,
  serialize, deserialize, Job, Queue,
} from "./syncQueue";
import { ensureDay } from "./prehabLog";
import type { PrehabExerciseLogReq, PrehabCompleteRequest } from "../api/gym";

const sets = (date: string, id: string, effort: PrehabExerciseLogReq["effort"] = ""): Omit<Job, "version"> => ({
  key: `${date}|${id}`, kind: "sets",
  body: { date, exercise_id: id, exercise: id, effort, sets: [] },
});
const dayJob = (date: string): Omit<Job, "version"> => ({
  key: `${date}|day`, kind: "day",
  body: { date, done: 0, total: 0, sections: {}, notes: "" } as PrehabCompleteRequest,
});

describe("enqueue", () => {
  it("enqueue replaces a waiting job with the same key", () => {
    let q = enqueue(emptyQueue(), sets("2026-12-17", "a", "easy"));
    q = enqueue(q, sets("2026-12-17", "b"));
    q = enqueue(q, sets("2026-12-17", "a", "hard"));
    expect(q.jobs.map((j) => j.key)).toEqual(["2026-12-17|a", "2026-12-17|b"]);
    expect((q.jobs[0].body as PrehabExerciseLogReq).effort).toBe("hard");
    expect(q.jobs[0].version).toBe(3);
  });

  it("an edit while its earlier send is in flight is kept and sent after", () => {
    let q = enqueue(emptyQueue(), sets("2026-12-17", "a", "easy"));
    const t = takeNext(q, 0);
    q = enqueue(t.q, sets("2026-12-17", "a", "hard"));
    expect(q.jobs.map((j) => j.version)).toEqual([1, 2]);
    q = markSent(q, t.job!);
    expect(q.jobs).toHaveLength(1);
    expect(q.jobs[0].version).toBe(2);
    expect(q.inFlight).toBeNull();
    expect(takeNext(q, 0).job?.version).toBe(2);
  });

  it("jobs keep their own date", () => {
    const day = ensureDay({ date: "2026-12-16", exercises: {}, notes: "" }, "2026-12-17");
    expect(day.date).toBe("2026-12-17");
    const q = enqueue(enqueue(emptyQueue(), sets("2026-12-16", "a")), dayJob("2026-12-16"));
    expect(q.jobs.map((j) => j.key)).toEqual(["2026-12-16|a", "2026-12-16|day"]);
  });
});

describe("backoff", () => {
  it("failures back off 2 s, 4 s, 8 s, capped at 60 s", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(backoffMs)).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
    let q = enqueue(emptyQueue(), sets("2026-12-17", "a"));
    const t = takeNext(q, 1000);
    q = markFailed(t.q, t.job!, 1000);
    expect(q.failures).toBe(1);
    expect(q.nextAttemptAt).toBe(3000);
    expect(q.inFlight).toBeNull();
    expect(q.jobs[0].key).toBe("2026-12-17|a");
    const t2 = takeNext(q, 3000);
    q = markFailed(t2.q, t2.job!, 3000);
    expect(q.nextAttemptAt).toBe(7000);
  });

  it("takeNext waits for the backoff, retryNow skips it", () => {
    let q = enqueue(enqueue(emptyQueue(), sets("2026-12-17", "a")), sets("2026-12-17", "b"));
    const t = takeNext(q, 1000);
    q = markFailed(t.q, t.job!, 1000);
    expect(takeNext(q, 2999).job).toBeNull();
    expect(takeNext(retryNow(q), 1001).job?.key).toBe("2026-12-17|a");
    expect(takeNext(q, 3000).job?.key).toBe("2026-12-17|a");
  });

  it("takeNext returns null when in flight or empty", () => {
    expect(takeNext(emptyQueue(), 0).job).toBeNull();
    const q = enqueue(emptyQueue(), sets("2026-12-17", "a"));
    expect(takeNext(takeNext(q, 0).q, 0).job).toBeNull();
  });

  it("markSent resets failures", () => {
    let q = enqueue(emptyQueue(), sets("2026-12-17", "a"));
    const t = takeNext(q, 0);
    q = markFailed(t.q, t.job!, 0);
    const t2 = takeNext(retryNow(q), 0);
    q = markSent(t2.q, t2.job!);
    expect(q.failures).toBe(0);
  });
});

describe("status", () => {
  it("status", () => {
    let q: Queue = emptyQueue();
    expect(status(q)).toBe("saved");
    q = enqueue(q, sets("2026-12-17", "a"));
    expect(status(q)).toBe("not saved yet");
    const t = takeNext(q, 0);
    expect(status(t.q)).toBe("saving");
    expect(status(markFailed(t.q, t.job!, 0))).toBe("not saved yet");
  });
});

describe("persistence", () => {
  it("survives a reload", () => {
    let q = enqueue(enqueue(emptyQueue(), sets("2026-12-17", "a")), dayJob("2026-12-17"));
    q = takeNext(q, 0).q;
    const r = deserialize(serialize(q));
    expect(r.jobs).toEqual(q.jobs);
    expect(r.inFlight).toBeNull();
    expect(takeNext(r, 0).job?.key).toBe("2026-12-17|a");
    expect(enqueue(r, sets("2026-12-17", "c")).jobs[2]?.version).toBe(3);
    expect(deserialize("junk")).toEqual(emptyQueue());
    expect(deserialize(null)).toEqual(emptyQueue());
    expect(deserialize('{"jobs":"x"}')).toEqual(emptyQueue());
  });
});

describe("fix round 1", () => {
  it("a failed in-flight job is not reordered behind a newer same-key job", () => {
    let q = enqueue(emptyQueue(), sets("2026-12-17", "a", "easy"));
    const t = takeNext(q, 0);
    q = enqueue(t.q, sets("2026-12-17", "a", "right"));
    q = markFailed(q, t.job!, 0);
    q = enqueue(q, sets("2026-12-17", "a", "hard"));
    expect(q.jobs.map((j) => j.version)).toEqual([3]);
    const t2 = takeNext(retryNow(q), 0);
    expect(t2.job?.version).toBe(3);
    expect(markSent(t2.q, t2.job!).jobs).toEqual([]);
  });

  it("the newest same-key job takes the earliest waiting position", () => {
    const base = emptyQueue();
    const mk = (id: string, version: number): Job => ({ ...sets("2026-12-17", id), version } as Job);
    const q: Queue = { ...base, jobs: [mk("a", 1), mk("b", 2), mk("a", 3)], lastVersion: 3 };
    const r = enqueue(q, sets("2026-12-17", "a"));
    expect(r.jobs.map((j) => `${j.key}#${j.version}`)).toEqual(["2026-12-17|a#4", "2026-12-17|b#2"]);
  });

  it("deserialize keeps valid jobs and drops malformed ones", () => {
    const good = { ...sets("2026-12-17", "a"), version: 1 };
    const s = JSON.stringify({ jobs: [good, { key: 5 }, null], failures: 0, nextAttemptAt: 0, lastVersion: 1 });
    expect(deserialize(s).jobs).toEqual([good]);
  });
});
