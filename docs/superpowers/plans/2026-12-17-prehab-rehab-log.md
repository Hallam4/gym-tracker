# Prehab rehab log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Prehab tab into a set-by-set rehab log (reps or seconds, weight, side, how hard) saved as you go, with a "For Adham" phone screen.

**Architecture:** A new "Prehab Sets" Google Sheet tab holds one row per ticked set. The backend replaces one exercise's rows for one date per `PUT /api/prehab/sets`, so every send is a full, repeatable snapshot. The phone keeps the day in localStorage and pushes snapshots through a persisted one-at-a-time queue. The existing daily "Prehab" row (notes, totals) is kept and autosaved through the same queue. Pure logic lives in `frontend/src/lib/` (vitest, no DOM) and `backend/prehab_sets.py` (pytest); components stay thin.

**Tech Stack:** React 18 + TypeScript + Vite PWA + TanStack Query + Tailwind (frontend, vitest); FastAPI + Pydantic + Google Sheets API v4 via `googleapiclient` (backend, pytest); Render free tier.

**Spec:** `docs/superpowers/specs/2026-12-17-prehab-rehab-log-design.md`

## Global Constraints

- Backend runs **Python 3.11** on Render (`render.yaml` PYTHON_VERSION 3.11.0); the local venv is 3.14. No 3.12+ syntax (no `type X = ...`, no PEP 695 generics).
- Sheet tab name exactly `Prehab Sets`; header exactly `Date | Exercise ID | Exercise | Side | Set | Reps | Seconds | Weight | Unit | Effort | Saved at`.
- Side values: `R`, `L`, `""`. Effort values: `easy`, `right`, `hard`, `""`. Unit values: `kg`, `band steps`, `""`.
- Existing exercise ids never change (stored levels and old history are keyed by them). A ladder level is logged as `<id>.L<level>`, e.g. `back-ext-progression.L2`.
- GET endpoints stay open; every write needs `X-API-Key` (`_require_api_key` in `backend/main.py`).
- Dates are the phone's **local** date (`YYYY-MM-DD`), never `toISOString()` (UTC).
- UI copy, exactly: "Subscap Rehab", "Other prehab", "How hard?", "Easy", "About right", "Too hard", "Right", "Left", "last time", "saved ✓", "saving…", "not saved yet", "Finish session", "Show Adham", "For Adham", "reps not recorded", "of 7 exercises completed", "prescribed 2-3 a week". Sentence case, no em dashes.
- Old rows in the "Prehab" tab are never rewritten except today's, by date, as now.
- No weight or rep suggestions anywhere.

## Review Focus

1. **App left open overnight, then resumed:** the first tick next morning goes to the new day; anything unsent from yesterday still saves under yesterday's date. Pinned in Task 5 (`ensureDay`) and Task 6 (jobs carry their own date).
2. **Logging after midnight in summer time (00:30 BST):** the date is the local date, not UTC's previous day. Pinned in Task 5 (`localDateStr`).
3. **Backend asleep or no signal mid-session (Render cold start ~60 s):** ticks keep queueing, survive closing the app, and a set edited while its earlier send is in flight still saves the newer value. Pinned in Task 6.
4. **Odd weight input ("2,5", a half-typed "2.", an empty field):** sanitised by the existing, already-tested `sanitizeWeightDraft`/`commitWeight`; a ticked set with no weight records `""`, never `"0"`, and blank reps record `null`. Pinned in Task 5 (`exercisePayload`).
5. **Unticking the last set, or a retried send that already succeeded:** that exercise's rows for that date are removed or rewritten identically; no other date or exercise is touched. Pinned in Task 1 (`plan_exercise_replace`).

---

## File map

| File | Responsibility |
|---|---|
| `backend/models.py` (modify) | `PrehabSetIn`, `PrehabExerciseLog`, `PrehabSetRow`, `PrehabSetsResponse` |
| `backend/prehab_sets.py` (create) | Row build/parse, replace planner, save/get I/O |
| `backend/sheets_client.py` (modify) | `sheet_id`, `ensure_tab`, `delete_rows`, `delete_requests` |
| `backend/main.py` (modify) | `PUT` + `GET /api/prehab/sets` |
| `backend/test_prehab_sets.py` (create) | Tests for all of the above |
| `frontend/src/data/prehabData.ts` (modify) | `perSide`, `measure`, `target`, `group` |
| `frontend/src/lib/prehabLog.ts` (create) | Day model, prefill, done rules, payloads, local date, day roll |
| `frontend/src/lib/syncQueue.ts` (create) | Persisted send queue reducer + backoff |
| `frontend/src/lib/physioSummary.ts` (create) | Session rule, "For Adham" grouping, legacy merge, ranges |
| `frontend/src/api/gym.ts` (modify) | `putJSON`, `putPrehabSets`, `getPrehabSets`, types |
| `frontend/src/hooks/usePrehabLog.ts` (create) | Day state, rollover listeners, queue runner, status |
| `frontend/src/components/` (create) | `AmountEditor`, `EffortPicker`, `SaveStatus`, `PrehabSetTable`, `LevelHeader`, `PrehabLogCard`, `PhysioView` |
| `frontend/src/components/PrehabTab.tsx`, `PrehabSection.tsx` (modify) | New layout |
| Delete when dead | `PrehabExerciseCard.tsx`, `PrehabProgressionCard.tsx`, `SetButtonGrid.tsx`, `hooks/usePrehabSession.ts`, unused functions in `lib/prehabSession.ts` and their tests |

---

### Task 1: Set-log rows and the replace planner (backend, pure)

**Files:**
- Modify: `backend/models.py` (after `PrehabHistoryResponse`)
- Create: `backend/prehab_sets.py`
- Test: `backend/test_prehab_sets.py`

**Interfaces:**
- Produces (models):
  - `PrehabSetIn(side: Literal["R","L",""] = "", set: int (ge=1), reps: int | None = None, seconds: int | None = None, weight: str = "", unit: Literal["kg","band steps",""] = "")`
  - `PrehabExerciseLog(date: str (pattern ^\d{4}-\d{2}-\d{2}$), exercise_id: str (min_length=1), exercise: str, effort: Literal["easy","right","hard",""] = "", sets: list[PrehabSetIn] = [])`
  - `PrehabSetRow(date, exercise_id, exercise, side, set: int, reps: int | None, seconds: int | None, weight, unit, effort, saved_at: str)`
  - `PrehabSetsResponse(sets: list[PrehabSetRow])`
- Produces (`prehab_sets.py`):
  - `SETS_TAB = "Prehab Sets"`, `SETS_HEADER: list[str]` (Global Constraints)
  - `rows_for_exercise(log: PrehabExerciseLog, saved_at: str) -> list[list[str]]`: sorted R, then "", then L; then set number. `None` reps/seconds become `""`. Effort repeated on every row.
  - `parse_set_row(row: list[str]) -> PrehabSetRow | None`: `None` for header, blank or unparseable Set; missing trailing cells read as `""`.
  - `@dataclass ReplacePlan(updates: list[dict], appends: list[list[str]], deletes: list[int])`; `updates` items are `{"row", "col", "value"}` as `sheets_client.write_cells` expects.
  - `plan_exercise_replace(existing: list[list[str]], date: str, exercise_id: str, new_rows: list[list[str]]) -> ReplacePlan`: overwrite the first matching rows in place (every column), append the extra new rows, delete the leftover old matches (indices into `existing`, header included). Rows of other dates or exercises are never in the plan.

- [ ] **Step 1: Write the failing tests** in `backend/test_prehab_sets.py`:
  - `test_rows_for_exercise_orders_sides_and_sets`: a log with sets `L1, R2, R1` gives rows in order `R1, R2, L1`; each row is `[date, id, name, side, str(set), reps, seconds, weight, unit, effort, saved_at]`.
  - `test_rows_for_exercise_blank_optional_values`: `reps=None, seconds=60, weight=""` gives `"" , "60", ""` in those columns.
  - `test_parse_set_row_roundtrip_and_short_rows`: roundtrip equals the input; a row cut after `Weight` parses with `unit=""`, `effort=""`, `saved_at=""`.
  - `test_parse_set_row_rejects_header_blank_and_bad_set`: header, `[]` and a row with Set `"x"` give `None`.
  - `test_plan_replace_same_count_updates_in_place`: 2 old rows, 2 new: 22 updates, no appends, no deletes.
  - `test_plan_replace_more_rows_appends`: 1 old, 3 new: 11 updates and 2 appends.
  - `test_plan_replace_untick_last_set_deletes_only_matches`: old rows for (`2026-12-17`, `sr-scaption`) at indices 3 and 5, other rows at 1, 2, 4 (another exercise, another date); new rows `[]` gives `deletes == [3, 5]`, no updates, no appends.
  - `test_plan_replace_is_idempotent`: applying a plan to a copy of `existing` (helper in the test) and planning again with the same new rows gives only updates whose values equal the current cells.
  - `test_models_reject_bad_side_effort_date`: `PrehabExerciseLog` with `side="X"`, `effort="meh"` or `date="17/12"` raises `ValidationError`.
- [ ] **Step 2: Run** `cd backend && .venv/bin/python -m pytest test_prehab_sets.py -q`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the models and the four `prehab_sets.py` names above. No I/O in this task.
- [ ] **Step 4: Run** `.venv/bin/python -m pytest -q`. Expected: all pass (69 + 9).
- [ ] **Step 5: Commit** `git add backend/models.py backend/prehab_sets.py backend/test_prehab_sets.py && git commit -m "Prehab sets: row model and replace planner"`

### Task 2: Sheets helpers, save/get, and the endpoints (backend, I/O)

**Files:**
- Modify: `backend/sheets_client.py`, `backend/prehab_sets.py`, `backend/main.py`
- Test: `backend/test_prehab_sets.py`

**Interfaces:**
- Consumes: Task 1 names.
- Produces (`sheets_client.py`):
  - `sheet_id(tab_name: str) -> int | None`: from `spreadsheets().get(spreadsheetId=..., fields="sheets.properties(sheetId,title)")`, cached in a module dict; one refresh on a miss.
  - `ensure_tab(tab_name: str, header: list[str]) -> None`: `addSheet` if missing (then cache the new id), then append the header if the tab has no rows.
  - `delete_requests(sheet_id: int, indices: list[int]) -> list[dict]`: pure; one `deleteDimension` per index, **descending**, `{"range": {"sheetId", "dimension": "ROWS", "startIndex": i, "endIndex": i + 1}}`.
  - `delete_rows(tab_name: str, indices: list[int]) -> None`: no-op on `[]`; `batchUpdate` with `delete_requests`; pops the tab from `_cache`.
- Produces (`prehab_sets.py`):
  - `save_exercise_log(log: PrehabExerciseLog, now: datetime | None = None) -> None`: under a module `threading.Lock`: `ensure_tab`, `fetch_tab`, plan, then `write_cells(updates)`, `delete_rows(deletes)`, `append_rows(appends)` in that order. `saved_at` = `now` (default UTC now) as ISO seconds with `Z`.
  - `get_sets(date_from: str | None, date_to: str | None) -> list[PrehabSetRow]`: `[]` if `sheet_id(SETS_TAB)` is `None`; otherwise parsed rows within the inclusive range, sorted by `(date, exercise_id, side order, set)`. Errors propagate (the endpoint turns them into 500), so a broken read never looks like "no sessions".
- Produces (`main.py`):
  - `PUT /api/prehab/sets` body `PrehabExerciseLog`, `dependencies=[Depends(_require_api_key)]`, returns `{"status": "ok"}`.
  - `GET /api/prehab/sets?from=YYYY-MM-DD&to=YYYY-MM-DD` (both optional; `Query(None, alias="from")`) returns `PrehabSetsResponse`.

- [ ] **Step 1: Write the failing tests** (monkeypatch `prehab_sets.sheets_client.*`, as `test_prehab.py` does):
  - `test_delete_requests_descending`: indices `[3, 9, 5]` give startIndex order `9, 5, 3`.
  - `test_save_exercise_log_order_of_calls`: fake `fetch_tab` returns header + 2 matching rows, log has 1 set; recorded calls are `ensure_tab`, `fetch_tab`, `write_cells` (11 updates), `delete_rows([2])`, and no `append_rows` (or `append_rows([])` skipped).
  - `test_save_exercise_log_stamps_saved_at`: `now=datetime(2026,12,17,9,5,tzinfo=timezone.utc)` puts `"2026-12-17T09:05:00Z"` in column 10.
  - `test_get_sets_missing_tab_is_empty`: `sheet_id` returns `None`, so `get_sets` is `[]` and `fetch_tab` is not called.
  - `test_get_sets_filters_inclusive_range_and_sorts`: rows on 15, 16, 17 Dec with `from=2026-12-16&to=2026-12-17` return only 16 and 17, R before L.
  - `test_put_prehab_sets_endpoint` and `test_get_prehab_sets_endpoint`: TestClient with `_require_api_key` overridden (copy the pattern in `test_prehab.py::test_complete_prehab_endpoint`); PUT returns `{"status": "ok"}` and passes the parsed log through; GET maps `from`/`to` to the function's arguments.
  - `test_put_prehab_sets_requires_key`: without the override and without the header, PUT returns 401.
- [ ] **Step 2: Run** `.venv/bin/python -m pytest test_prehab_sets.py -q`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the names above.
- [ ] **Step 4: Run** `.venv/bin/python -m pytest -q`. Expected: all pass.
- [ ] **Step 5: Commit** `git commit -am "Prehab sets: sheets helpers, save/get, PUT and GET endpoints"` (add the test file if new hunks are unstaged).

### Task 3: Exercise data gains sides, measure, target and group

**Files:**
- Modify: `frontend/src/data/prehabData.ts`, `frontend/src/data/prehabData.test.ts`

**Interfaces:**
- Produces: on `PrehabExercise` and `PrehabLevel`: `perSide?: boolean`, `measure?: "reps" | "seconds" | "none"`, `target?: number`. On `PrehabSectionDef`: `group: "main" | "other"`. Helper `measureOf(ex: { kind: ExerciseKind; measure?: "reps" | "seconds" | "none" }): "reps" | "seconds" | "none"` (explicit `measure`, else `hold` → seconds, else reps). `"none"` = a tick only, no amount (the rotation check). `activeExercise` in `lib/prehabSession.ts` also copies `perSide`, `measure`, `target` from the level.
- Values (from the spec and the exercise prescriptions):

| Exercise | perSide | measure | target |
|---|---|---|---|
| sr-prone-ha, sr-prone-l, sr-prone-t | no | reps | 10 |
| sr-supine-rotation, sr-side-lying-er, sr-scaption, sr-banded-ir-90 | **yes** | reps | 10 |
| outer-hip-drop-set (loaded) | **yes** | seconds | 90 |
| split-squat-hold | **yes** | seconds | 60 |
| deep-squat-hold | no | seconds | 60 |
| single-leg-stand | **yes** | seconds | 30 |
| back-ext L1 / L2 / L3 / L4 / L5 | no / **yes** / no / **yes** / no | seconds / seconds / reps / reps / reps | none (build-to levels) |
| Pack and Pull levels | no | from kind | none |
| shoulder-rotation-assessment (all 3 levels) | no | **none** (tick only) | none |

`shoulderrehab` is `group: "main"`; every other section is `group: "other"`.

- [ ] **Step 1: Write the failing tests** in `prehabData.test.ts`:
  - `"Adham's 4-7 are per side, 1-3 are not"`: ids and flags as in the table.
  - `"Adham's exercises are 3 x 10 reps"`: all 7 have `sets 3`, `measureOf` reps, `target 10`.
  - `"only shoulderrehab is in the main group"`.
  - `"back-extension L2 and L4 are per side"` (via `activeExercise(def, 2).perSide`).
  - `"measureOf defaults hold to seconds"`.
  - `"the rotation check is tick only"`: every level of `shoulder-rotation-assessment` has `measureOf` `"none"`.
  Keep the existing tests (ids, counts) passing unchanged.
- [ ] **Step 2: Run** `npx vitest run src/data`. Expected: FAIL.
- [ ] **Step 3: Implement** the fields, the table values, `measureOf`, and the `activeExercise` copy.
- [ ] **Step 4: Run** `npx vitest run && npx tsc --noEmit`. Expected: all pass, no type errors.
- [ ] **Step 5: Commit** `git commit -am "Prehab data: sides, measure, target, main/other group"`

### Task 4: Wire types and API calls

**Files:**
- Modify: `frontend/src/api/gym.ts`

**Interfaces:**
- Produces: `putJSON<T>(url: string, body: unknown): Promise<T>` (same headers as `postJSON`, method `PUT`); types mirroring Task 1: `PrehabSetIn`, `PrehabExerciseLogReq`, `PrehabSetRow`, `PrehabSetsResponse`; `api.putPrehabSets(body: PrehabExerciseLogReq)`, `api.getPrehabSets(from?: string, to?: string)` (query `from`, `to`), and `getPrehabHistory(limit)` callers can pass 200.

- [ ] **Step 1:** Add the names above. Field names match the backend exactly (`exercise_id`, `saved_at`).
- [ ] **Step 2: Run** `npx tsc --noEmit`. Expected: clean.
- [ ] **Step 3: Commit** `git commit -am "API: prehab sets types and calls"`

### Task 5: The day model (pure)

**Files:**
- Create: `frontend/src/lib/prehabLog.ts`, `frontend/src/lib/prehabLog.test.ts`

**Interfaces:**
- Consumes: Task 3 data, Task 4 types, `sanitizeWeightDraft`, `commitWeight`, `stepWeight`, `lastLoads`, `LogEntry` from `lib/prehabSession.ts`.
- Produces:
  - `type Side = "R" | "L" | ""`, `type Effort = "easy" | "right" | "hard"`
  - `interface SetEntry { done: boolean; amount: string; weight: string }` (only for rows the user touched; `amount` = reps or seconds as typed)
  - `interface ExerciseDay { effort?: Effort; sets: Record<string, SetEntry> }` keyed by `rowKey(side, set)` = `` `${side}:${set}` ``
  - `interface LogDay { date: string; exercises: Record<string, ExerciseDay>; notes: string }` keyed by `logId`
  - `localDateStr(d?: Date): string`
  - `logId(exId: string, level: number | null): string` (`level` only for exercises with `levels`: `` `${exId}.L${level}` ``)
  - `ensureDay(day: LogDay, today: string): LogDay` (same day: same object; else a fresh day)
  - `sidesOf(ex): Side[]` (`["R", "L"]` if `perSide`, else `[""]`); `countedSide(ex): Side` (`"R"` if `perSide`, else `""`)
  - `interface LastSet { weight: string; amount: string; date: string }`; `lastSets(rows: PrehabSetRow[], before: string): Record<string, LastSet>` keyed `` `${exercise_id}|${side}:${set}` ``, newest date before `before`
  - `interface RowView { key: string; side: Side; set: number; last: string; weight: string; amount: string; done: boolean }`
  - `rowsFor(ex, id: string, day: ExerciseDay | undefined, last: Record<string, LastSet>, legacy: Record<string, LastLoad>): RowView[]`. Weight prefill order: today's typed value; last time same exercise, side and set; last time same exercise and side, highest set; the old daily-row load (`lastLoads`, only for side `R` or `""`, keyed by the plain `exId`); the effective weight of the set above; `""`. Amount prefill: typed; else `target`; else `""`. `last` text: `"2.5 x 10"`, `"60 s"`, `"2.5 x 60 s"`, or `"-"`.
  - `isLogDone(ex, rows: RowView[]): boolean` (every set of `countedSide` done)
  - `exercisePayload(date, ex, id, name, day, rows): PrehabExerciseLogReq` (ticked rows only, effective values; `reps` or `seconds` by `measureOf` (both `null` for `"none"`), parsed to int or `null` if blank; weight `""` when the active level is not `loaded`; unit `"kg"`, `"band steps"` for `unit: "steps"`, `""` when not loaded)
  - `mainProgress(day, levels, last, legacy): { done: number; total: number }` (Subscap Rehab, out of 7); `sectionDone(sectionId, ...)` the same per section
  - `dayRowPayload(day, levels, last, legacy): PrehabCompleteRequest` (the existing daily row: `sections` = the three old columns, `done/total` = `mainProgress`, `notes`, `detail.shoulderrehab` = `mainProgress`, `detail.weights` = `{}`)

- [ ] **Step 1: Write the failing tests** in `prehabLog.test.ts`:
  - `"localDateStr uses the local date after midnight"`: `localDateStr(new Date(2026, 5, 1, 0, 30))` is `"2026-06-01"`.
  - `"ensureDay keeps today and starts fresh on a new day"`: same date returns the same object; a stale day returns `{ date: today, exercises: {}, notes: "" }`.
  - `"rowsFor gives Right then Left for sided exercises"`: `sr-side-lying-er` has 6 rows, keys `R:1..R:3, L:1..L:3`; `sr-prone-ha` has 3 rows `:1..:3`.
  - `"weight prefill order"`: one case per rule in the order above, including the legacy load used for `R` but not `L`, and the set above used when nothing else exists.
  - `"amount prefill is the target, typed wins"`: untouched `sr-scaption` shows `"10"`; typed `"8"` shows `"8"`.
  - `"last column text"`: `"2.5 x 10"`, `"60 s"`, `"-"`.
  - `"done counts the right side only"`: all 3 `R` ticked and no `L` ticked gives done; 3 `L` ticked only gives not done.
  - `"payload has ticked sets only, effective values"`: untouched prefilled row ticked records the prefill; unticked typed row is absent.
  - `"payload keeps a blank weight blank"`: ticked with weight `""` records `weight: ""`, not `"0"`; reps `""` records `reps: null`.
  - `"payload unit mapping"`: banded IR records `"band steps"`; a bodyweight back-ext level records weight `""` and unit `""`.
  - `"ladder levels log under their own id"`: `logId("back-ext-progression", 2)` is `"back-ext-progression.L2"`; non-ladder `logId("sr-scaption", null)` is `"sr-scaption"`.
  - `"mainProgress is out of 7 and ignores other prehab"`.
  - `"dayRowPayload keeps the old columns and has no weights"`.
- [ ] **Step 2: Run** `npx vitest run src/lib/prehabLog.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the names above in `prehabLog.ts`.
- [ ] **Step 4: Run** `npx vitest run && npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: Commit** `git add src/lib/prehabLog.ts src/lib/prehabLog.test.ts && git commit -m "Prehab log: day model, prefill, done rules, payloads"`

### Task 6: The send queue (pure)

**Files:**
- Create: `frontend/src/lib/syncQueue.ts`, `frontend/src/lib/syncQueue.test.ts`

**Interfaces:**
- Consumes: Task 4 request types.
- Produces:
  - `type Job = { key: string; version: number; kind: "sets"; body: PrehabExerciseLogReq } | { key: string; version: number; kind: "day"; body: PrehabCompleteRequest }`; `key` = `` `${date}|${exercise_id}` `` or `` `${date}|day` ``; the date always comes from the body, never from "today".
  - `interface Queue { jobs: Job[]; inFlight: { key: string; version: number } | null; failures: number; nextAttemptAt: number }`
  - `emptyQueue(): Queue`
  - `enqueue(q, job: Omit<Job, "version">): Queue`: a queued job with the same key that is not in flight is replaced in place; if the same key is in flight, the new job goes at the end; `version` = max seen + 1.
  - `takeNext(q, now: number): { q: Queue; job: Job | null }`: `null` if something is in flight, the queue is empty, or `now < nextAttemptAt`.
  - `markSent(q, job): Queue` (removes exactly that key and version, clears `inFlight`, resets `failures`)
  - `markFailed(q, job, now): Queue` (job stays first; `failures + 1`; `nextAttemptAt = now + backoffMs(failures)`)
  - `backoffMs(failures: number): number` = `min(60000, 2000 * 2 ** (failures - 1))`
  - `retryNow(q): Queue` (sets `nextAttemptAt` to 0; used on focus and `online`)
  - `status(q): "saved" | "saving" | "not saved yet"` (empty: saved; in flight and no failures: saving; otherwise not saved yet)
  - `serialize(q): string` / `deserialize(s: string | null): Queue` (bad or null input gives `emptyQueue()`; a persisted `inFlight` is cleared so the job is resent after a reload)

- [ ] **Step 1: Write the failing tests**:
  - `"enqueue replaces a waiting job with the same key"`.
  - `"an edit while its earlier send is in flight is kept and sent after"`: take job v1, enqueue the same key, `markSent(v1)`; the queue still holds v2.
  - `"jobs keep their own date"`: a job for `2026-12-16` enqueued after `ensureDay` rolled to the 17th keeps key `2026-12-16|...`.
  - `"failures back off 2 s, 4 s, 8 s, capped at 60 s"`.
  - `"takeNext waits for the backoff, retryNow skips it"`.
  - `"status"`: three cases.
  - `"survives a reload"`: `deserialize(serialize(q))` keeps the jobs and clears `inFlight`; `deserialize("junk")` and `deserialize(null)` are empty.
- [ ] **Step 2: Run** `npx vitest run src/lib/syncQueue.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run`. Expected: all pass.
- [ ] **Step 5: Commit** `git add src/lib/syncQueue.ts src/lib/syncQueue.test.ts && git commit -m "Prehab log: persisted send queue with backoff"`

### Task 7: The "For Adham" summary (pure)

**Files:**
- Create: `frontend/src/lib/physioSummary.ts`, `frontend/src/lib/physioSummary.test.ts`

**Interfaces:**
- Consumes: `PrehabSetRow` (Task 4), `Side` (Task 5, `lib/prehabLog.ts`), `LogEntry` and `weekStartMonday` (`lib/prehabSession.ts`), `PREHAB_SECTIONS`.
- Produces:
  - `rangeFor(preset: "2w" | "4w" | "since-programme" | "custom", today: string, custom?: string): { from: string; to: string }` (`2w` = today minus 13 days, `4w` = minus 27, `since-programme` = `"2026-08-12"`, `custom` = the picked date)
  - `isRehabSessionDay(date, setRows, legacy?: LogEntry): boolean` (any set row whose `exercise_id` starts `sr-`; else legacy `detail.shoulderrehab.done > 0` or any `sr-` key in `detail.weights`)
  - `sessionsThisWeek(today, setRows, legacy): number` (Monday to Sunday; reuse `weekStartMonday`)
  - `interface SummaryLine { date: string; legacy: boolean; sides: { side: Side; weightText: string; amounts: string[] }[]; effort: string }`
  - `interface PhysioSummary { from: string; to: string; sessions: { date: string; completed: number; legacy: boolean }[]; perWeek: number; rehab: { id: string; name: string; lines: SummaryLine[] }[]; other: { id: string; name: string; lines: SummaryLine[] }[]; notes: { date: string; text: string }[] }`
  - `buildPhysioSummary(setRows, legacy: LogEntry[], from, to): PhysioSummary`: rehab in Adham's order; other prehab only if logged; lines newest first; a date with any set row uses set rows only; a legacy line shows the saved weight and `weightText` + `"reps not recorded"`; `completed` for a legacy session = `detail.shoulderrehab.done`, for a logged session = the number of Adham exercises done that day; `perWeek` = sessions divided by (days in range / 7), at least 1 week, one decimal.
  - Text rules: same weight on every set gives `"2.5 kg"`, else `"2.5 2.5 2.0 kg"`; band gives `"3 band steps"`; blank weight gives `""`; seconds amounts render `"60s"`; effort `easy` / `right` / `hard` renders "easy" / "about right" / "too hard".

- [ ] **Step 1: Write the failing tests**:
  - `"ranges"`: the four presets, from `today = "2026-12-17"`.
  - `"session rule"`: set rows only; legacy done > 0; legacy with only an `sr-` weight; legacy with `0/7` and no weights is not a session (the 15 Dec row).
  - `"a date with set rows ignores its legacy row"`.
  - `"legacy lines say reps not recorded and show only the saved weight"`.
  - `"weight text"`: same, mixed, band, blank.
  - `"per week"`: 6 sessions over 28 days is `1.5`; 1 session over 3 days is `1` (minimum one week).
  - `"other prehab appears only if logged in range"`.
  - `"notes come from daily rows in range"`.
  - `"sessionsThisWeek counts Monday to Sunday"`.
- [ ] **Step 2: Run** `npx vitest run src/lib/physioSummary.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run`. Expected: all pass.
- [ ] **Step 5: Commit** `git add src/lib/physioSummary.* && git commit -m "Prehab log: For Adham summary and session rule"`

### Task 8: The hook and the new tab

**Files:**
- Create: `frontend/src/hooks/usePrehabLog.ts`; components `AmountEditor.tsx`, `EffortPicker.tsx`, `SaveStatus.tsx`, `PrehabSetTable.tsx`, `LevelHeader.tsx`, `PrehabLogCard.tsx`
- Modify: `frontend/src/components/PrehabTab.tsx`, `frontend/src/components/PrehabSection.tsx`, `frontend/version.json` (0.172.0 to 0.173.0)
- Delete (after grep shows no users): `PrehabExerciseCard.tsx`, `PrehabProgressionCard.tsx` (its stepper, ladder and Action/Purpose/Goal move to `LevelHeader`), `SetButtonGrid.tsx`, `hooks/usePrehabSession.ts`, and functions in `lib/prehabSession.ts` with no remaining users (with their tests)

**Interfaces:**
- Consumes: Tasks 3 to 7; `useSessionTimer` (`startRest`, `resetStopwatch`), `usePrehabLevels`, `WeightAdjuster`, `SessionTimer`, `Toast`.
- `usePrehabLog()` returns `{ day, setRows, legacy, status, setAmount(id, key, v), setWeight(id, key, v), toggleSet(id, key), setEffort(id, e?), setNotes(text), flush() }`:
  - localStorage keys `gym-prehab-v3-day` (the `LogDay`) and `gym-prehab-v3-queue` (`serialize`); the old `gym-prehab-v2-today` key is left alone.
  - Every mutator first runs `ensureDay(day, localDateStr())`. A `visibilitychange` (to visible) and `focus` listener also runs it and calls `retryNow`; `online` calls `retryNow`.
  - After a mutation that changes a ticked set or the effort: enqueue a `sets` job with `exercisePayload`. Notes or done-count changes: enqueue a `day` job with `dayRowPayload`, debounced 2 s, only if the day has a ticked set, notes, or a day job was already sent today.
  - A runner effect sends `takeNext` one job at a time (`api.putPrehabSets` / `api.completePrehab`), then `markSent` or `markFailed`, and schedules the next attempt; on a sent `sets` job it invalidates the `prehab-sets` query.
  - Queries: `["prehab-sets"]` = `api.getPrehabSets(<today minus 120 days>)`; `["prehab-history"]` = `api.getPrehabHistory(200)`.
- Layout as in the spec: `SaveStatus` pill beside "Subscap Rehab x/7" and "this week x/3"; the main group's cards; a folded "Other prehab" holding the other sections (each with its own count); notes; "Finish session" (calls `flush()` and `timer.resetStopwatch()`); "Show Adham" (opens Task 9's view); the Recent log showing "Rehab x/7" per day plus notes.
- `PrehabSetTable`: a header row "last time | kg (or the unit word) | reps (or s)"; Right then Left blocks for sided exercises. Tapping a weight opens `WeightAdjuster` for that row below it (one row open at a time). Tapping an amount opens `AmountEditor` (− / input / +, integer, step 1 for reps and 5 for seconds). The tick toggles the set. A tick on a `loaded` or `reps` exercise starts the rest timer, as now.
- `EffortPicker`: "How hard?" with "Easy", "About right", "Too hard"; tapping the selected one clears it.

- [ ] **Step 1:** Build the hook and components to the interfaces above; replace the old cards in `PrehabSection`/`PrehabTab`; bump `version.json`.
- [ ] **Step 2:** Delete the dead files and functions. Run `grep -rn -E "PrehabExerciseCard|PrehabProgressionCard|SetButtonGrid|usePrehabSession" src`. Expected: no matches.
- [ ] **Step 3: Run** `npx vitest run && npm run build`. Expected: all tests pass, `tsc` and the build are clean.
- [ ] **Step 4: Commit** `git add -A src version.json && git commit -m "Prehab tab: set-by-set cards, sides, effort, autosave"`

### Task 9: The "For Adham" screen

**Files:**
- Create: `frontend/src/components/PhysioView.tsx`
- Modify: `frontend/src/components/PrehabTab.tsx`

**Interfaces:**
- Consumes: `buildPhysioSummary`, `rangeFor` (Task 7); the `prehab-sets` and `prehab-history` queries (Task 8; this view fetches `api.getPrehabSets(from, to)` for its own range).
- `PhysioView({ onClose }: { onClose: () => void })`: a full-screen overlay. Heading "For Adham", preset buttons (2 weeks, 4 weeks, since 12 Aug, pick a date with `<input type="date">`; default 4 weeks); the line "Subscap Rehab · N sessions · X a week (prescribed 2-3 a week)"; the sessions list (date · "N of 7 exercises completed" · "reps not recorded" for legacy); one block per rehab exercise, then "Other prehab", then "Notes". Text is at least 16px with high contrast. A failed fetch shows "Couldn't load the log. Check your connection." and never an empty "0 sessions".

- [ ] **Step 1:** Build `PhysioView` and the "Show Adham" button that opens it.
- [ ] **Step 2: Run** `npx vitest run && npm run build`. Expected: clean.
- [ ] **Step 3: Commit** `git commit -am "Prehab: For Adham screen"`

### Task 10: Check in a browser, deploy, check live (controller, not a subagent)

- [ ] **Step 1: Local browser check** (recipe in memory `gym-tracker.md`: a scratch Vite config that `mergeConfig`s the repo config and proxies `/api` to Render; headless Chrome via `playwright-core`, `channel: "chrome"`; route-abort `PUT /api/prehab/sets` and `POST /api/prehab/complete`). Check, with screenshots: Right and Left rows on Side-Lying ER; tick, untick; type "2,5" as a weight; set effort; the pill reads "not saved yet" while writes are blocked; reload keeps everything; moving the clock to the next day (`page.clock`) starts a fresh day and the blocked jobs keep yesterday's date; "Show Adham" lists the Aug to Dec sessions marked "reps not recorded".
- [ ] **Step 2: Whole-branch review**, then fix anything it finds.
- [ ] **Step 3: Deploy:** merge `feat/prehab-rehab-log` into `master` and push with the Hallam4 switch (memory `github-auth.md`), then switch back to `hobrien_expedia`.
- [ ] **Step 4: Live check:** wake the backend (`curl --max-time 90 .../health`), `PUT /api/prehab/sets` a test exercise dated `2000-01-01` with the API key, `GET /api/prehab/sets?from=2000-01-01&to=2000-01-01` shows it, `PUT` it again with `sets: []`, `GET` shows none. The `Prehab Sets` tab now exists with its header. Grep the live frontend bundle for `For Adham`.
- [ ] **Step 5:** Update memory `gym-tracker.md` with what shipped and the commit.
