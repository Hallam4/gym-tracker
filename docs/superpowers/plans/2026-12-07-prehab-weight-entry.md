# Prehab Weight Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prehab loaded cards open at last session's load, let the user type the load or step it by the real 2.5 kg, and log only real loads; banded IR counts steps from the anchor instead of kg.

**Architecture:** All rules live as pure functions in `frontend/src/lib/prehabSession.ts` (unit-tested with vitest, node env, no DOM). `PrehabTab` derives the "last loads" from the history it already fetches and passes them down. `WeightAdjuster` becomes a typed + stepped input. No backend change: `detail.weights` is already `dict[str, str]`.

**Tech Stack:** React 18 + TypeScript + Vite + Tailwind, vitest. Backend (FastAPI + Google Sheets) untouched.

**Spec:** `docs/superpowers/specs/2026-12-07-prehab-weight-entry-design.md`

## Global Constraints
- The step for the six Adham dumbbell exercises (`sr-prone-ha`, `sr-prone-l`, `sr-prone-t`, `sr-supine-rotation`, `sr-side-lying-er`, `sr-scaption`) is **2.5 kg**.
- `sr-banded-ir-90` has unit **"steps"** and step **1**, labelled **"steps from anchor"**. Every other loaded card is labelled **"kg in hand"**.
- Other loaded cards keep their current steps (back-ext L5 2.5, `outer-hip-drop-set` 0.5).
- The "last time" copy is exactly `last time {weight} {kg|steps} · {D Mon}`, e.g. `last time 6.1 kg · 6 Dec`.
- The prefill comes only from sessions dated **before** today.
- Only exercises with **setsDone ≥ 1** log a load.
- Stepped values are rounded to 2 dp and floored at 0.
- No em dashes in user-facing copy.

## Review Focus
1. **Today's session already saved** (Complete pressed earlier today, so today's row is in the log): the prefill and "last time" must come from the previous date, not today. This is pinned in Task 1 (`lastLoads` excludes `date >= before`).
2. **Clearing the field and tapping away:** the value reverts and nothing is logged as "". Pinned in Task 1 (`commitWeight("", "6.1")`).
3. **Floating-point drift when stepping** (3.6 + 2.5, 0.1 + 0.2): no long decimals. Pinned in Task 1 (`stepWeight`).
4. **A prefill shown on an exercise that wasn't done:** it must not appear in the saved row. Pinned in Task 1 (`buildLogEntry`).
5. **Old rows with `detail: null`** (pre-Aug) mixed into history: they're skipped without a crash. Pinned in Task 1 (`lastLoads`).

---

### Task 1: Weight rules in `prehabSession.ts`

**Files:**
- Modify: `frontend/src/lib/prehabSession.ts`
- Test: `frontend/src/lib/prehabSession.test.ts`

**Interfaces:**
- Produces:
  - `export interface LastLoad { weight: string; date: string }`
  - `sanitizeWeightDraft(raw: string): string`: run while typing. Comma becomes a point, only digits and the first point are kept, and a half-typed `"6."` stays as it is.
  - `commitWeight(draft: string, previous: string): string`: run on blur. An empty draft or a bare `"."` returns `previous`. Otherwise it returns the normalised number via `String(parseFloat(...))`.
  - `stepWeight(current: string, delta: number): string`: `parseFloat(current) || 0` plus delta, rounded to 2 dp, floored at 0, then `String`.
  - `lastLoads(log: LogEntry[], before: string): Record<string, LastLoad>`: the newest non-empty `detail.weights[exId]` among entries with `date < before`. It doesn't depend on the order of `log`.
  - `effectiveWeight(entry: ExerciseEntry | undefined, last: LastLoad | undefined): string`: `entry.weight` if it's non-empty, else `last.weight`, else `""`.
  - `formatLastTime(last: LastLoad, unit: "kg" | "steps"): string`
  - `buildLogEntry(state, levels = {}, last: Record<string, LastLoad> = {})`: `detail.weights` holds `effectiveWeight(...)` for each exercise with `setsDone >= 1` and a non-empty effective weight, and nothing else.

- [ ] **Step 1: Write the failing tests** (append to `prehabSession.test.ts`)

```ts
describe("weight input rules", () => {
  it("reads a comma as a decimal point", () => expect(sanitizeWeightDraft("6,1")).toBe("6.1"));
  it("ignores characters that aren't part of a number", () => expect(sanitizeWeightDraft("6.1kg")).toBe("6.1"));
  it("keeps only the first decimal point", () => expect(sanitizeWeightDraft("6.1.2")).toBe("6.12"));
  it("keeps a half-typed value while typing", () => expect(sanitizeWeightDraft("6.")).toBe("6."));

  it("commits a normalised number", () => {
    expect(commitWeight("6.", "3.6")).toBe("6");
    expect(commitWeight("06.10", "")).toBe("6.1");
    expect(commitWeight("0", "3.6")).toBe("0");
  });
  it("reverts an empty or bare-point draft to the previous value", () => {
    expect(commitWeight("", "6.1")).toBe("6.1");
    expect(commitWeight(".", "6.1")).toBe("6.1");
  });

  it("steps without float drift and never below 0", () => {
    expect(stepWeight("3.6", 2.5)).toBe("6.1");
    expect(stepWeight("6.1", -2.5)).toBe("3.6");
    expect(stepWeight("0.1", 0.2)).toBe("0.3");
    expect(stepWeight("1", -2.5)).toBe("0");
    expect(stepWeight("", 2.5)).toBe("2.5");
  });
});

describe("last loads (prefill)", () => {
  const row = (date: string, weights: Record<string, string> | null): LogEntry => ({
    date, done: 0, total: 14,
    sections: { shoulders: { done: 0, total: 2 }, lowerback: { done: 0, total: 4 }, proprioception: { done: 0, total: 1 } } as LogEntry["sections"],
    detail: weights === null ? undefined : { weights },
  });
  const log = [
    row("2026-12-07", { "sr-scaption": "9" }),            // today, already saved
    row("2026-12-06", { "sr-scaption": "6.1" }),
    row("2026-12-01", { "sr-scaption": "3.6", "sr-prone-t": "1.25" }),
    row("2026-07-27", null),                                // pre-detail row
  ];

  it("takes the newest load before today, per exercise", () => {
    expect(lastLoads(log, "2026-12-07")).toEqual({
      "sr-scaption": { weight: "6.1", date: "2026-12-06" },
      "sr-prone-t": { weight: "1.25", date: "2026-12-01" },
    });
  });
  it("doesn't depend on the order of the log", () => {
    expect(lastLoads([...log].reverse(), "2026-12-07")).toEqual(lastLoads(log, "2026-12-07"));
  });

  it("prefers today's value, then last time, then empty", () => {
    const last = { weight: "6.1", date: "2026-12-06" };
    expect(effectiveWeight({ setsDone: 0, weight: "8.6" }, last)).toBe("8.6");
    expect(effectiveWeight({ setsDone: 1, weight: "" }, last)).toBe("6.1");
    expect(effectiveWeight(undefined, last)).toBe("6.1");
    expect(effectiveWeight(undefined, undefined)).toBe("");
  });

  it("formats the last-time line", () => {
    expect(formatLastTime({ weight: "6.1", date: "2026-12-06" }, "kg")).toBe("last time 6.1 kg · 6 Dec");
    expect(formatLastTime({ weight: "3", date: "2026-12-06" }, "steps")).toBe("last time 3 steps · 6 Dec");
  });
});

describe("buildLogEntry — prefilled loads", () => {
  const last = { "sr-scaption": { weight: "6.1", date: "2026-12-06" }, "sr-prone-t": { weight: "3.6", date: "2026-12-06" } };
  it("logs the prefill for a done exercise whose weight wasn't touched", () => {
    expect(buildLogEntry(day({ "sr-scaption": { setsDone: 2 } }), {}, last).detail!.weights).toEqual({ "sr-scaption": "6.1" });
  });
  it("typed beats prefill", () => {
    expect(buildLogEntry(day({ "sr-scaption": { setsDone: 3, weight: "8.6" } }), {}, last).detail!.weights).toEqual({ "sr-scaption": "8.6" });
  });
  it("logs nothing for an exercise with no sets done, typed or prefilled", () => {
    expect(buildLogEntry(day({ "sr-prone-l": { setsDone: 0, weight: "3.6" } }), {}, last).detail!.weights).toEqual({});
  });
});
```

Add the new names to the file's import line.

- [ ] **Step 2: Run the tests and check they fail**

Run: `cd frontend && npx vitest run src/lib/prehabSession.test.ts`
Expected: FAIL, because the new functions aren't exported. The existing tests still pass.

- [ ] **Step 3: Implement the Interfaces above in `prehabSession.ts`**

`formatLastTime` formats the date with `new Date(date + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })`, the same as `PrehabTab.fmtDate`. `buildLogEntry` iterates `state.entries` as it does now, but filters on `setsDone >= 1` and uses `effectiveWeight(entry, last[exId])`.

- [ ] **Step 4: Run the whole suite and check it passes**

Run: `cd frontend && npx vitest run`
Expected: all pass. The 32 existing tests are unchanged, including "collects only non-empty weights".

- [ ] **Step 5: Commit**

```bash
git add frontend/src/lib/prehabSession.ts frontend/src/lib/prehabSession.test.ts
git commit -m "Prehab: weight rules (typed input, real steps, last-session prefill)"
```

---

### Task 2: Steps and units in `prehabData.ts`

**Files:**
- Modify: `frontend/src/data/prehabData.ts` (the `PrehabExercise` interface and the `shoulderrehab` exercises at lines 131-137)
- Test: `frontend/src/data/prehabData.test.ts`

**Interfaces:**
- Produces: `PrehabExercise.unit?: "kg" | "steps"` (undefined means kg). `activeExercise` already spreads `ex`, so `unit` carries through it.

- [ ] **Step 1: Write the failing test** (inside the `shoulderrehab` describe)

```ts
it("dumbbell exercises step 2.5 kg; banded IR counts steps from the anchor", () => {
  const byId = Object.fromEntries(sr.exercises.map((e) => [e.id, e]));
  for (const id of ["sr-prone-ha", "sr-prone-l", "sr-prone-t", "sr-supine-rotation", "sr-side-lying-er", "sr-scaption"]) {
    expect(byId[id].weightStep).toBe(2.5);
    expect(byId[id].unit ?? "kg").toBe("kg");
  }
  expect(byId["sr-banded-ir-90"].unit).toBe("steps");
  expect(byId["sr-banded-ir-90"].weightStep).toBe(1);
});
```

- [ ] **Step 2: Run it and check it fails**

Run: `cd frontend && npx vitest run src/data/prehabData.test.ts`
Expected: FAIL, because the prone steps are 0.5 and banded IR has no unit.

- [ ] **Step 3: Add `unit` to the interface and set the values from the Global Constraints.** Leave the tags and prescriptions unchanged.

- [ ] **Step 4: Run the whole suite and check it passes**

Run: `cd frontend && npx vitest run`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/data/prehabData.ts frontend/src/data/prehabData.test.ts
git commit -m "Prehab: real 2.5 kg dumbbell steps; banded IR in steps from anchor"
```

---

### Task 3: Wire it into the UI

**Files:**
- Modify: `frontend/src/components/WeightAdjuster.tsx`, `PrehabExerciseCard.tsx`, `PrehabProgressionCard.tsx`, `PrehabSection.tsx`, `PrehabTab.tsx`, `frontend/src/hooks/usePrehabSession.ts`

**Interfaces:**
- Consumes: Task 1 (`LastLoad`, `lastLoads`, `effectiveWeight`, `sanitizeWeightDraft`, `commitWeight`, `stepWeight`, `formatLastTime`, `buildLogEntry(state, levels, last)`) and Task 2 (`unit`).
- Produces:
  - `WeightAdjuster` props: `{ weight: string; step: number; unit: "kg" | "steps"; onWeightChange(w: string): void }`
  - Both cards take `last?: LastLoad`.
  - `PrehabSection` takes `last: Record<string, LastLoad>`.
  - `usePrehabSession().completeSession(levels, last)`

- [ ] **Step 1: `WeightAdjuster`.** Replace the number `<div>` with `<input type="text" inputMode="decimal">`. It keeps a local `draft` while focused, so the field doesn't snap back mid-typing. `onChange` runs `sanitizeWeightDraft`. On blur it runs `commitWeight(draft, weight)` and calls `onWeightChange` only if the value changed. Enter blurs the field. ± calls `onWeightChange(stepWeight(weight, ±step))`. The sub-label under the number is "kg in hand" or "steps from anchor". The aria-labels say "Increase load by {step} {kg|steps}" and "Load, {unit}, tap to type". Keep the current sizes and classes, with the input styled to match the old number (transparent background, centred, `tabular-nums`, `w-[72px]`).

- [ ] **Step 2: Cards.** In both cards, compute `const shown = effectiveWeight(entry, last)` and pass `weight={shown}` and `unit={exercise.unit ?? "kg"}` to `WeightAdjuster`. When `last` exists on a loaded card, render `formatLastTime(last, unit)` as a `text-xs text-gray-500` line under the header.

- [ ] **Step 3: Plumbing.** In `PrehabTab`, compute `const last = lastLoads(log, day.date)` and pass it to each `PrehabSection` (which passes `last[ex.id]` to its card) and to `completeSession(levels, last)`. In `usePrehabSession`, the mutation variable becomes `{ levels, last }` and goes to `buildLogEntry(day, levels, last)`.

- [ ] **Step 4: Check that types, tests and the build pass**

Run: `cd frontend && npx tsc --noEmit && npx vitest run && npm run build`
Expected: no type errors, all tests pass, the build is clean.

- [ ] **Step 5: Manual check on the local dev server** with `VITE_API_URL=https://gym-tracker-backend-v629.onrender.com npm run dev` (history GETs need no key). **Don't press Complete**: it would write today's row to the live sheet. If the backend's CORS blocks localhost, skip this step and do the same checks on the phone after deploy. Prehab tab, Shoulder Rehab open:
  - Side-lying ER shows `last time 1.25 kg · 6 Dec` and opens at 1.25 (from the live 6 Dec row). Scaption shows `last time 2.5 kg · 5 Sep`.
  - + from 1.25 gives 3.75. Typing "6,1" and tapping away gives 6.1. Clearing and tapping away puts the previous value back.
  - Banded IR shows "steps from anchor" with ± 1 and no "kg".

- [ ] **Step 6: Commit**

```bash
git add frontend/src/components frontend/src/hooks/usePrehabSession.ts
git commit -m "Prehab: type or step the load, open at last session's load"
```

---

### Task 4: Ship and verify

- [ ] **Step 1: Push to master the usual way:** `gh auth switch --user Hallam4 && gh auth setup-git`, then `git push origin master`, then `gh auth switch --user hobrien_expedia && gh auth setup-git`.
- [ ] **Step 2: Check the deploy.** Poll the live frontend `index.html`, find the `assets/index-*.js` it loads, and grep it for `steps from anchor`. Expected: a match within about 3 minutes. If not, press Manual Deploy in Render after about 8 minutes.
- [ ] **Step 3: Update the memory file** `gym-tracker.md` with one line: prehab weight entry (typed + 2.5 kg steps + prefill, banded IR in steps), the commit hash, and the deploy-verify string.
