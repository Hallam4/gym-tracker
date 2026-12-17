import type { PrehabExerciseLogReq, PrehabCompleteRequest } from "../api/gym";

export type Job =
  | { key: string; version: number; kind: "sets"; body: PrehabExerciseLogReq }
  | { key: string; version: number; kind: "day"; body: PrehabCompleteRequest };

export interface Queue {
  jobs: Job[];
  inFlight: { key: string; version: number } | null;
  failures: number;
  nextAttemptAt: number;
  /** Highest version ever assigned; versions never repeat within a queue. */
  lastVersion: number;
}

export const emptyQueue = (): Queue => ({ jobs: [], inFlight: null, failures: 0, nextAttemptAt: 0, lastVersion: 0 });

const isInFlight = (q: Queue, j: { key: string; version: number }): boolean =>
  q.inFlight !== null && q.inFlight.key === j.key && q.inFlight.version === j.version;

export function enqueue(q: Queue, job: Omit<Job, "version">): Queue {
  const version = q.lastVersion + 1;
  const next = { ...job, version } as Job;
  // Every job is a full snapshot: drop all waiting jobs for this key, keep the new one at the earliest slot.
  const stale = (j: Job): boolean => j.key === job.key && !isInFlight(q, j);
  const first = q.jobs.findIndex(stale);
  const jobs: Job[] = [];
  q.jobs.forEach((j, n) => {
    if (n === first) jobs.push(next);
    if (!stale(j)) jobs.push(j);
  });
  if (first < 0) jobs.push(next);
  return { ...q, jobs, lastVersion: version };
}

export function takeNext(q: Queue, now: number): { q: Queue; job: Job | null } {
  if (q.inFlight || q.jobs.length === 0 || now < q.nextAttemptAt) return { q, job: null };
  const job = q.jobs[0];
  return { q: { ...q, inFlight: { key: job.key, version: job.version } }, job };
}

export function markSent(q: Queue, job: Job): Queue {
  return {
    ...q,
    jobs: q.jobs.filter((j) => !(j.key === job.key && j.version === job.version)),
    inFlight: isInFlight(q, job) ? null : q.inFlight,
    failures: 0,
  };
}

export const backoffMs = (failures: number): number => Math.min(60000, 2000 * 2 ** (failures - 1));

export function markFailed(q: Queue, job: Job, now: number): Queue {
  const failures = q.failures + 1;
  return {
    ...q,
    inFlight: isInFlight(q, job) ? null : q.inFlight,
    failures,
    nextAttemptAt: now + backoffMs(failures),
  };
}

export const retryNow = (q: Queue): Queue => ({ ...q, nextAttemptAt: 0 });

export function status(q: Queue): "saved" | "saving" | "not saved yet" {
  if (q.jobs.length === 0) return "saved";
  if (q.inFlight && q.failures === 0) return "saving";
  return "not saved yet";
}

export const serialize = (q: Queue): string => JSON.stringify(q);

export function deserialize(s: string | null): Queue {
  if (!s) return emptyQueue();
  try {
    const p = JSON.parse(s);
    if (!p || !Array.isArray(p.jobs)) return emptyQueue();
    const valid = (j: Job): boolean =>
      !!j && typeof j.key === "string" && typeof j.version === "number" && (j.kind === "sets" || j.kind === "day") && !!j.body;
    const jobs: Job[] = p.jobs.filter(valid);
    const num = (v: unknown): number => (typeof v === "number" && isFinite(v) ? v : 0);
    return {
      jobs,
      inFlight: null,
      failures: num(p.failures),
      nextAttemptAt: num(p.nextAttemptAt),
      lastVersion: Math.max(num(p.lastVersion), ...jobs.map((j) => j.version)),
    };
  } catch {
    return emptyQueue();
  }
}
