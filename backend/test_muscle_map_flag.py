"""The workout flags exercises the Muscle Map doesn't know, so a renamed or new exercise
can't silently drop out of the muscle chart (user, 29 Dec 2026: OHP -> Seated OHP)."""
from models import Exercise
from volume import mark_muscle_mapped


def ex(name: str) -> Exercise:
    return Exercise(name=name, reps="8", sets="3", weight="45kg", target="8", set_results=[], rest_times=[],
                    notes="", sheet_row=1, superset_group=0)


def test_unknown_exercise_is_flagged_and_known_one_is_not():
    exercises = [ex("Seated OHP"), ex("Bench")]
    mark_muscle_mapped(exercises, {"Bench": {"chest": 1.0}})
    assert [e.in_muscle_map for e in exercises] == [False, True]


def test_match_is_exact_like_the_muscle_chart():
    # volume counts a History row only when its name is exactly a Muscle Map key
    exercises = [ex("bench")]
    mark_muscle_mapped(exercises, {"Bench": {"chest": 1.0}})
    assert exercises[0].in_muscle_map is False


def test_unreadable_muscle_map_raises_no_false_alarm():
    # get_muscle_map returns {} when the tab can't be fetched: flag nothing rather than everything
    exercises = [ex("Seated OHP")]
    mark_muscle_mapped(exercises, {})
    assert exercises[0].in_muscle_map is True


def test_default_is_mapped():
    assert ex("Anything").in_muscle_map is True
