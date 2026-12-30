import logging
import os
from fastapi import Depends, FastAPI, HTTPException, Header, Query
from fastapi.middleware.cors import CORSMiddleware
import sheets_client
import parser
import history
import volume
import prehab
import prehab_sets
from models import (
    Exercise,
    WorkoutSession,
    ProgressResponse,
    PRsResponse,
    WorkoutSummaryResponse,
    StreakResponse,
    CompleteWorkoutRequest,
    HistorySession,
    HistorySessionsResponse,
    WeekVolumeResponse,
    MuscleHistoryResponse,
    PrehabCompleteRequest,
    PrehabHistoryResponse,
    PrehabExerciseLog,
    PrehabSetsResponse,
)

logger = logging.getLogger(__name__)

app = FastAPI(title="Gym Tracker API", docs_url=None, redoc_url=None)

GYM_API_KEY = os.environ.get("GYM_API_KEY", "")


def _require_api_key(x_api_key: str = Header(None)):
    """Validate API key on write endpoints."""
    if not GYM_API_KEY:
        return  # No key configured — skip auth (dev mode)
    if x_api_key != GYM_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid or missing API key")


def _safe_error(e: Exception) -> str:
    """Return a sanitized error message, stripping API keys and internal details."""
    msg = str(e)
    # Google API errors contain ?key=... in URLs
    if "key=" in msg or "spreadsheetId" in msg.lower() or "googleapis" in msg:
        logger.error("Google API error (sanitized): %s", msg)
        return "Google Sheets request failed"
    return msg

app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://gym-tracker-frontend-uhu5.onrender.com"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _enrich_with_progression(session: WorkoutSession):
    """Add double-progression suggestions to each exercise in the session."""
    all_history = history.get_all_history()
    for ex in session.exercises:
        rep_min, rep_max = history.parse_rep_range(ex.target, ex.reps)
        ex.rep_min = rep_min
        ex.rep_max = rep_max
        ex.is_amrap = history.is_amrap_exercise(ex.reps, ex.target)
        ex.reps_unreadable = not history.reps_readable(ex.reps, ex.target)

        # Resolve progression mode (hybrid), set-range bounds, and rest timer.
        mode = history.resolve_mode(ex.mode, rep_min, rep_max, ex.is_amrap)
        set_min, set_max = history._parse_set_range(ex.sets)
        if set_max == 0:
            set_min, set_max = history.DEFAULT_SETS_BY_MODE.get(mode, (0, 0))
        ex.mode = mode
        ex.set_min = set_min
        ex.set_max = set_max
        ex.rest_seconds = history.REST_BY_MODE.get(mode, 240)

        current_target = int(ex.target) if ex.target and ex.target.isdigit() else rep_max
        from datetime import date as _date
        result = history.compute_double_progression(
            ex.name, rep_min, rep_max, all_history, current_target, mode=mode, day_label=session.day,
            today=_date.today().isoformat(), increment=ex.increment or history.DEFAULT_INCREMENT,
        )
        if result:
            ex.suggested_weight = result["suggested_weight"]
            ex.suggested_target = result["suggested_target"]
            ex.prev_sets = result["prev_sets"]
            ex.prev_weight = result["prev_weight"]
            ex.working_weight = result["working_weight"]
            ex.prev_notes = result["prev_notes"]
            ex.reentry_percent = result["reentry_percent"]
            ex.reentry_weeks = result["reentry_weeks"]
            ex.stall = result["stall"]
            ex.sessions_at_ceiling = result["sessions_at_ceiling"]


@app.get("/api/structure/{workout_type}", response_model=WorkoutSession)
async def get_structure(workout_type: str):
    """Get workout structure for a given type from the Structure tab."""
    wtype = workout_type.upper()
    if wtype not in sheets_client.WORKOUT_TYPES:
        for k in sheets_client.WORKOUT_TYPES:
            if k.lower() == workout_type.lower():
                wtype = k
                break
        else:
            raise HTTPException(status_code=404, detail=f"Unknown workout type: {workout_type}")

    try:
        rows = sheets_client.fetch_tab(sheets_client.STRUCTURE_TAB)
        by_type = parser.parse_structure_tab(rows)
        exercises = by_type.get(wtype, [])
        if not exercises:
            raise HTTPException(status_code=404, detail=f"No exercises found for type: {wtype}")
        from datetime import date as date_cls
        session = WorkoutSession(
            day=wtype,
            date=date_cls.today().strftime("%-d %B %Y"),
            tab_name="Structure",
            exercises=exercises,
        )
        _enrich_with_progression(session)
        volume.mark_muscle_mapped(session.exercises, volume.get_muscle_map())
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return session


@app.post("/api/workouts/complete", response_model=WorkoutSummaryResponse, dependencies=[Depends(_require_api_key)])
async def complete_workout_new(req: CompleteWorkoutRequest):
    """Complete a workout — saves to History and optionally updates Structure weights."""
    try:
        from datetime import date as date_cls
        import re
        # Dated by the phone when the workout started, so one past midnight keeps its day.
        today = req.date if req.date and re.fullmatch(r"\d{4}-\d{2}-\d{2}", req.date) else date_cls.today().isoformat()

        # Build Exercise objects for summary computation
        summary_exercises = []
        for ex in req.exercises:
            summary_exercises.append(Exercise(
                name=ex.name,
                reps=ex.reps,
                sets=ex.sets,
                weight=ex.weight,
                target=ex.target,
                set_results=ex.set_results,
                rest_times=ex.rest_times,
                notes=ex.notes,
                notes_col=None,
                sheet_row=0,
                superset_group=0,
            ))

        summaries = history.compute_workout_summary(summary_exercises, today, day_label=req.day)
        history.append_completed_workout(req.day, req.exercises, req.is_deload, workout_date=today)

        # Update Structure weight/target if double-progression fires. Read the Structure fresh:
        # a hand edit (inserted rows) since the cached read would put these writes in the wrong row.
        all_history = history.get_all_history()
        sheets_client.invalidate(sheets_client.STRUCTURE_TAB)
        rows = sheets_client.fetch_tab(sheets_client.STRUCTURE_TAB)
        by_type = parser.parse_structure_tab(rows)
        structure_exercises = by_type.get(req.day, [])

        updates = []
        header = rows[0]
        weight_col = None
        target_col = None
        for j, cell in enumerate(header):
            key = cell.strip().lower()
            if key == "weight":
                weight_col = j
            elif key == "target":
                target_col = j

        for struct_ex in structure_exercises:
            if not history.reps_readable(struct_ex.reps, struct_ex.target):
                continue  # the rep range would be a guess: never write a weight from it
            rep_min, rep_max = history.parse_rep_range(struct_ex.target, struct_ex.reps)
            is_amrap = history.is_amrap_exercise(struct_ex.reps, struct_ex.target)
            mode = history.resolve_mode(struct_ex.mode, rep_min, rep_max, is_amrap)
            current_target = int(struct_ex.target) if struct_ex.target and struct_ex.target.isdigit() else rep_max
            result = history.compute_double_progression(
                struct_ex.name, rep_min, rep_max, all_history, current_target, mode=mode, day_label=req.day,
                increment=struct_ex.increment or history.DEFAULT_INCREMENT,
            )
            if not result:
                continue
            # Only evolve auto-writes back. strength is suggest-only; volume/amrap
            # never chase weight.
            if not history.auto_writes_weight(mode):
                continue
            if result["sessions_at_ceiling"] >= history.CONFIRMATION_SESSIONS and result["suggested_weight"] and weight_col is not None:
                updates.append({"row": struct_ex.sheet_row, "col": weight_col, "value": f"{result['suggested_weight']}kg"})
            if target_col is not None and result["suggested_target"]:
                updates.append({"row": struct_ex.sheet_row, "col": target_col, "value": result["suggested_target"]})

        if updates:
            sheets_client.update_structure_cells(updates)

    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))

    new_prs = sum(1 for s in summaries if s.is_weight_pr or s.is_1rm_pr)
    return WorkoutSummaryResponse(
        status="ok",
        exercises_logged=len(summaries),
        exercise_summaries=summaries,
        new_prs_count=new_prs,
    )


@app.get("/api/history/sessions", response_model=HistorySessionsResponse)
async def get_history_sessions(type: str | None = None, limit: int = 50, offset: int = 0):
    """Get history sessions, optionally filtered by type."""
    try:
        sessions = history.get_history_sessions(type_filter=type, limit=limit, offset=offset)
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return HistorySessionsResponse(sessions=sessions)


@app.get("/api/history/session/{date}/{day}", response_model=HistorySession)
async def get_history_session(date: str, day: str):
    """Get a single history session by date and day."""
    try:
        session = history.get_history_session(date, day)
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


@app.post("/api/prehab/complete", response_model=dict, dependencies=[Depends(_require_api_key)])
async def complete_prehab(req: PrehabCompleteRequest):
    """Save a completed prehab session (overwrites today's row if present)."""
    try:
        prehab.save_prehab_session(req)
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return {"status": "ok"}


@app.get("/api/prehab/history", response_model=PrehabHistoryResponse)
async def get_prehab_history(limit: int = 30):
    """Completed prehab sessions, newest-first."""
    try:
        sessions = prehab.get_prehab_sessions(limit=limit)
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return PrehabHistoryResponse(sessions=sessions)


@app.put("/api/prehab/sets", response_model=dict, dependencies=[Depends(_require_api_key)])
async def put_prehab_sets(log: PrehabExerciseLog):
    """Replace the logged sets for one exercise on one date."""
    try:
        prehab_sets.save_exercise_log(log)
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return {"status": "ok"}


@app.get("/api/prehab/sets", response_model=PrehabSetsResponse)
async def get_prehab_sets(
    date_from: str | None = Query(None, alias="from"),
    date_to: str | None = Query(None, alias="to"),
):
    """Logged prehab sets, optionally within an inclusive date range."""
    try:
        sets = prehab_sets.get_sets(date_from, date_to)
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return PrehabSetsResponse(sets=sets)


@app.get("/api/streaks", response_model=StreakResponse)
async def get_streaks():
    """Get workout streak and consistency data."""
    try:
        data = history.get_streak_data()
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return StreakResponse(streaks=data)


@app.get("/api/prs", response_model=PRsResponse)
async def get_prs():
    try:
        prs = history.get_prs()
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return PRsResponse(prs=prs)


@app.get("/api/progress/{exercise}", response_model=ProgressResponse)
async def get_progress(exercise: str):
    try:
        data = history.get_exercise_progress(exercise)
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return ProgressResponse(exercise=exercise, history=data)


@app.get("/api/volume/week", response_model=WeekVolumeResponse)
async def get_volume_week(date: str | None = None):
    """Get per-muscle volume for the ISO week containing the given date."""
    try:
        target = None
        if date:
            from datetime import date as date_cls
            target = date_cls.fromisoformat(date)
        data = volume.get_week_volume(target)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD.")
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return WeekVolumeResponse(**data)


@app.get("/api/volume/history", response_model=MuscleHistoryResponse)
async def get_volume_history(muscle: str, weeks: int = 12):
    """Get weekly volume time series for a single muscle."""
    if weeks < 1 or weeks > 52:
        raise HTTPException(status_code=400, detail="weeks must be between 1 and 52")
    try:
        data = volume.get_muscle_history(muscle, weeks)
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))
    return MuscleHistoryResponse(**data)


@app.post("/api/admin/populate-muscle-map", dependencies=[Depends(_require_api_key)])
async def populate_muscle_map():
    """One-time endpoint to populate the Muscle Map tab."""
    try:
        from populate_muscle_map import HEADER, EXERCISES
        service = sheets_client._get_service()
        tab = "Muscle Map"
        # Clear existing
        service.spreadsheets().values().clear(
            spreadsheetId=sheets_client.SPREADSHEET_ID,
            range=f"'{tab}'",
        ).execute()
        # Write all rows
        rows = [HEADER] + EXERCISES
        service.spreadsheets().values().update(
            spreadsheetId=sheets_client.SPREADSHEET_ID,
            range=f"'{tab}'!A1",
            valueInputOption="RAW",
            body={"values": rows},
        ).execute()
        sheets_client.invalidate_cache()
        return {"status": "ok", "exercises_written": len(EXERCISES)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))


@app.patch("/api/structure/weight", dependencies=[Depends(_require_api_key)])
async def update_weight(exercise: str, weight: float | None = None, target: int | None = None, workout_type: str | None = None, new_name: str | None = None):
    """Update an exercise's weight, target, and/or name in the Structure tab."""
    if weight is None and target is None and new_name is None:
        raise HTTPException(status_code=400, detail="Provide weight, target, and/or new_name")
    try:
        sheets_client.invalidate(sheets_client.STRUCTURE_TAB)  # rows found in a stale read would be the wrong rows
        rows = sheets_client.fetch_tab(sheets_client.STRUCTURE_TAB)
        by_type = parser.parse_structure_tab(rows)
        header = rows[0]
        col_map = {c.strip().lower(): j for j, c in enumerate(header)}
        weight_col = col_map.get("weight")
        target_col = col_map.get("target")
        exercise_col = col_map.get("exercise", 1)

        updates = []
        matched = 0
        for wtype, exercises in by_type.items():
            if workout_type and wtype.upper() != workout_type.upper():
                continue
            for ex in exercises:
                if ex.name.lower() == exercise.lower():
                    matched += 1
                    if new_name is not None:
                        updates.append({"row": ex.sheet_row, "col": exercise_col, "value": new_name})
                    if weight is not None and weight_col is not None:
                        updates.append({"row": ex.sheet_row, "col": weight_col, "value": f"{weight}kg"})
                    if target is not None and target_col is not None:
                        updates.append({"row": ex.sheet_row, "col": target_col, "value": str(target)})

        if not matched:
            raise HTTPException(status_code=404, detail=f"Exercise '{exercise}' not found")

        sheets_client.update_structure_cells(updates)
        sheets_client.invalidate_cache()
        result = {"status": "ok", "updated": matched, "exercise": new_name or exercise}
        if weight is not None:
            result["weight"] = weight
        if target is not None:
            result["target"] = target
        if new_name is not None:
            result["new_name"] = new_name
        return result
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=_safe_error(e))


@app.post("/api/cache/invalidate", dependencies=[Depends(_require_api_key)])
async def invalidate_cache():
    sheets_client.invalidate_cache()
    return {"status": "ok"}


@app.get("/")
async def root():
    return {"app": "Gym Tracker API", "health": "/health"}


@app.get("/health")
async def health():
    return {"status": "ok"}
