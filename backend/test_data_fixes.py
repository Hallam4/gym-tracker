"""Data fixes, 30 Dec 2026 (review of 29 Dec): reps cells the app can't read, the workout's own
date, and re-reading the sheet before writing rows found in it."""
import asyncio

import history
import main
import prehab
import sheets_client as sc
from models import CompleteWorkoutRequest, CompletedExercise, PrehabCompleteRequest


# ── Fix 4: "A" means as-many-as-possible; a reps cell the app can't read is flagged ─────────────

def test_a_and_amrap_both_mean_as_many_as_possible():
    for reps in ("A", "a", " A ", "AMRAP", "amrap"):
        assert history.is_amrap_exercise(reps, "11"), reps
    assert history.is_amrap_exercise("8-12", "AMRAP")
    assert not history.is_amrap_exercise("8-12", "10")
    assert not history.is_amrap_exercise(None, None)


def test_a_is_not_read_as_a_number():
    # Previously "A" fell through to the 8-12 default and an evolve weight write-back.
    assert history.resolve_mode("", *history.parse_rep_range("11", "A"), history.is_amrap_exercise("A", "11")) == "amrap"


def test_reps_readable():
    for reps, target in (("8-12", "10"), ("5", ""), ("AMRAP", ""), ("A", "11"), ("", "6")):
        assert history.reps_readable(reps, target), (reps, target)
    for reps, target in (("3x5", ""), ("", ""), (None, None), ("lots", "max")):
        assert not history.reps_readable(reps, target), (reps, target)


# ── Workout save route: fixes 4 (no write-back for unreadable cells), 5 (date) and 7 (fresh read) ──

STRUCTURE = [
    ["Type", "Exercise", "Reps", "Sets", "Weight", "Target", "Notes"],
    ["L1", "Pullup", "A", "4", "95", "11", ""],
    ["", "Mystery", "3x5", "3", "50", "5", ""],
    ["", "Squat", "8-12", "4", "100", "10", ""],
]


def _completed(name="Squat"):
    return CompletedExercise(name=name, weight="100", sets="4", reps="8-12", target="10",
                             set_results=["12", "12", "12", "12"], rest_times=[], notes="")


def _patch_route(monkeypatch):
    calls = []
    monkeypatch.setattr(sc, "invalidate", lambda tab: calls.append(("invalidate", tab)))
    monkeypatch.setattr(sc, "invalidate_cache", lambda: calls.append(("invalidate_cache",)))
    monkeypatch.setattr(sc, "fetch_tab", lambda tab: calls.append(("fetch_tab", tab)) or STRUCTURE)
    monkeypatch.setattr(sc, "update_structure_cells", lambda ups: calls.append(("update", ups)))
    monkeypatch.setattr(history, "get_all_history", lambda: [])
    monkeypatch.setattr(history, "compute_workout_summary", lambda exs, today, day_label=None: calls.append(("summary", today)) or [])
    monkeypatch.setattr(history, "append_completed_workout",
                        lambda day, exs, is_deload=False, workout_date=None: calls.append(("append", workout_date)))
    # Every exercise "hits the ceiling", so any mode that writes back would write.
    monkeypatch.setattr(history, "compute_double_progression",
                        lambda name, *a, **k: {"sessions_at_ceiling": 5, "suggested_weight": "102.5", "suggested_target": "8"})
    return calls


def _complete(**kw):
    req = CompleteWorkoutRequest(day="L1", exercises=[_completed()], **kw)
    return asyncio.run(main.complete_workout_new(req))


def test_write_back_skips_amrap_and_unreadable_reps(monkeypatch):
    calls = _patch_route(monkeypatch)
    _complete()
    updates = [u for c in calls if c[0] == "update" for u in c[1]]
    rows = {u["row"] for u in updates}
    assert rows == {3}, updates  # only Squat (row 3); Pullup ("A") and Mystery ("3x5") are left alone


def test_structure_is_read_fresh_before_writing_back(monkeypatch):
    calls = _patch_route(monkeypatch)
    _complete()
    fresh = calls.index(("invalidate", sc.STRUCTURE_TAB))
    read = calls.index(("fetch_tab", sc.STRUCTURE_TAB))
    assert fresh < read


def test_the_workout_is_dated_by_the_phone_when_it_sends_a_date(monkeypatch):
    calls = _patch_route(monkeypatch)
    _complete(date="2026-12-29")
    assert ("append", "2026-12-29") in calls
    assert ("summary", "2026-12-29") in calls


def test_a_malformed_date_falls_back_to_the_server_date(monkeypatch):
    calls = _patch_route(monkeypatch)
    _complete(date="29/12/2026")
    appended = [c[1] for c in calls if c[0] == "append"][0]
    assert appended is not None and appended != "29/12/2026" and len(appended) == 10


# ── Fix 7: the rename/weight route and the Prehab daily row re-read before writing ──────────────

def test_weight_route_reads_structure_fresh(monkeypatch):
    calls = _patch_route(monkeypatch)
    asyncio.run(main.update_weight(exercise="Squat", weight=105.0))
    assert calls.index(("invalidate", sc.STRUCTURE_TAB)) < calls.index(("fetch_tab", sc.STRUCTURE_TAB))


def test_prehab_daily_row_reads_fresh(monkeypatch):
    calls = []
    monkeypatch.setattr(sc, "invalidate", lambda tab: calls.append(("invalidate", tab)))
    monkeypatch.setattr(sc, "ensure_tab", lambda tab, header: None)
    monkeypatch.setattr(sc, "fetch_tab", lambda tab: calls.append(("fetch_tab", tab)) or [prehab.PREHAB_HEADER])
    monkeypatch.setattr(sc, "append_rows", lambda tab, rows: calls.append(("append_rows", tab)))
    monkeypatch.setattr(sc, "write_cells", lambda tab, ups, **kw: calls.append(("write_cells", tab)))
    prehab.save_prehab_session(PrehabCompleteRequest(date="2026-12-30", done=1, total=7, sections={}, notes=""))
    # The read that finds the row (the last one before the write) comes straight after a cache drop.
    write = next(i for i, c in enumerate(calls) if c[0] in ("append_rows", "write_cells"))
    last_read = max(i for i, c in enumerate(calls[:write]) if c == ("fetch_tab", prehab.PREHAB_TAB))
    assert calls[last_read - 1] == ("invalidate", prehab.PREHAB_TAB)


def test_history_is_read_fresh_for_the_duplicate_check(monkeypatch):
    calls = []
    monkeypatch.setattr(sc, "invalidate", lambda tab: calls.append(("invalidate", tab)))
    monkeypatch.setattr(sc, "fetch_tab", lambda tab: calls.append(("fetch_tab", tab)) or [history.HISTORY_HEADER])
    monkeypatch.setattr(sc, "append_rows", lambda tab, rows: calls.append(("append_rows", tab)))
    history.append_completed_workout("L1", [_completed()], workout_date="2026-12-30")
    assert calls.index(("invalidate", history.HISTORY_TAB)) < calls.index(("fetch_tab", history.HISTORY_TAB))


# ── Review fix: a strength card must not start at the deload weight ──────────────────────────────

def test_progression_reports_the_working_weight_not_the_deload():
    from test_history import make_row
    rows = [
        history_row for history_row in (
            make_row("2026-01-05", 56, [3, 3, 3], 3, notes="[DELOAD] easy week"),
            make_row("2026-01-03", 80, [3, 3, 3], 3),
        )
    ]
    r = history.compute_double_progression("Bench", 2, 5, rows, current_target=5, mode="strength")
    assert r["prev_weight"] == 56.0     # what he did last (the deload)
    assert r["working_weight"] == 80.0  # where the next working session starts


def test_a_failed_history_read_stops_the_save_instead_of_skipping_the_duplicate_check():
    import pytest
    appended = []
    def boom(tab):
        raise RuntimeError("Sheets unavailable")
    import sheets_client as sc2
    orig = (sc2.invalidate, sc2.fetch_tab, sc2.append_rows)
    sc2.invalidate, sc2.fetch_tab, sc2.append_rows = (lambda tab: None), boom, (lambda tab, rows: appended.append(rows))
    try:
        with pytest.raises(RuntimeError):
            history.append_completed_workout("L1", [_completed()], workout_date="2026-12-30")
    finally:
        sc2.invalidate, sc2.fetch_tab, sc2.append_rows = orig
    assert appended == []


# ── Batch 1, #13: last session's note goes to the card ───────────────────────────────────────────

def test_progression_returns_the_last_sessions_note():
    from test_history import make_row
    rows = [
        make_row("2026-01-05", 80, [8, 8, 8], 3, notes="seat notch 4, bench 2nd hole"),
        make_row("2026-01-03", 80, [8, 8, 8], 3, notes="older note"),
    ]
    r = history.compute_double_progression("Bench", 8, 12, rows, current_target=10)
    assert r["prev_notes"] == "seat notch 4, bench 2nd hole"


def test_no_note_is_an_empty_string():
    from test_history import make_row
    r = history.compute_double_progression("Bench", 8, 12, [make_row("2026-01-05", 80, [8, 8, 8], 3)], current_target=10)
    assert r["prev_notes"] == ""


def test_the_note_drops_the_deload_marker():
    from test_history import make_row
    r = history.compute_double_progression("Bench", 8, 12, [make_row("2026-01-05", 60, [8, 8, 8], 3, notes="[DELOAD] back week")], current_target=10)
    assert r["prev_notes"] == "back week"
