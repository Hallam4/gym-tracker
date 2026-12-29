# Prehab save feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish turns into a receipt that stays; the save pill only shows when something is stuck.

**Architecture:** All decisions (when the pill shows, what the receipt and chip say) are pure functions in a new
`lib/saveFeedback.ts`, unit-tested. `usePrehabLog` exposes the inputs they need (pending-since, last-saved time,
failures, oldest unsent date, `finish`). Components stay thin.

**Tech Stack:** React 18 + TypeScript + Tailwind, vitest (lib tests only; no component test setup in the repo).

**Spec:** `docs/superpowers/specs/2026-12-29-prehab-save-feedback-design.md`

## Global Constraints

- Copy exactly as the spec: "✓ Session saved", "◌ Sending to your sheet…", "! Saved on this phone only",
  "Already safe on this phone.", "Server waking up, can take a minute.", "Sends by itself when Prehab is open with signal.",
  "You're offline.", "Try again", "Trying…", "Still not sent at HH:MM", "On your sheet at HH:MM".
- Thresholds: pill after 20 000 ms pending; "Server waking up" after 8 000 ms pending.
- No new dependencies. Today (gym) tab untouched. Backend untouched.

## Review Focus

- App reopened next day with yesterday's receipt state in storage → no receipt, Finish back (fresh day drops `finishedAt`). Test in Task 1 (`ensureDay` drops it).
- Last-saved time from an earlier date must never show today → `savedAtFor(stored, today)` returns null. Task 1.
- Finish tapped with nothing left to send → receipt shows saved at once, using the stored last-saved time. Task 1 (`receiptView` with status saved).
- Try again fails again → "Still not sent at HH:MM" with the retry time, not the original. Task 1.
- An edit after Finish → receipt goes sending → saved with a new time (driven by `trackPending`). Task 1.

---

### Task 1: `lib/saveFeedback.ts`

**Files:** Create `frontend/src/lib/saveFeedback.ts`, `frontend/src/lib/saveFeedback.test.ts`; modify `frontend/src/lib/prehabLog.ts` (LogDay gets `finishedAt?: number; finishedSeconds?: number`).

**Produces:**
- `PILL_AFTER_MS = 20_000`, `WAKING_AFTER_MS = 8_000`
- `type SaveStatus = "saved" | "saving" | "not saved yet"`
- `trackPending(prev: { pendingSince: number | null }, status: SaveStatus, now: number): { pendingSince: number | null; savedNow: boolean }`: starts the clock on the first non-saved status, clears it and reports `savedNow` when it turns saved.
- `pillVisible(status, pendingSince, now, finished: boolean): boolean`
- `setsTicked(day: LogDay): number`
- `oldestUnsentDate(q: Queue, today: string): string | null`: smallest `body.date` < today among jobs.
- `savedAtFor(stored: { date: string; at: number } | null, today: string): number | null`
- `fmtTime(ms: number): string` ("18:42", local), `fmtDuration(s: number): string` ("32:10")
- `receiptView(i: { status; failures: number; online: boolean; pendingSince: number | null; now: number; savedAt: number | null; retriedAt: number | null; done: number; total: number; sets: number; seconds: number }): { tone: "saved" | "sending" | "failed"; heading: string; summary: string; lines: string[]; retry: null | "Try again" | "Trying…" }`
- `chipView(i: { finished: boolean; status; failures: number; savedAt: number | null; unsentBefore: string | null }): { tone: "saved" | "sending" | "failed"; text: string } | null`

Tone rule: `status === "saved"` → saved; `failures > 0` → failed (even if a retry is in flight: then retry = "Trying…"); else sending.
Summary: `Rehab ${done}/${total} · ${sets} set(s)` + ` · ${fmtDuration(seconds)}` when seconds > 0.

- [ ] Step 1: tests: pill hidden at 19 999 ms, shown at 20 001 ms, hidden when finished or saved; trackPending start/clear/savedNow; setsTicked counts only done; oldestUnsentDate ignores today's jobs; savedAtFor drops other dates; receiptView for saved / sending / sending after 8 s / failed online / failed offline / failed during retry / failed after a retry ("Still not sent at"); summary hides 0:00; chipView null until finished, unsent-earlier chip "! Mon not sent yet" shows even when not finished; ensureDay on a new date drops finishedAt.
- [ ] Step 2: `npx vitest run src/lib/saveFeedback.test.ts` → FAIL (module missing).
- [ ] Step 3: implement.
- [ ] Step 4: same command → PASS.

### Task 2: hook + UI

**Files:** modify `hooks/usePrehabLog.ts`, `components/SaveStatus.tsx`, `components/SessionTimer.tsx`, `components/PrehabTab.tsx`; create `components/SessionReceipt.tsx`, `hooks/useNow.ts`.

**Consumes:** Task 1 functions.
**Produces:** `usePrehabLog` returns also `pendingSince`, `savedAt`, `failures`, `unsentBefore`, `finish(seconds: number): boolean` (false if the day rolled). Saved-at stored under `gym-prehab-v3-saved-at` as `{ date, at }`.
`useNow(active: boolean): number` re-renders every 1 s while active; `useOnline(): boolean` (online/offline events).

- [ ] Step 1: hook: `trackPending` in an effect on `status`; on `savedNow` write saved-at for `day.date`. `finish` = `applyEdit` setting `finishedAt: Date.now(), finishedSeconds`, then `flush()`.
- [ ] Step 2: SaveStatus takes `visible`; the `role="status"` span is always mounted, empty when hidden.
- [ ] Step 3: SessionReceipt renders `receiptView` (styles from the spec review: saved `bg-green-950/60 ring-green-700/60`, sending `bg-gray-900 ring-gray-800/60`, failed `bg-amber-900/40 ring-amber-700/60`; heading `tabIndex={-1}` focused when `focusOnMount`; status line `role="status" aria-live="polite" aria-atomic="true"`). Try again → `log.flush()` and records `retriedAt`.
- [ ] Step 4: PrehabTab: Finish disabled unless `dayActive(day)`; on tap `log.finish(timer.seconds)` then `timer.resetStopwatch()`, no toast; receipt replaces the button when `day.finishedAt`; chip beside "this week"; pill hidden while finished.
- [ ] Step 5: `npx tsc --noEmit && npx vitest run && npm run build` → all pass.
- [ ] Step 6: local browser check (memory recipe: scratch vite config proxying `/api` to Render, playwright-core + Chrome; fake 200 / abort the two write endpoints) for saved, failed, Try again, reload-same-day.
- [ ] Step 7: commit (push only on his yes).
