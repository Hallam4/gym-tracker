from datetime import date, datetime, timedelta
import sheets_client
from models import Exercise, CompletedExercise, HistoryRow, HistorySession, ExerciseProgress, PREntry, ExerciseSummary, StreakData

# Map short codes to History tab labels and vice versa
_CODE_TO_LABEL = sheets_client.WORKOUT_TYPES  # U1 → Upper 1
_LABEL_TO_CODE = sheets_client.WORKOUT_TYPE_CODES  # Upper 1 → U1

HISTORY_TAB = "History"
HISTORY_HEADER = [
    "Date", "Day", "Exercise", "Weight", "Sets",
    "Set 1", "Set 2", "Set 3", "Set 4", "Set 5",
    "Rest 1", "Rest 2", "Rest 3", "Rest 4", "Notes", "RIR",
]
RIR_COL = 15  # added 30 Dec 2026 as the last column: older rows simply have it blank

# Consecutive working sessions at the rep ceiling required before suggesting a
# weight increase. 1 = classic single-session double progression (bump as soon
# as you hit the top of the range on all prescribed sets). Raise to 2+ to
# require confirmation across sessions.
CONFIRMATION_SESSIONS = 1
DEFAULT_INCREMENT = 2.5  # kg; a Structure 'Increment' cell overrides it per exercise
REENTRY_DAYS = 21  # more than this off: the first session back starts at ~90%
REENTRY_LONG_DAYS = 56  # more than this off: ~80%
# Exercises whose Weight cell is his bodyweight (typed as a number, e.g. 87.5): never reduced on a
# return from time off, since a lighter "weight" means nothing for them.
BODYWEIGHT_EXERCISES = {"ring row", "hyperextension", "pullup", "pull ups", "pull up", "chin", "chin up",
                        "leg raise", "lying leg raise", "crunch", "dip", "dips"}


def is_bodyweight(name: str) -> bool:
    return name.strip().lower() in BODYWEIGHT_EXERCISES

# --- Progression modes (Tier 1) -------------------------------------------
# A per-exercise strategy: how the exercise progresses and how the rest timer
# is sized. See docs/tier1-progression-design.md.
#   strength  low reps, suggest-only (never auto-writes weight)
#   evolve    hypertrophy double progression with variable set ranges
#   volume    isolation; log only, no weight chasing
#   amrap     bodyweight/finishers; track rep PRs, no weight progression
MODES = ("strength", "evolve", "volume", "amrap")
DEFAULT_MODE = "evolve"

# Default (set_min, set_max) when the Structure Sets cell is blank.
DEFAULT_SETS_BY_MODE = {
    "strength": (3, 3),
    "evolve": (3, 4),
    "volume": (4, 4),
    "amrap": (3, 3),
}

# Default rest-timer seconds per mode (frontend uses these when present).
REST_BY_MODE = {
    "strength": 180,
    "evolve": 150,
    "volume": 90,
    "amrap": 60,
}

# --- e1RM (Epley) -----------------------------------------------------------
# Epley extrapolates badly at high reps (a 20-rep calf set once minted a
# 226.7kg "PR" on the live board), so reps are capped before estimating.
# Volume/amrap exercises don't get an e1RM at all — see tracks_e1rm.
E1RM_REP_CAP = 12


def epley_e1rm(weight: float, reps: int) -> float:
    """Epley estimated 1RM (w × (1 + reps/30)) with reps capped at E1RM_REP_CAP."""
    if weight <= 0 or reps <= 0:
        return 0.0
    return weight * (1 + min(reps, E1RM_REP_CAP) / 30)


def tracks_e1rm(mode: str | None) -> bool:
    """Whether an exercise's mode makes an estimated 1RM meaningful.

    volume/amrap work is never trained for load, so an e1RM is noise. Unknown
    or missing mode (exercise absent from Structure) keeps the (capped) e1RM.
    """
    return mode not in ("volume", "amrap")


def _safe_get(row: list[str], idx: int) -> str:
    if idx < len(row):
        return row[idx].strip()
    return ""


def _ensure_history_tab():
    """Check if History tab exists, create header if needed."""
    try:
        rows = sheets_client.fetch_tab(HISTORY_TAB)
        if not rows:
            sheets_client.append_rows(HISTORY_TAB, [HISTORY_HEADER])
    except Exception:
        # Tab might not exist yet — user needs to create it manually
        pass


def append_workout(day: str, exercises: list[Exercise], workout_date: str | None = None):
    """Append completed exercises to the History tab."""
    today = workout_date or date.today().isoformat()
    day_label = _CODE_TO_LABEL.get(day, day)

    # Build set of existing (date, exercise) pairs to prevent duplicates
    existing = get_all_history()
    existing_keys: set[tuple[str, str]] = set()
    for row in existing:
        existing_keys.add((row.date, row.exercise))

    rows = []
    for ex in exercises:
        # Only log exercises that have at least one set recorded
        if not any(s for s in ex.set_results if s):
            continue
        # Skip if already logged for this date + exercise
        if (today, ex.name) in existing_keys:
            continue
        row = [
            today,
            day_label,
            ex.name,
            ex.weight,
            ex.sets,
            *[s if s else "" for s in (ex.set_results + [""] * 5)[:5]],
            *[r if r else "" for r in (ex.rest_times + [""] * 4)[:4]],
            ex.notes,
        ]
        rows.append(row)

    if rows:
        sheets_client.append_rows(HISTORY_TAB, rows)


def get_all_history(strict: bool = False) -> list[HistoryRow]:
    """Read all history rows. A failed read returns [] unless `strict` (then it raises): the
    duplicate check before a save must not mistake a failed read for an empty sheet."""
    try:
        rows = sheets_client.fetch_tab(HISTORY_TAB)
    except Exception:
        if strict:
            raise
        return []

    if len(rows) <= 1:
        return []

    result = []
    for row in rows[1:]:  # Skip header
        if not _safe_get(row, 0):
            continue
        result.append(
            HistoryRow(
                date=_safe_get(row, 0),
                day=_safe_get(row, 1),
                exercise=_safe_get(row, 2),
                weight=_safe_get(row, 3),
                sets=_safe_get(row, 4),
                set1=_safe_get(row, 5),
                set2=_safe_get(row, 6),
                set3=_safe_get(row, 7),
                set4=_safe_get(row, 8),
                set5=_safe_get(row, 9),
                rest1=_safe_get(row, 10),
                rest2=_safe_get(row, 11),
                rest3=_safe_get(row, 12),
                rest4=_safe_get(row, 13),
                notes=_safe_get(row, 14),
                rir=_safe_get(row, RIR_COL),
            )
        )
    return result


def _parse_weight(s: str) -> float:
    try:
        return float(s.replace("kg", "").replace("lbs", "").strip())
    except (ValueError, AttributeError):
        return 0.0


def _parse_reps(s: str) -> int:
    try:
        return int(s.strip())
    except (ValueError, AttributeError):
        return 0


def _parse_set_range(s: str) -> tuple[int, int]:
    """Parse a Sets cell into (set_min, set_max).

    "3-4" -> (3, 4); "4" -> (4, 4); blank/garbage/"0" -> (0, 0) so the caller
    can apply a mode default.
    """
    if not s:
        return (0, 0)
    txt = s.strip()
    try:
        if "-" in txt:
            lo, hi = txt.split("-", 1)
            lo_i, hi_i = int(lo.strip()), int(hi.strip())
            if lo_i <= 0 or hi_i <= 0:
                return (0, 0)
            return (min(lo_i, hi_i), max(lo_i, hi_i))
        n = int(txt)
        return (n, n) if n > 0 else (0, 0)
    except ValueError:
        return (0, 0)


def auto_writes_weight(mode: str) -> bool:
    """Write-back policy: only `evolve` auto-writes weight/target to the sheet.

    strength is suggest-only (the readiness signal shows, but the user bumps the
    weight themselves); volume/amrap never chase weight.
    """
    return mode == "evolve"


def resolve_mode(mode_cell: str, rep_min: int, rep_max: int, is_amrap: bool) -> str:
    """Resolve a progression mode (hybrid: explicit Mode cell wins, else infer).

    Inference: AMRAP -> amrap; rep_max <= 6 -> strength; rep_min >= 12 ->
    volume; otherwise the evolve hypertrophy default.
    """
    if mode_cell:
        m = mode_cell.strip().lower()
        if m in MODES:
            return m
    if is_amrap:
        return "amrap"
    if rep_max and rep_max <= 6:
        return "strength"
    if rep_min and rep_min >= 12:
        return "volume"
    return DEFAULT_MODE


def _is_amrap_cell(val: str | None) -> bool:
    """ "AMRAP", or the short "A" used in some Reps cells (case and spaces ignored)."""
    return bool(val) and val.strip().upper() in ("AMRAP", "A")


def is_amrap_exercise(reps: str | None, target: str | None) -> bool:
    return _is_amrap_cell(reps) or _is_amrap_cell(target)


def _rep_cell_parses(val: str | None) -> bool:
    if not val or _is_amrap_cell(val):
        return False
    try:
        if "-" in val:
            lo, hi = val.split("-", 1)
            int(lo), int(hi)
        else:
            int(val)
        return True
    except ValueError:
        return False


def reps_readable(reps: str | None, target: str | None) -> bool:
    """False when neither cell is AMRAP or a number/range: the 8-12 default below is then a guess,
    so the app flags the exercise and never writes back a weight for it."""
    return is_amrap_exercise(reps, target) or _rep_cell_parses(reps) or _rep_cell_parses(target)


def parse_rep_range(target: str | None, reps: str | None) -> tuple[int, int]:
    """Parse reps into (rep_min, rep_max). Target is a session hint, not the range."""
    for val in (reps, target):
        if not val or _is_amrap_cell(val):
            continue
        try:
            if "-" in val:
                lo, hi = val.split("-", 1)
                return int(lo), int(hi)
            n = int(val)
            return max(2, n - 2), n
        except ValueError:
            continue
    return 8, 12  # sensible default for AMRAP / non-numeric / missing data


# Cross-day precedence for the Structure mode map: if an exercise appears in
# several sessions (e.g. OHP heavy in Upper 1, light pump in Arms), keep the
# mode that makes an e1RM most meaningful.
_MODE_RANK = {"strength": 0, "evolve": 1, "volume": 2, "amrap": 3}


def _structure_exercise_mode(ex: Exercise) -> str:
    """Resolve a Structure exercise's mode (mirrors main's session enrichment)."""
    rep_min, rep_max = parse_rep_range(ex.target, ex.reps)
    return resolve_mode(ex.mode, rep_min, rep_max, is_amrap_exercise(ex.reps, ex.target))


def _resolve_modes(by_type: dict[str, list[Exercise]]) -> dict[str, str]:
    """Map lowercased exercise name -> resolved mode across all workout types."""
    modes: dict[str, str] = {}
    for exercises in by_type.values():
        for ex in exercises:
            mode = _structure_exercise_mode(ex)
            key = ex.name.lower()
            if key not in modes or _MODE_RANK[mode] < _MODE_RANK[modes[key]]:
                modes[key] = mode
    return modes


def get_structure_modes() -> dict[str, str]:
    """Fetch the Structure tab and resolve each exercise's progression mode.

    Degrades to {} on any failure so read endpoints never break on Structure
    access — unknown exercises just keep their capped e1RM.
    """
    try:
        import parser  # peer module (kept local to avoid import-order surprises)
        rows = sheets_client.fetch_tab(sheets_client.STRUCTURE_TAB)
        return _resolve_modes(parser.parse_structure_tab(rows))
    except Exception:
        return {}


def _sets_at_ceiling(reps: list[int], set_min: int, set_max: int, threshold: int) -> bool:
    """True if at least `set_min` of the first `set_max` sets reach `threshold`.

    Generalizes double progression to variable set ranges (e.g. 3-4): bonus
    sets logged beyond `set_max` are ignored, and you don't need every set at
    the ceiling — just `set_min` of them (order-independent). Falls back to
    evaluating every logged set when the range is unknown (0, 0).
    """
    if not reps:
        return False
    cap = set_max if set_max > 0 else len(reps)
    evaluated = reps[:cap]
    if not evaluated:
        return False
    needed = set_min if set_min > 0 else len(evaluated)
    hits = sum(1 for r in evaluated if r >= threshold)
    return hits >= needed


def get_exercise_progress(
    exercise_name: str,
    history_rows: list[HistoryRow] | None = None,
    modes: dict[str, str] | None = None,
) -> list[ExerciseProgress]:
    """Get progress data for a specific exercise.

    `history_rows`/`modes` inject the log and the Structure mode map for
    testing; they default to the History tab and the live Structure modes.
    volume/amrap exercises report estimated_1rm=0 (meaningless for that work).
    """
    history = history_rows if history_rows is not None else get_all_history()
    if modes is None:
        modes = get_structure_modes()
    exercise_name_lower = exercise_name.lower()
    has_e1rm = tracks_e1rm(modes.get(exercise_name_lower))

    progress = []
    for row in history:
        if row.exercise.lower() != exercise_name_lower:
            continue

        weight = _parse_weight(row.weight)
        set_reps = [
            _parse_reps(s)
            for s in [row.set1, row.set2, row.set3, row.set4, row.set5]
            if s
        ]
        total_reps = sum(set_reps)
        best_reps = max(set_reps) if set_reps else 0
        volume = weight * total_reps

        estimated_1rm = round(epley_e1rm(weight, best_reps), 1) if has_e1rm else 0.0

        progress.append(
            ExerciseProgress(
                date=row.date,
                weight=weight,
                volume=volume,
                best_reps=best_reps,
                estimated_1rm=estimated_1rm,
            )
        )

    return progress


def get_prs(
    history_rows: list[HistoryRow] | None = None,
    modes: dict[str, str] | None = None,
) -> list[PREntry]:
    """Get personal records for all exercises.

    `history_rows`/`modes` inject the log and the Structure mode map for
    testing; they default to the History tab and the live Structure modes.
    volume/amrap exercises keep their weight PR but report estimated_1rm=0.
    """
    history = history_rows if history_rows is not None else get_all_history()
    if modes is None:
        modes = get_structure_modes()

    # Group by exercise
    by_exercise: dict[str, list[HistoryRow]] = {}
    for row in history:
        name = row.exercise
        if name not in by_exercise:
            by_exercise[name] = []
        by_exercise[name].append(row)

    prs = []
    for exercise, rows in by_exercise.items():
        best_weight = 0.0
        best_weight_date = ""
        best_1rm = 0.0
        best_1rm_date = ""
        has_e1rm = tracks_e1rm(modes.get(exercise.lower()))

        for row in rows:
            w = _parse_weight(row.weight)
            set_reps = [
                _parse_reps(s)
                for s in [row.set1, row.set2, row.set3, row.set4, row.set5]
                if s
            ]

            if w > best_weight:
                best_weight = w
                best_weight_date = row.date

            # Epley 1RM per set (reps capped; skipped for volume/amrap modes)
            if has_e1rm:
                for reps in set_reps:
                    e1rm = epley_e1rm(w, reps)
                    if e1rm > best_1rm:
                        best_1rm = e1rm
                        best_1rm_date = row.date

        # Skip exercises with no recorded weight (bodyweight-only or empty)
        if best_weight == 0.0:
            continue

        prs.append(
            PREntry(
                exercise=exercise,
                best_weight=best_weight,
                best_weight_date=best_weight_date,
                estimated_1rm=round(best_1rm, 1),
                estimated_1rm_date=best_1rm_date,
            )
        )

    prs.sort(key=lambda p: p.exercise)
    return prs


def compute_workout_summary(
    exercises: list[Exercise],
    today_date: str,
    day_label: str | None = None,
    history_rows: list[HistoryRow] | None = None,
    modes: dict[str, str] | None = None,
) -> list[ExerciseSummary]:
    """Compute per-exercise summary comparing current session to prior history.

    Must be called BEFORE append_workout so current session isn't in history.

    When `day_label` is set, the prior comparison is scoped to that session, so a
    light Arms OHP isn't measured against the heavy Upper 1 OHP (which would show
    a false weight drop and suppress Arms PRs). `history_rows`/`modes` inject the
    prior log and the Structure mode map for testing; they default to the full
    History tab and the live Structure modes. e1RM comparisons use the capped
    Epley estimate, and volume/amrap exercises never fire a 1RM PR.
    """
    history = history_rows if history_rows is not None else get_all_history()
    if modes is None:
        modes = get_structure_modes()
    if day_label:
        wanted = _CODE_TO_LABEL.get(day_label, day_label)
        history = [r for r in history if r.day == wanted]

    # Build per-exercise prior data: best weight, best 1RM, most recent weight
    prior: dict[str, dict] = {}
    for row in history:
        name = row.exercise
        if name not in prior:
            prior[name] = {"best_weight": 0.0, "best_1rm": 0.0, "recent_weight": 0.0, "recent_date": ""}
        w = _parse_weight(row.weight)
        if w > prior[name]["best_weight"]:
            prior[name]["best_weight"] = w
        # Most recent by date
        if row.date > prior[name]["recent_date"]:
            prior[name]["recent_date"] = row.date
            prior[name]["recent_weight"] = w
        # Best 1RM (reps capped; volume/amrap exercises don't track e1RM)
        if tracks_e1rm(modes.get(name.lower())):
            set_reps = [_parse_reps(s) for s in [row.set1, row.set2, row.set3, row.set4, row.set5] if s]
            for reps in set_reps:
                e1rm = epley_e1rm(w, reps)
                if e1rm > prior[name]["best_1rm"]:
                    prior[name]["best_1rm"] = e1rm

    summaries = []
    for ex in exercises:
        if not any(s for s in ex.set_results if s):
            continue
        w = _parse_weight(ex.weight)
        set_reps = [_parse_reps(s) for s in ex.set_results if s]
        if tracks_e1rm(modes.get(ex.name.lower())):
            current_1rm = max((epley_e1rm(w, r) for r in set_reps), default=0.0)
        else:
            current_1rm = 0.0

        p = prior.get(ex.name)
        prev_weight = p["recent_weight"] if p and p["recent_weight"] > 0 else None
        weight_change = round(w - prev_weight, 2) if prev_weight is not None else None
        is_weight_pr = w > p["best_weight"] if p and w > 0 else False
        is_1rm_pr = current_1rm > p["best_1rm"] if p and current_1rm > 0 else False

        summaries.append(ExerciseSummary(
            exercise=ex.name,
            weight=w,
            prev_weight=prev_weight,
            weight_change=weight_change,
            is_weight_pr=is_weight_pr,
            is_1rm_pr=is_1rm_pr,
        ))

    return summaries


def compute_double_progression(
    exercise_name: str,
    rep_min: int,
    rep_max: int,
    history_rows: list[HistoryRow],
    current_target: int | None = None,
    mode: str = DEFAULT_MODE,
    day_label: str | None = None,
    today: str | None = None,
    increment: float = DEFAULT_INCREMENT,
) -> dict | None:
    """Compute suggested weight/target for an exercise from its history.

    `mode` selects the progression strategy (see MODES):
      - evolve/strength: double progression. A weight increase is suggested once
        `CONFIRMATION_SESSIONS` consecutive working sessions hit the ceiling
        (>= set_min sets at rep_max). strength is computed identically here; the
        suggest-only (no auto-write) behavior is enforced by the caller.
      - volume/amrap: hold the working weight; no weight/target progression.

    Per-session set ranges are read from each history row's Sets cell, so a
    session is judged against the prescription that was in force at the time.

    When `day_label` is given, history is scoped to that session (matching the
    History tab's Day column) so the same exercise in another session — with a
    different purpose/weight — can't contaminate the suggestion. It accepts both
    a short code (U1/Arm) and the stored long label (Upper 1/Arms). When omitted,
    all sessions for the exercise are pooled (legacy behaviour).
    Returns None if no history exists (use sheet defaults).

    30 Dec 2026 additions:
      - `today`: after 3+ weeks off (8+), the first session back starts at about 90% (80%) of the
        last working weight, rounded to the nearest increment, with no increase (reentry_*).
      - `increment`: the weight jump (the Structure Increment cell; default 2.5 kg).
      - Reps left in the tank on the latest session: "0" holds the weight and target; "3+" with
        rep_min reached on the required sets counts as ready to go up.
      - stall: "below_min" (the last 2 working sessions short of rep_min) or "flat" (no e1RM gain
        over the last 4 working sessions), for evolve/strength, never on a first session back.
    """
    name_lower = exercise_name.lower()
    matching = [r for r in history_rows if r.exercise.lower() == name_lower]
    # Time off is about the lift, in any workout (OHP is in U1, U2 and Arms): its latest date anywhere.
    last_done_any = max((r.date for r in matching if r.date), default=None)
    if day_label:
        wanted = _CODE_TO_LABEL.get(day_label, day_label)
        matching = [r for r in matching if r.day == wanted]
    if not matching:
        return None

    # Group by date, sort descending
    by_date: dict[str, list[HistoryRow]] = {}
    for row in matching:
        by_date.setdefault(row.date, []).append(row)
    sorted_dates = sorted(by_date.keys(), reverse=True)

    # Take up to 6 most recent sessions (to see through deload weeks)
    recent_sessions = []
    for d in sorted_dates[:6]:
        rows = by_date[d]
        # Use first row for that date (one history entry per exercise per date)
        row = rows[0]
        set_reps = [
            _parse_reps(s)
            for s in [row.set1, row.set2, row.set3, row.set4, row.set5]
            if s
        ]
        weight = _parse_weight(row.weight)
        set_min, set_max = _parse_set_range(row.sets)
        recent_sessions.append({
            "date": d,
            "reps": set_reps,
            "weight": weight,
            "notes": row.notes,
            "rir": (row.rir or "").strip(),
            "set_min": set_min,
            "set_max": set_max,
        })

    # Filter deloads: auto-detect by weight threshold + manual [DELOAD] marker.
    # Anchor the threshold to the lifter's CURRENT level — the most recent
    # session that isn't a manual [DELOAD] — not the window maximum. A deload is
    # a *temporary* dip you recover from; a sustained lower weight is your real
    # working weight, not a deload. Referencing the window max meant an old heavy
    # session (e.g. a 1RM test) raised the threshold enough to filter the real
    # current sessions as "deloads", resurrecting the old weight and
    # over-suggesting (did 70kg -> suggested 110kg).
    current = next(
        (s for s in recent_sessions if "[DELOAD]" not in (s.get("notes") or "")),
        recent_sessions[0] if recent_sessions else {"weight": 0},
    )
    working_weight = current["weight"]
    deload_threshold = working_weight * 0.85

    working_sessions = [
        s for s in recent_sessions
        if s["weight"] >= deload_threshold and "[DELOAD]" not in (s.get("notes") or "")
    ]
    if not working_sessions:
        working_sessions = [recent_sessions[0]]  # fallback: treat most recent as working

    # prev_sets/prev_weight = what user actually did last (including deloads)
    prev = recent_sessions[0]
    prev_sets = prev["reps"]
    prev_weight = prev["weight"]

    # Count consecutive working sessions at ceiling (>= set_min sets hit rep_max,
    # bonus sets beyond set_max ignored), judged per-session against the Sets
    # prescription in force at the time.
    latest_rir = working_sessions[0].get("rir", "")
    sessions_at_ceiling = 0
    for i, sess in enumerate(working_sessions):
        at_ceiling = _sets_at_ceiling(sess["reps"], sess["set_min"], sess["set_max"], rep_max)
        if i == 0 and latest_rir == "0":
            at_ceiling = False  # a grinder: hold the weight even at the top of the range
        elif i == 0 and latest_rir == "3+" and _sets_at_ceiling(sess["reps"], sess["set_min"], sess["set_max"], rep_min):
            at_ceiling = True  # 3+ left in the tank: the weight is light, go up
        if at_ceiling:
            sessions_at_ceiling += 1
        else:
            break

    base_weight = working_sessions[0]["weight"]
    if current_target is None:
        current_target = rep_max

    # Back after time off: the first session back starts lighter (amrap is bodyweight: untouched).
    reentry_percent = reentry_weeks = None
    if today and mode != "amrap" and base_weight > 0 and not is_bodyweight(exercise_name):
        try:
            gap = (date.fromisoformat(today) - date.fromisoformat(last_done_any or prev["date"])).days
        except ValueError:
            gap = 0
        if gap > REENTRY_LONG_DAYS:
            reentry_percent = 80
        elif gap > REENTRY_DAYS:
            reentry_percent = 90
        if reentry_percent is not None:
            reentry_weeks = gap // 7
            step = increment if increment > 0 else DEFAULT_INCREMENT
            base_weight = max(0.0, round(round(base_weight * reentry_percent / 100 / step) * step, 2))  # nearest step
            sessions_at_ceiling = 0

    stall = None
    if reentry_percent is None and mode in ("evolve", "strength"):
        # Judge only the sessions since the last break: comparing a lift building back up with its
        # heavier pre-break sessions would call it stalled while it's getting stronger.
        since_break = [working_sessions[0]] if working_sessions else []
        for a, b in zip(working_sessions, working_sessions[1:]):
            try:
                if (date.fromisoformat(a["date"]) - date.fromisoformat(b["date"])).days > REENTRY_DAYS:
                    break
            except ValueError:
                break
            since_break.append(b)
        stall = _stall_reason(since_break, rep_min)

    if reentry_percent is not None:
        suggested_weight = str(base_weight) if base_weight > 0 else None
        suggested_target = str(current_target)
    elif mode in ("volume", "amrap"):
        # Log-only modes: hold the working weight, no target evolution.
        suggested_weight = str(base_weight) if base_weight > 0 else None
        suggested_target = str(current_target)
    elif latest_rir == "0":
        suggested_weight = str(base_weight) if base_weight > 0 else None
        suggested_target = str(current_target)
    elif sessions_at_ceiling >= CONFIRMATION_SESSIONS:
        suggested_weight = str(round(base_weight + increment, 2))
        suggested_target = str(rep_min)
    else:
        suggested_weight = str(base_weight) if base_weight > 0 else None
        # Bump target if the most recent working session hit current_target on
        # >= set_min sets (bonus sets ignored, same as the ceiling check).
        latest = working_sessions[0]
        if _sets_at_ceiling(latest["reps"], latest["set_min"], latest["set_max"], current_target) and current_target < rep_max:
            suggested_target = str(current_target + 1)
        else:
            suggested_target = str(current_target)

    return {
        "suggested_weight": suggested_weight,
        "suggested_target": suggested_target,
        "prev_sets": prev_sets,
        "prev_weight": prev_weight,
        # The last working (non-deload) weight: where a strength card starts, so a deload week
        # doesn't reset it (review, 30 Dec 2026). prev_weight can be the deload.
        "working_weight": base_weight,
        # What he noted last time (seat notch, bench hole...), shown on the card next to "Last:".
        "prev_notes": (prev.get("notes") or "").replace("[DELOAD]", "").strip(),
        "sessions_at_ceiling": sessions_at_ceiling,
        "reentry_percent": reentry_percent,
        "reentry_weeks": reentry_weeks,
        "stall": stall,
    }


def _e1rm(weight: float, reps: list[int]) -> float:
    """Best estimated 1RM of a session (Epley)."""
    return max((weight * (1 + r / 30) for r in reps if r > 0), default=0.0)


def _stall_reason(working_sessions: list[dict], rep_min: int) -> str | None:
    """'below_min': the last 2 working sessions each had fewer than the required sets at rep_min.
    'flat': the best e1RM of the last 4 working sessions is no better than the one before them."""
    def short(s: dict) -> bool:
        need = s["set_min"] or len(s["reps"]) or 1
        return sum(1 for r in s["reps"] if r >= rep_min) < need
    if len(working_sessions) >= 2 and all(short(s) for s in working_sessions[:2]):
        return "below_min"
    if len(working_sessions) >= 5:
        recent = max(_e1rm(s["weight"], s["reps"]) for s in working_sessions[:4])
        if recent <= _e1rm(working_sessions[4]["weight"], working_sessions[4]["reps"]):
            return "flat"
    return None


def get_history_sessions(type_filter: str | None = None, limit: int = 50, offset: int = 0) -> list[HistorySession]:
    """Group all History rows by (date, day), return sorted most-recent-first."""
    all_rows = get_all_history()

    # Resolve filter: accept both short codes (U1) and long labels (Upper 1)
    filter_label = None
    if type_filter:
        upper = type_filter.upper()
        filter_label = _CODE_TO_LABEL.get(type_filter) or _CODE_TO_LABEL.get(upper)
        if not filter_label:
            filter_label = type_filter  # already a long label

    # Group by (date, day)
    grouped: dict[tuple[str, str], list[HistoryRow]] = {}
    for row in all_rows:
        key = (row.date, row.day)
        if filter_label and row.day != filter_label:
            continue
        grouped.setdefault(key, []).append(row)

    # Sort by date descending
    sorted_keys = sorted(grouped.keys(), key=lambda k: k[0], reverse=True)

    sessions = []
    for d, day in sorted_keys[offset:offset + limit]:
        sessions.append(HistorySession(date=d, day=day, exercises=grouped[(d, day)]))
    return sessions


def get_history_session(date_str: str, day: str) -> HistorySession | None:
    """Single session lookup by date and day."""
    day_label = _CODE_TO_LABEL.get(day, day)
    all_rows = get_all_history()
    matching = [r for r in all_rows if r.date == date_str and r.day == day_label]
    if not matching:
        return None
    return HistorySession(date=date_str, day=day, exercises=matching)


def append_completed_workout(day: str, exercises: list[CompletedExercise], is_deload: bool = False, workout_date: str | None = None):
    """Append completed exercises from frontend payload to History tab."""
    today = workout_date or date.today().isoformat()
    day_label = _CODE_TO_LABEL.get(day, day)  # U1 → Upper 1

    # The duplicate check must see what is on the sheet now, not a cached copy.
    sheets_client.invalidate(HISTORY_TAB)
    existing = get_all_history(strict=True)
    # The RIR column was added later: name it in the header the first time it's needed.
    try:
        header = (sheets_client.fetch_tab(HISTORY_TAB) or [[]])[0]
        if len(header) <= RIR_COL or header[RIR_COL] != "RIR":
            sheets_client.write_cells(HISTORY_TAB, [{"row": 0, "col": RIR_COL, "value": "RIR"}])
    except Exception:
        pass  # only a label: never let it block saving the workout
    existing_keys: set[tuple[str, str]] = set()
    for row in existing:
        existing_keys.add((row.date, row.exercise))

    rows = []
    for ex in exercises:
        if not any(s for s in ex.set_results if s):
            continue
        if (today, ex.name) in existing_keys:
            continue
        notes = ex.notes
        if is_deload and "[DELOAD]" not in notes:
            notes = f"[DELOAD] {notes}".strip()
        row = [
            today,
            day_label,
            ex.name,
            ex.weight,
            ex.sets,
            *[s if s else "" for s in (ex.set_results + [""] * 5)[:5]],
            *[r if r else "" for r in (ex.rest_times + [""] * 4)[:4]],
            notes,
            ex.rir or "",
        ]
        rows.append(row)

    if rows:
        sheets_client.append_rows(HISTORY_TAB, rows)


def get_streak_data() -> StreakData:
    """Compute workout streak data from history."""
    history = get_all_history()

    # Extract distinct workout dates
    dates_set: set[str] = set()
    for row in history:
        if row.date:
            dates_set.add(row.date)

    workout_dates = sorted(dates_set)
    total_workouts = len(workout_dates)

    today = date.today()

    # This week (Monday = 0)
    week_start = today - timedelta(days=today.weekday())
    week_start_str = week_start.isoformat()
    workouts_this_week = sum(1 for d in workout_dates if d >= week_start_str)

    # This month
    month_start_str = today.replace(day=1).isoformat()
    workouts_this_month = sum(1 for d in workout_dates if d >= month_start_str)

    # Weekly streaks: group dates into ISO weeks, walk backwards from current week
    date_objects = []
    for d_str in workout_dates:
        try:
            date_objects.append(datetime.strptime(d_str, "%Y-%m-%d").date())
        except ValueError:
            continue

    weeks_with_workouts: set[tuple[int, int]] = set()
    for d in date_objects:
        iso = d.isocalendar()
        weeks_with_workouts.add((iso[0], iso[1]))

    # Current streak: walk backwards from current week, count consecutive weeks
    current_streak = 0
    check = today
    while True:
        iso = check.isocalendar()
        if (iso[0], iso[1]) in weeks_with_workouts:
            current_streak += 1
        else:
            break
        check = check - timedelta(weeks=1)
        if not date_objects or check < date_objects[0] - timedelta(weeks=1):
            break

    # Best streak: scan all weeks chronologically
    best_streak = 0
    if date_objects:
        all_weeks = sorted(weeks_with_workouts)
        streak = 1
        for i in range(1, len(all_weeks)):
            prev_year, prev_week = all_weeks[i - 1]
            curr_year, curr_week = all_weeks[i]
            # Check if consecutive: same year and week+1, or year boundary
            prev_date = date.fromisocalendar(prev_year, prev_week, 1)
            curr_date = date.fromisocalendar(curr_year, curr_week, 1)
            if (curr_date - prev_date).days == 7:
                streak += 1
            else:
                best_streak = max(best_streak, streak)
                streak = 1
        best_streak = max(best_streak, streak)
    best_streak = max(best_streak, current_streak)

    return StreakData(
        current_streak=current_streak,
        best_streak=best_streak,
        workouts_this_week=workouts_this_week,
        workouts_this_month=workouts_this_month,
        total_workouts=total_workouts,
        workout_dates=workout_dates,
    )
