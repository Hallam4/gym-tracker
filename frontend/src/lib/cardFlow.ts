// Which exercise is open on Today (29 Dec review: every card started folded, and finishing one
// didn't open the next). Progress comes from each card's own report, keyed "<groupId>-<index>".

export interface GroupProgress { groupId: number; done: number; total: number; known: boolean }

export function groupProgress(groups: { groupId: number; size: number }[], progress: Map<string, { done: number; total: number }>): GroupProgress[] {
  return groups.map(({ groupId, size }) => {
    let done = 0, total = 0, known = true;
    for (let i = 0; i < size; i++) {
      const p = progress.get(`${groupId}-${i}`);
      if (!p) { known = false; continue; }
      done += p.done;
      total += p.total;
    }
    return { groupId, done, total, known };
  });
}

const unfinished = (g: GroupProgress) => g.known && g.total > 0 && g.done < g.total;

/** The first unfinished group, or the first after `after` (wrapping to earlier ones). Null when all are done. */
export function nextOpenGroup(groups: GroupProgress[], after?: number): number | null {
  const at = after === undefined ? -1 : groups.findIndex((g) => g.groupId === after);
  const order = at < 0 ? groups : [...groups.slice(at + 1), ...groups.slice(0, at)];
  return order.find(unfinished)?.groupId ?? null;
}

export interface FlowState {
  key: string;                      // workout type + reset count: a new key starts over
  counts: Record<number, number>;   // sets done per group at the last step
  done: Record<number, boolean>;    // required sets done per group at the last step
  toFold: number[];                 // finished groups still open, folded once another group logs a set
}

const isDone = (g: GroupProgress) => !(g.total > 0 && g.done < g.total);

/**
 * One step as progress changes. Finishing a group opens the next but leaves the finished one open
 * (its last set may need its reps fixed, or an optional set may follow) until a set is logged on
 * another group. `reset`: replace the open set with `open`; else add `open` and remove `close`.
 */
export function flowStep(prev: FlowState | null, key: string, groups: GroupProgress[]): {
  state: FlowState | null; open: number[]; close: number[]; reset: boolean;
} {
  if (groups.length === 0 || groups.some((g) => !g.known)) return { state: prev, open: [], close: [], reset: false };
  const counts = Object.fromEntries(groups.map((g) => [g.groupId, g.done]));
  const done = Object.fromEntries(groups.map((g) => [g.groupId, isDone(g)]));
  if (!prev || prev.key !== key) {
    const first = nextOpenGroup(groups);
    return { state: { key, counts, done, toFold: [] }, open: first === null ? [] : [first], close: [], reset: true };
  }
  const started = groups.filter((g) => g.done > (prev.counts[g.groupId] ?? 0)).map((g) => g.groupId);
  let toFold = prev.toFold;
  let close: number[] = [];
  if (toFold.length && started.some((id) => !toFold.includes(id))) {
    close = toFold.filter((id) => !started.includes(id));
    toFold = toFold.filter((id) => started.includes(id));
  }
  const open: number[] = [];
  for (const g of groups) {
    if (done[g.groupId] && prev.done[g.groupId] === false) {
      // Skipped (0 of 0): nothing to fix on it, so it folds now; finished ones wait (see above).
      if (g.total === 0) close = [...close, g.groupId];
      else toFold = [...toFold, g.groupId];
      const next = nextOpenGroup(groups, g.groupId);
      if (next !== null && !open.includes(next)) open.push(next);
    }
  }
  return { state: { key, counts, done, toFold }, open, close, reset: false };
}
