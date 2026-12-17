"""Prehab set log: one row per ticked exercise set in the "Prehab Sets" tab.

Pure row build/parse helpers and the replace planner. No Google Sheets I/O here.
A row is: Date | Exercise ID | Exercise | Side | Set | Reps | Seconds | Weight |
Unit | Effort | Saved at. Saving an exercise replaces all rows for (date, exercise).
"""
from dataclasses import dataclass, field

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
