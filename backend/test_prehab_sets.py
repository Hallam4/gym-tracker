"""Tests for prehab set-log row building, parsing and the replace planner."""
import pytest
from pydantic import ValidationError

import prehab_sets
from models import PrehabExerciseLog, PrehabSetIn

DATE = "2026-12-17"
EX = "sr-scaption"


def _log(sets, effort="right", date=DATE, exercise_id=EX):
    return PrehabExerciseLog(
        date=date, exercise_id=exercise_id, exercise="Scaption", effort=effort, sets=sets
    )


def _rows(n, date=DATE, exercise_id=EX, tag="a"):
    return [
        [date, exercise_id, "Scaption", "", str(i + 1), "10", "", "2", "kg", "right", tag]
        for i in range(n)
    ]


def _apply(existing, plan):
    """Apply a plan to a copy of existing, as the sheet would."""
    out = [list(r) for r in existing]
    for u in plan.updates:
        row = out[u["row"]]
        while len(row) <= u["col"]:
            row.append("")
        row[u["col"]] = u["value"]
    out.extend(list(r) for r in plan.appends)
    for i in sorted(plan.deletes, reverse=True):
        del out[i]
    return out


def test_rows_for_exercise_orders_sides_and_sets():
    log = _log([
        PrehabSetIn(side="L", set=1, reps=8),
        PrehabSetIn(side="R", set=2, reps=9),
        PrehabSetIn(side="R", set=1, reps=10),
    ])
    rows = prehab_sets.rows_for_exercise(log, "ts")
    assert [(r[3], r[4]) for r in rows] == [("R", "1"), ("R", "2"), ("L", "1")]
    assert rows[0] == [DATE, EX, "Scaption", "R", "1", "10", "", "", "", "right", "ts"]


def test_rows_for_exercise_blank_optional_values():
    log = _log([PrehabSetIn(set=1, reps=None, seconds=60, weight="")])
    row = prehab_sets.rows_for_exercise(log, "ts")[0]
    assert row[5:8] == ["", "60", ""]


def test_parse_set_row_roundtrip_and_short_rows():
    row = [DATE, EX, "Scaption", "R", "2", "10", "", "3", "kg", "hard", "ts"]
    parsed = prehab_sets.parse_set_row(row)
    assert parsed is not None
    assert (parsed.side, parsed.set, parsed.reps, parsed.seconds) == ("R", 2, 10, None)
    assert [
        parsed.date, parsed.exercise_id, parsed.exercise, parsed.side, str(parsed.set),
        "" if parsed.reps is None else str(parsed.reps),
        "" if parsed.seconds is None else str(parsed.seconds),
        parsed.weight, parsed.unit, parsed.effort, parsed.saved_at,
    ] == row
    short = prehab_sets.parse_set_row(row[:8])
    assert short is not None
    assert (short.unit, short.effort, short.saved_at) == ("", "", "")
    assert short.weight == "3"


def test_parse_set_row_rejects_header_blank_and_bad_set():
    assert prehab_sets.parse_set_row(prehab_sets.SETS_HEADER) is None
    assert prehab_sets.parse_set_row([]) is None
    assert prehab_sets.parse_set_row([DATE, EX, "Scaption", "R", "x"]) is None


def test_plan_replace_same_count_updates_in_place():
    existing = [prehab_sets.SETS_HEADER] + _rows(2)
    plan = prehab_sets.plan_exercise_replace(existing, DATE, EX, _rows(2, tag="b"))
    assert len(plan.updates) == 22
    assert plan.appends == [] and plan.deletes == []
    assert {u["row"] for u in plan.updates} == {1, 2}
    assert {u["col"] for u in plan.updates} == set(range(11))


def test_plan_replace_more_rows_appends():
    existing = [prehab_sets.SETS_HEADER] + _rows(1)
    new = _rows(3, tag="b")
    plan = prehab_sets.plan_exercise_replace(existing, DATE, EX, new)
    assert len(plan.updates) == 11
    assert plan.appends == new[1:]
    assert plan.deletes == []


def test_plan_replace_untick_last_set_deletes_only_matches():
    existing = [
        prehab_sets.SETS_HEADER,
        _rows(1, exercise_id="sr-other")[0],
        _rows(1, date="2026-12-16")[0],
        _rows(1)[0],
        _rows(1, exercise_id="sr-other")[0],
        _rows(1)[0],
    ]
    plan = prehab_sets.plan_exercise_replace(existing, DATE, EX, [])
    assert plan.deletes == [3, 5]
    assert plan.updates == [] and plan.appends == []


def test_plan_replace_is_idempotent():
    existing = [prehab_sets.SETS_HEADER] + _rows(3) + _rows(1, exercise_id="sr-other")
    new = _rows(2, tag="b")
    after = _apply(existing, prehab_sets.plan_exercise_replace(existing, DATE, EX, new))
    again = prehab_sets.plan_exercise_replace(after, DATE, EX, new)
    assert again.appends == [] and again.deletes == []
    assert again.updates
    assert all(after[u["row"]][u["col"]] == u["value"] for u in again.updates)


def test_models_reject_bad_side_effort_date():
    with pytest.raises(ValidationError):
        _log([PrehabSetIn(side="X", set=1)])
    with pytest.raises(ValidationError):
        _log([], effort="meh")
    with pytest.raises(ValidationError):
        _log([], date="17/12")
