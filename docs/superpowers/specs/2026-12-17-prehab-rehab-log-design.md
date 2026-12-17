# Prehab rebuild: a real rehab log you can show Adham (design)

Date: 2026-12-17 · Size: a project (new sheet tab, new endpoints, new cards, a physio screen) · Approved by the user in plan mode, 17 Dec 2026. Builder check run; its three questions are answered below (± weight buttons kept, one-leg exercises sided, older sessions shown marked).

## Context

You want the Prehab tab rebuilt from the beginning as a proper training log: every set's reps and weight recorded, not ticks. Today the tab stores a tick count and one weight per exercise per day (one sheet row per day, weights packed into a JSON "Detail" cell). There are no reps, no per-side numbers and no record of how hard it felt.

What you actually do: since August, almost only Adham's 7 "Subscap Rehab" exercises (PhysiApp `hjixuzwx`, 3 x 10, 1 s hold, 2-3 times a week). In December it's been 1-2 of them per session at 1-2.5 kg. The Pack, Pull, back, hip and balance cards haven't been logged since July.

Two known bugs also break "an accurate record": ticks you never press Complete on are wiped next morning, and an app left open overnight saves today's sets against yesterday's date.

## What you decided (17 Dec)

| Question | Your answer |
|---|---|
| What the numbers are for | **An accurate record + something to show Adham.** No weight suggestions, no coaching. |
| Old cards | **Adham first, the rest below**, folded away, recorded the same way. The main score is Adham's 7 only (no more 7/14). |
| What else to record | **Left and right separately** (one-arm exercises) and **how hard it felt**. No pain score, no saved "changes I made". |
| How Adham sees it | **A screen on your phone.** |
| How it's built | **A: a new set-by-set tab in the Google Sheet**, one row per set, saved as you log. |
| Sessions from before the rebuild | **Include them on the Adham screen, marked "reps not recorded"**, and count them in the sessions-per-week figure. |

## Goals / non-goals / anti-goals

- **Goals:** every set's reps (or seconds) and weight, per side where it applies; how hard each exercise felt; nothing lost if you never press a button; a phone screen that shows Adham what you did over a date range.
- **Non-goals:** weight or rep suggestions, charts, pain scores, PDF or text export, changing the gym (Today) tab.
- **Anti-goals:** a set logged against the wrong day; a lost session; numbers in the record you didn't enter (prefills only count once you tick the set).

## Approaches (you picked A)

- **A. New set-by-set log (chosen).** New "Prehab Sets" tab, one row per set. Readable sheet, simple physio screen. Most work.
- B. Pack it into the daily row's Detail cell. Least work, unreadable sheet. Rejected.
- C. Run rehab through the gym tab. Gym log has one weight per exercise, no sides, no effort; rehab would count in gym streaks and the U1/L1/U2/L2 rotation. Rejected.

## Design

### The tab

```
Daily Prehab                                   17 Dec
[ clock ]
Subscap Rehab  ███████░░░  5/7     this week 2/3      saved ✓
  1 Prone Horizontal Abduction ...
  ...
  7 Banded IR @90°
▸ Other prehab  (Pack, Pull, Back Extension, hips, balance, rotation check)
Notes  [ .......................... ]   (saved as you type)
[ Finish session ]          [ Show Adham ]
Recent log
```

### An exercise card

```
Side-Lying ER                                3 x 10 · 1 s hold
How hard?   ( Easy ) ( About right ) ( Too hard )
RIGHT              last time      kg     reps
  Set 1            2.5 x 10       2.5     10     [✓]
  Set 2            2.5 x 10       2.5     10     [✓]
  Set 3            2.5 x 8        2.5      8     [ ]
LEFT
  Set 1            -              2.5     10     [ ]
  ...
```

- Each set row: weight and reps (or seconds for holds), then a tick. Ticking saves the set; un-ticking removes it.
- Tapping a set's weight opens the existing − / type / + control (`WeightAdjuster`) for that set, at the real step (2.5 kg dumbbells, 1 band step, 0.5 kg ankle weight), as agreed on 7 Dec. Reps and seconds are tap-to-type with − / +.
- Prefills: weight from the same exercise, side and set last session (else the set above, else blank); reps from the prescription (10); holds from the level's target seconds. A prefill is only recorded once you tick the set.
- "last time" column: what you did on that set last session. Shown, never suggested.
- **Sides:** exercises 4-7 (Supine IR/ER @90°, Side-Lying ER, Scaption, Banded IR @90°) show Right then Left; Adham's sheet says "affected arm" for these, so Left is optional. Exercises 1-3 (prone, both arms at once) are one block. In Other prehab, the one-leg exercises get sides too: Single-Leg Stand, Split-Squat Hold, Outer Hip Drop Set, and back-extension levels 2 and 4.
- The Shoulder Rotation Check stays as it is (ticks only); its angles go in the notes.
- Units: kg for dumbbells ("kg in hand"), band steps from the anchor for Banded IR, kg on ankle for the hip drop set (kept from 7 Dec).
- How hard: one choice per exercise, saved with its sets.

### Saving

- Every change to an exercise (tick, untick, weight or reps of a ticked set, effort) sends that exercise's whole state for the day to the backend, which replaces that exercise's rows for that date. Repeating a send is harmless.
- Sends go one at a time from a queue kept on the phone, retried until they succeed (Render's free tier sleeps; the first send can take 60 s). A pill shows "saved ✓", "saving..." or "not saved yet". The pill sits in the floating clock dock, so it stays visible while scrolling (amended 17 Dec after the final review; the mockup above shows it in the summary row).
- The daily row in the existing "Prehab" tab (notes, totals) is also saved automatically. "Complete Session" becomes "Finish session": it stops the clock; it is no longer needed to save.
- The day is checked whenever the app comes back to the screen and before every send. A new day starts a fresh session; anything unsent from yesterday still goes to yesterday's date.

### "Prehab Sets" sheet tab (new)

`Date | Exercise ID | Exercise | Side | Set | Reps | Seconds | Weight | Unit | Effort | Saved at`

- Side: R, L or blank (both arms / not sided). Unit: kg, band steps or blank (bodyweight). Effort: easy, right, hard or blank, repeated on each row of that exercise.
- Created automatically with its header if missing.

### "For Adham" screen

```
For Adham                       from [ 4 weeks ago ▾ ] to today
Subscap Rehab · 6 sessions · 1.5 a week (prescribed 2-3)
1. Prone Horizontal Abduction
   8 Jan    2.5 kg   10 10 8                 too hard
   5 Jan    2.0 kg   10 10 10                about right
   16 Dec   1 kg     reps not recorded
4. Supine IR/ER @90°
   8 Jan    R 2.5 kg 10 10 10 · L 2.5 kg 10 10 10   about right
   16 Dec   2 kg     reps not recorded
...
Other prehab (only if logged in the range)
Notes
   5 Jan    Prone abduction too hard at 2.5
```

- Date range presets: 2 weeks, 4 weeks, since 12 Aug (programme start), or a picked date. Large, high-contrast text for handing over the phone.
- Weights shown once per side when every set used the same weight, else per set ("2.5 2.5 2.0 kg").
- **Older sessions** (daily rows from before the set log): shown in the same lists from `/api/prehab/history`, marked "reps not recorded". They show only what was saved: the exercise's weight if one was logged, and the session's "N of 7 exercises completed". Old rows never recorded sets per exercise, so none are shown. A date that has set-log rows uses those for its session count and for the exercises they cover; an Adham exercise with a weight in that date's daily row but no set rows still gets an old-style "reps not recorded" line (changeover day, amended 17 Dec after the final review).
- **A session** = a day with at least one Adham set logged (or, for older rows, rehab done > 0 or an Adham weight saved). The same rule drives "this week x/3" (Monday to Sunday) and "x a week" on the Adham screen.

## My calls (flagged so you can change them)

1. "Done" for a sided exercise = all prescribed sets ticked on the **Right**; Left is extra.
2. How hard is per exercise, not per side.
3. Old daily rows stay as they are. The daily row keeps its columns; its Total becomes Adham's x/7.
4. Scaption is treated as one arm at a time (the sheet says "lift your arm"). The Outer Hip Drop Set is treated as one leg at a time.
5. The rotation check isn't given a degrees column. If you want angles logged later, a column can be added at the end of the sheet without breaking old rows.

## Implementation steps

Built test-first, as before. Pure logic in `lib/` (vitest has no DOM), thin components.

1. **Backend, pure logic:** new `backend/prehab_sets.py`: header, `rows_for_exercise(req)`, `parse_set_row`, and `plan_exercise_replace(existing_rows, date, exercise_id, new_rows)` returning cell updates, appends and row deletions. Tests: new `backend/test_prehab_sets.py`.
2. **Sheets client** (`backend/sheets_client.py`): `ensure_tab(name, header)` (adds the tab if missing), `delete_rows(tab, indices)` (Sheets `deleteDimension`, bottom-up, sheet id looked up and cached). Reuse `fetch_tab`, `write_cells`, `append_rows` and the cache invalidation.
3. **Models + routes** (`backend/models.py`, `backend/main.py`): `PUT /api/prehab/sets` (API key, body = date, exercise id and name, effort, sets) and `GET /api/prehab/sets?from=&to=` (open, like the other GETs). Existing `/api/prehab/complete` + `/history` stay for the daily row.
4. **Exercise data** (`frontend/src/data/prehabData.ts`): add `perSide`, `measure: "reps" | "seconds"` and a numeric `target` to exercises and levels; mark exercises 4-7 `perSide`; group the old sections under "Other prehab".
5. **Log logic** (new `frontend/src/lib/prehabLog.ts` + tests): set-row state, prefill from the set log, done rules, the payload for one exercise, the send queue (pure reducer), the session rule, and physio summary grouping that merges set-log rows with older daily rows. Reuse `sanitizeWeightDraft`, `commitWeight`, `stepWeight` and the unit/label helpers from `lib/prehabSession.ts`, and keep `weightStep` on the exercise data.
6. **Hooks:** new `usePrehabLog` (day state in localStorage, day check on focus/visibility and before sends, queue with retry and status) replacing the write path in `hooks/usePrehabSession.ts`; daily-row autosave (debounced). Keep `usePrehabLevels`, `useSessionTimer`.
7. **Components:** new `PrehabSetTable`, `EffortPicker`, `SaveStatus`, `PhysioView`; a new `PrehabLogCard` replacing `PrehabExerciseCard` and the logging half of `PrehabProgressionCard` (keep its level stepper and ladder). Keep and reuse `WeightAdjuster` for the per-set weight editor. Update `PrehabTab.tsx`, `PrehabSection.tsx`; rest timer still starts on a ticked set. Remove what becomes dead, such as `SetButtonGrid` (it's only used by prehab; grep to confirm).
8. **Write the spec** to `docs/superpowers/specs/2026-12-17-prehab-rehab-log-design.md` and the step plan to `docs/superpowers/plans/`, committed with the work.

## Verification (for the plan)

- `cd backend && .venv/bin/python -m pytest` and `cd frontend && npm test && npm run build`: all pass, `tsc` clean.
- Browser check with the local recipe (Vite dev server proxied to Render, headless Chrome via playwright-core, writes blocked): log sets on both sides, untick, change weight and effort, reload (state kept), simulate the next day, open "For Adham".
- After deploy: send a test exercise dated 2000-01-01 to the live API, confirm its rows in "Prehab Sets", then send it empty and confirm they're gone. Grep the live bundle for "For Adham". Your first real session is the final check.
- Deploy = push to master the usual way (Hallam4 account switch), then confirm both Render services updated.
