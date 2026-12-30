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
