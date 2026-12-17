"""Prehab set log: one row per ticked exercise set in the "Prehab Sets" tab.

Pure row build/parse helpers and the replace planner. No Google Sheets I/O here.
A row is: Date | Exercise ID | Exercise | Side | Set | Reps | Seconds | Weight |
Unit | Effort | Saved at. Saving an exercise replaces all rows for (date, exercise).
"""
import threading
from dataclasses import dataclass, field
from datetime import datetime, timezone

import sheets_client
from models import PrehabExerciseLog, PrehabSetRow

SETS_TAB = "Prehab Sets"
SETS_HEADER = [
    "Date", "Exercise ID", "Exercise", "Side", "Set", "Reps", "Seconds",
    "Weight", "Unit", "Effort", "Saved at",
]

_SIDE_ORDER = {"R": 0, "": 1, "L": 2}


def _cell(row: list[str], idx: int) -> str:
    return row[idx].strip() if idx < len(row) else ""


def _opt_int(value: int | None) -> str:
    return "" if value is None else str(value)


def _parse_opt_int(text: str) -> int | None:
    try:
        return int(text)
    except ValueError:
        return None


def rows_for_exercise(log: PrehabExerciseLog, saved_at: str) -> list[list[str]]:
    """Serialize a log into sheet rows ordered R, then no side, then L, then set number."""
    ordered = sorted(log.sets, key=lambda s: (_SIDE_ORDER[s.side], s.set))
    return [
        [
            log.date, log.exercise_id, log.exercise, s.side, str(s.set),
            _opt_int(s.reps), _opt_int(s.seconds), s.weight, s.unit,
            log.effort, saved_at,
        ]
        for s in ordered
    ]


def parse_set_row(row: list[str]) -> PrehabSetRow | None:
    """Parse a sheet row; None for the header, blank rows or an unparseable Set."""
    try:
        set_no = int(_cell(row, 4))
    except ValueError:
        return None
    return PrehabSetRow(
        date=_cell(row, 0),
        exercise_id=_cell(row, 1),
        exercise=_cell(row, 2),
        side=_cell(row, 3),
        set=set_no,
        reps=_parse_opt_int(_cell(row, 5)),
        seconds=_parse_opt_int(_cell(row, 6)),
        weight=_cell(row, 7),
        unit=_cell(row, 8),
        effort=_cell(row, 9),
        saved_at=_cell(row, 10),
    )


@dataclass
class ReplacePlan:
    updates: list[dict] = field(default_factory=list)
    appends: list[list[str]] = field(default_factory=list)
    deletes: list[int] = field(default_factory=list)


def plan_exercise_replace(
    existing: list[list[str]], date: str, exercise_id: str, new_rows: list[list[str]]
) -> ReplacePlan:
    """Plan replacing every row for (date, exercise_id) with new_rows.

    existing includes the header, so indices are sheet row indices (0-based).
    The first matching rows are overwritten in place, extra new rows are appended
    and leftover old matches are deleted. Other rows are never touched.
    """
    matches = [
        i for i, row in enumerate(existing)
        if i > 0 and _cell(row, 0) == date and _cell(row, 1) == exercise_id
    ]
    plan = ReplacePlan()
    for idx, new in zip(matches, new_rows):
        for col, value in enumerate(new):
            plan.updates.append({"row": idx, "col": col, "value": value})
    plan.appends = [list(r) for r in new_rows[len(matches):]]
    plan.deletes = matches[len(new_rows):]
    return plan


_save_lock = threading.Lock()


def save_exercise_log(log: PrehabExerciseLog, now: datetime | None = None) -> None:
    """Replace every row for (date, exercise) in the Prehab Sets tab with the log's sets."""
    stamp = (now or datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")
    new_rows = rows_for_exercise(log, stamp)
    with _save_lock:
        # Row indices drive destructive writes: never plan from a cached read.
        sheets_client.invalidate(SETS_TAB)
        sheets_client.ensure_tab(SETS_TAB, SETS_HEADER)
        existing = sheets_client.fetch_tab(SETS_TAB)
        plan = plan_exercise_replace(existing, log.date, log.exercise_id, new_rows)
        sheets_client.write_cells(SETS_TAB, plan.updates, value_input_option="RAW")
        sheets_client.delete_rows(SETS_TAB, plan.deletes)
        if plan.appends:
            sheets_client.append_rows(SETS_TAB, plan.appends)


def get_sets(date_from: str | None, date_to: str | None) -> list[PrehabSetRow]:
    """Logged sets within the inclusive date range. Errors propagate on purpose."""
    if sheets_client.sheet_id(SETS_TAB) is None:
        return []
    rows = (parse_set_row(r) for r in sheets_client.fetch_tab(SETS_TAB))
    out = [
        r for r in rows
        if r is not None
        and (date_from is None or r.date >= date_from)
        and (date_to is None or r.date <= date_to)
    ]
    out.sort(key=lambda r: (r.date, r.exercise_id, _SIDE_ORDER.get(r.side, 1), r.set))
    return out
