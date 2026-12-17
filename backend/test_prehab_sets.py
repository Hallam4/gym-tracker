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


# ---- Task 2: sheets helpers, save/get, endpoints ----
from datetime import datetime, timezone

import sheets_client


def test_delete_requests_descending():
    reqs = sheets_client.delete_requests(7, [3, 9, 5])
    assert [r["deleteDimension"]["range"]["startIndex"] for r in reqs] == [9, 5, 3]
    assert reqs[0]["deleteDimension"]["range"] == {
        "sheetId": 7, "dimension": "ROWS", "startIndex": 9, "endIndex": 10,
    }


def _patch_sheets(monkeypatch, fetch_rows):
    calls = []
    sc = prehab_sets.sheets_client
    monkeypatch.setattr(sc, "invalidate", lambda tab: calls.append(("invalidate", tab)))
    monkeypatch.setattr(sc, "ensure_tab", lambda tab, header: calls.append(("ensure_tab", tab, header)))
    monkeypatch.setattr(sc, "fetch_tab", lambda tab: calls.append(("fetch_tab", tab)) or fetch_rows)
    monkeypatch.setattr(sc, "write_cells", lambda tab, ups, **kw: calls.append(("write_cells", tab, ups, kw)))
    monkeypatch.setattr(sc, "delete_rows", lambda tab, idx: calls.append(("delete_rows", tab, idx)))
    monkeypatch.setattr(sc, "append_rows", lambda tab, rows: calls.append(("append_rows", tab, rows)))
    return calls


def test_save_exercise_log_order_of_calls(monkeypatch):
    existing = [prehab_sets.SETS_HEADER] + _rows(2)
    calls = _patch_sheets(monkeypatch, existing)
    prehab_sets.save_exercise_log(_log([PrehabSetIn(set=1, reps=10)]))
    assert [c[0] for c in calls] == ["invalidate", "ensure_tab", "fetch_tab", "write_cells", "delete_rows"]
    assert calls[0] == ("invalidate", prehab_sets.SETS_TAB)
    assert calls[1][1:] == (prehab_sets.SETS_TAB, prehab_sets.SETS_HEADER)
    assert len(calls[3][2]) == 11
    assert calls[3][3] == {"value_input_option": "RAW"}
    assert calls[4][2] == [2]


def test_save_exercise_log_appends_when_new(monkeypatch):
    calls = _patch_sheets(monkeypatch, [prehab_sets.SETS_HEADER])
    prehab_sets.save_exercise_log(_log([PrehabSetIn(set=1, reps=10)]))
    assert [c[0] for c in calls] == ["invalidate", "ensure_tab", "fetch_tab", "write_cells", "delete_rows", "append_rows"]
    assert calls[3][2] == [] and calls[4][2] == []  # empty: real helpers no-op
    assert len(calls[5][2]) == 1


def test_save_exercise_log_stamps_saved_at(monkeypatch):
    calls = _patch_sheets(monkeypatch, [prehab_sets.SETS_HEADER])
    now = datetime(2026, 12, 17, 9, 5, tzinfo=timezone.utc)
    prehab_sets.save_exercise_log(_log([PrehabSetIn(set=1, reps=10)]), now=now)
    assert calls[-1][2][0][10] == "2026-12-17T09:05:00Z"


def test_get_sets_missing_tab_is_empty(monkeypatch):
    sc = prehab_sets.sheets_client
    monkeypatch.setattr(sc, "sheet_id", lambda tab: None)
    monkeypatch.setattr(sc, "fetch_tab", lambda tab: pytest.fail("fetch_tab called"))
    assert prehab_sets.get_sets(None, None) == []


def test_get_sets_filters_inclusive_range_and_sorts(monkeypatch):
    sc = prehab_sets.sheets_client
    rows = [prehab_sets.SETS_HEADER]
    rows += _rows(1, date="2026-12-15")
    for d in ("2026-12-17", "2026-12-16"):
        rows.append([d, EX, "Scaption", "L", "1", "10", "", "", "", "", "t"])
        rows.append([d, EX, "Scaption", "R", "1", "10", "", "", "", "", "t"])
    monkeypatch.setattr(sc, "sheet_id", lambda tab: 5)
    monkeypatch.setattr(sc, "fetch_tab", lambda tab: rows)
    got = prehab_sets.get_sets("2026-12-16", "2026-12-17")
    assert [(r.date, r.side) for r in got] == [
        ("2026-12-16", "R"), ("2026-12-16", "L"), ("2026-12-17", "R"), ("2026-12-17", "L"),
    ]


def test_put_prehab_sets_endpoint(monkeypatch):
    from fastapi.testclient import TestClient
    import main
    captured = {}
    monkeypatch.setattr(main.prehab_sets, "save_exercise_log", lambda log: captured.update(log=log))
    main.app.dependency_overrides[main._require_api_key] = lambda: None
    try:
        res = TestClient(main.app).put("/api/prehab/sets", json={
            "date": DATE, "exercise_id": EX, "exercise": "Scaption", "effort": "right",
            "sets": [{"side": "R", "set": 1, "reps": 10}],
        })
        assert res.status_code == 200
        assert res.json() == {"status": "ok"}
        assert captured["log"].exercise_id == EX
        assert captured["log"].sets[0].reps == 10
    finally:
        main.app.dependency_overrides.clear()


def test_get_prehab_sets_endpoint(monkeypatch):
    from fastapi.testclient import TestClient
    import main
    captured = {}

    def fake(date_from, date_to):
        captured.update(f=date_from, t=date_to)
        return [prehab_sets.parse_set_row(_rows(1)[0])]

    monkeypatch.setattr(main.prehab_sets, "get_sets", fake)
    res = TestClient(main.app).get("/api/prehab/sets?from=2026-12-16&to=2026-12-17")
    assert res.status_code == 200
    assert captured == {"f": "2026-12-16", "t": "2026-12-17"}
    assert res.json()["sets"][0]["exercise_id"] == EX
    TestClient(main.app).get("/api/prehab/sets")
    assert captured == {"f": None, "t": None}


def test_put_prehab_sets_requires_key(monkeypatch):
    from fastapi.testclient import TestClient
    import main
    monkeypatch.setattr(main, "GYM_API_KEY", "test-key")
    monkeypatch.setattr(main.prehab_sets, "save_exercise_log", lambda log: pytest.fail("saved"))
    res = TestClient(main.app).put("/api/prehab/sets", json={
        "date": DATE, "exercise_id": EX, "exercise": "Scaption", "sets": [],
    })
    assert res.status_code == 401


def test_invalidate_drops_cache_entry():
    sheets_client._cache["Prehab Sets"] = (0.0, [["stale"]])
    sheets_client._cache["Other"] = (0.0, [])
    sheets_client.invalidate("Prehab Sets")
    assert "Prehab Sets" not in sheets_client._cache and "Other" in sheets_client._cache
    sheets_client._cache.pop("Other")


def test_write_cells_default_is_user_entered_and_overridable(monkeypatch):
    bodies = []

    class _Req:
        def execute(self):
            return {}

    class _Values:
        def batchUpdate(self, spreadsheetId, body):
            bodies.append(body)
            return _Req()

    class _Sheets:
        def values(self):
            return _Values()

    class _Svc:
        def spreadsheets(self):
            return _Sheets()

    monkeypatch.setattr(sheets_client, "_get_service", lambda: _Svc())
    ups = [{"row": 1, "col": 0, "value": "x"}]
    sheets_client.write_cells("T", ups)
    sheets_client.write_cells("T", ups, value_input_option="RAW")
    assert [b["valueInputOption"] for b in bodies] == ["USER_ENTERED", "RAW"]
