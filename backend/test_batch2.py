"""Batch 2 (30 Dec 2026): coming back after time off (16), stall flag (17), hard sets per muscle (19),
reps left in the tank (20), and a per-exercise weight jump (21)."""
import history
import parser
import sheets_client as sc
import volume
from models import CompletedExercise
from test_history import make_row


def rows(*specs):
    """specs: (date, weight, reps, notes='', rir='')"""
    out = []
    for spec in specs:
        date, weight, reps, *rest = spec
        notes = rest[0] if rest else ""
        rir = rest[1] if len(rest) > 1 else ""
        out.append(make_row(date, weight, reps, 3, notes=notes).model_copy(update={"rir": rir}))
    return out


def cdp(hist, rep_min=8, rep_max=12, target=10, mode="evolve", **kw):
    return history.compute_double_progression("Bench", rep_min, rep_max, hist, current_target=target, mode=mode, **kw)


# ── 16: back after time off ───────────────────────────────────────────────────────────────────

def test_under_3_weeks_off_nothing_changes():
    r = cdp(rows(("2026-12-10", 80, [9, 9, 9])), today="2026-12-30")
    assert r["reentry_percent"] is None and r["suggested_weight"] == "80.0"


def test_3_to_8_weeks_off_starts_at_about_90_percent():
    r = cdp(rows(("2026-11-20", 80, [12, 12, 12])), today="2026-12-30", mode="strength", rep_min=2, rep_max=5, target=5)
    assert r["reentry_percent"] == 90 and r["reentry_weeks"] == 5
    assert r["working_weight"] == 72.5 and r["suggested_weight"] == "72.5"  # 72, to the nearest 2.5 kg


def test_over_8_weeks_off_starts_at_about_80_percent_and_no_increase():
    # L2 Deadlift: 105 kg on 19 Mar, then nothing until 30 Dec
    r = cdp(rows(("2026-03-19", 105, [6, 6, 6])), rep_min=4, rep_max=6, target=6, today="2026-12-30")
    assert r["reentry_percent"] == 80 and r["reentry_weeks"] == 40
    assert r["suggested_weight"] == "85.0" and r["sessions_at_ceiling"] == 0  # 84, to the nearest 2.5 kg


def test_bodyweight_amrap_is_not_reduced():
    r = cdp(rows(("2026-03-19", 95, [11, 11, 11])), mode="amrap", today="2026-12-30")
    assert r["reentry_percent"] is None


# ── 21: per-exercise weight jump ───────────────────────────────────────────────────────────────

def test_the_jump_uses_the_exercise_increment():
    r = cdp(rows(("2026-12-28", 10, [12, 12, 12])), increment=1.0, today="2026-12-30")
    assert r["suggested_weight"] == "11.0"


def test_reentry_rounds_to_the_exercise_increment():
    r = cdp(rows(("2026-10-01", 10, [12, 12, 12])), increment=1.0, today="2026-12-30")
    assert r["suggested_weight"] == "8.0"  # 80% of 10 = 8


def test_structure_reads_an_optional_increment_column():
    sheet = [
        ["Type", "Exercise", "Reps", "Sets", "Weight", "Target", "Notes", "Increment"],
        ["U1", "Lu", "10-15", "3", "10", "12", "", "1"],
        ["", "Bench", "8-12", "4", "80", "10", "", ""],
        ["", "Curl", "8-12", "3", "30", "10", "", "lots"],
    ]
    exs = parser.parse_structure_tab(sheet)["U1"]
    assert [e.increment for e in exs] == [1.0, None, None]


# ── 20: reps left in the tank ───────────────────────────────────────────────────────────────────

def test_a_grinder_holds_the_weight_even_at_the_top_of_the_range():
    r = cdp(rows(("2026-12-28", 80, [12, 12, 12], "", "0")), today="2026-12-30")
    assert r["suggested_weight"] == "80.0" and r["sessions_at_ceiling"] == 0


def test_three_plus_left_means_ready_to_go_up():
    r = cdp(rows(("2026-12-28", 80, [9, 9, 9], "", "3+")), today="2026-12-30")
    assert r["suggested_weight"] == "82.5"


def test_reps_left_is_saved_in_a_new_last_column(monkeypatch):
    calls = []
    header = list(history.HISTORY_HEADER[:15])  # an old sheet: no RIR column yet
    monkeypatch.setattr(sc, "invalidate", lambda tab: None)
    monkeypatch.setattr(sc, "fetch_tab", lambda tab: [header])
    monkeypatch.setattr(sc, "write_cells", lambda tab, ups, **kw: calls.append(("write", tab, ups)))
    monkeypatch.setattr(sc, "append_rows", lambda tab, rws: calls.append(("append", tab, rws)))
    ex = CompletedExercise(name="Bench", weight="80", sets="3", reps="8-12", target="10",
                           set_results=["10", "10", "9"], rest_times=[], notes="", rir="2")
    history.append_completed_workout("U1", [ex], workout_date="2026-12-30")
    appended = next(c for c in calls if c[0] == "append")[2][0]
    assert len(appended) == 16 and appended[15] == "2"
    assert ("write", history.HISTORY_TAB, [{"row": 0, "col": 15, "value": "RIR"}]) in calls


def test_history_reads_reps_left(monkeypatch):
    row = ["2026-12-30", "Upper 1", "Bench", "80", "3", "10", "10", "9", "", "", "", "", "", "", "", "2"]
    monkeypatch.setattr(sc, "fetch_tab", lambda tab: [history.HISTORY_HEADER, row])
    assert history.get_all_history()[0].rir == "2"


# ── 17: stall flag ──────────────────────────────────────────────────────────────────────────────

def test_two_sessions_short_of_the_minimum_is_a_stall():
    # U2 Bench at 110: 0-3 reps against a minimum of 4
    r = cdp(rows(("2026-12-28", 110, [3, 2, 1]), ("2026-12-21", 110, [3, 3, 2])), rep_min=4, rep_max=6, target=5, mode="strength", today="2026-12-30")
    assert r["stall"] == "below_min"


def test_no_gain_over_four_sessions_is_a_stall():
    same = [10, 10, 9]
    r = cdp(rows(*[(f"2026-12-{d:02d}", 92.5, same) for d in (28, 24, 20, 16, 12)]), today="2026-12-30")
    assert r["stall"] == "flat"


def test_progress_is_not_a_stall():
    r = cdp(rows(("2026-12-28", 82.5, [10, 10, 9]), ("2026-12-24", 80, [12, 12, 12]), ("2026-12-20", 80, [11, 11, 10]),
                 ("2026-12-16", 80, [10, 10, 10]), ("2026-12-12", 77.5, [10, 10, 10])), today="2026-12-30")
    assert r["stall"] is None


def test_no_stall_flag_on_the_first_session_back():
    r = cdp(rows(("2026-03-19", 110, [3, 2, 1]), ("2026-03-12", 110, [3, 3, 2])), rep_min=4, rep_max=6, target=5, mode="strength", today="2026-12-30")
    assert r["stall"] is None


# ── 19: hard sets per muscle ────────────────────────────────────────────────────────────────────

def test_volume_counts_hard_sets_weighted_by_the_muscle_map():
    mm = {"Bench": {"chest": 1.0, "triceps": 0.5}, "Leg Raise": {"abs": 1.0}}
    hist = [make_row("2026-12-28", 80, [10, 10, 9], 3).model_copy(update={"exercise": "Bench"}),
            make_row("2026-12-28", 87.5, [12, 12], 3).model_copy(update={"exercise": "Leg Raise"})]
    vols, _ = volume._compute_volume_for_rows(hist, mm)
    assert vols["chest"] == 3 and vols["triceps"] == 1.5 and vols["abs"] == 2  # bodyweight no longer inflates


def test_tiers_are_fixed_bands():
    assert [volume.tier_for_sets(s) for s in (0, 3, 5.9, 6, 9.5, 10, 25)] == [0, 1, 1, 2, 2, 3, 3]


def test_bodyweight_exercises_are_not_reduced():
    # Ring Row's Weight cell is his bodyweight (87.5): "80% = 70 kg" would mean nothing
    ring = [make_row("2026-06-01", 87.5, [9, 9, 9], 4, exercise="Ring Row")]
    r = history.compute_double_progression("Ring Row", 8, 12, ring, current_target=9,
                                           mode="evolve", today="2026-12-30")
    assert r["reentry_percent"] is None and r["suggested_weight"] == "87.5"
    assert history.is_bodyweight("Hyperextension") and history.is_bodyweight("pull ups") and not history.is_bodyweight("Bench")


# ── Batch 2 review fixes ────────────────────────────────────────────────────────────────────────

def test_no_stall_while_building_back_after_a_break():
    # 100x10 before the break, then back at 80, 82.5, 82.5, 85: getting stronger, not stalled
    hist = rows(("2026-12-28", 85, [10, 10, 10]), ("2026-12-24", 82.5, [10, 10, 10]), ("2026-12-20", 82.5, [10, 10, 9]),
                ("2026-12-16", 80, [10, 10, 10]), ("2026-06-01", 100, [10, 10, 10]), ("2026-05-25", 100, [10, 10, 10]))
    r = cdp(hist, today="2026-12-30")
    assert r["stall"] is None


def test_time_off_counts_the_lift_in_any_workout():
    # U1 Bench last done 22 Jun, but he benched in U2 on 18 Dec: not "back after time off"
    hist = [make_row("2026-06-22", 90, [8, 8, 8], 3, day="Upper 1"), make_row("2026-12-18", 80, [3, 3, 3], 3, day="Upper 2")]
    r = history.compute_double_progression("Bench", 8, 12, hist, current_target=10, mode="evolve", day_label="U1", today="2026-12-30")
    assert r["reentry_percent"] is None
    assert r["working_weight"] == 90.0  # the weight still comes from this workout's own history


def test_small_increments_dont_leave_float_noise():
    r = cdp(rows(("2026-12-28", 50.2, [12, 12, 12])), increment=0.1, today="2026-12-30")
    assert r["suggested_weight"] == "50.3"
