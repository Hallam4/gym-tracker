const BASE = import.meta.env.VITE_API_URL || "";
const API_KEY = import.meta.env.VITE_API_KEY || "";

export interface Exercise {
  name: string;
  reps: string;
  sets: string;
  weight: string;
  target: string;
  set_results: string[];
  rest_times: string[];
  notes: string;
  notes_col: number | null;
  sheet_row: number;
  superset_group: number;
  suggested_weight?: string | null;
  suggested_target?: string | null;
  prev_sets?: number[] | null;
  prev_weight?: number | null;
  /** The last non-deload weight (a strength card starts here). */
  working_weight?: number | null;
  /** The note from the last session of this exercise. */
  prev_notes?: string | null;
  /** The weight jump for this exercise (Structure "Increment"); 2.5 kg when absent. */
  increment?: number | null;
  /** First session back after 3+ weeks off: the % of the last working weight it starts at. */
  reentry_percent?: number | null;
  reentry_weeks?: number | null;
  /** "below_min" (short of the minimum reps twice) or "flat" (no gain in 4 sessions). */
  stall?: "below_min" | "flat" | null;
  sessions_at_ceiling?: number | null;
  rep_min?: number | null;
  rep_max?: number | null;
  is_amrap?: boolean;
  /** true: the sheet's Reps/Target cells aren't a number, range or AMRAP, so the range is a guess. */
  reps_unreadable?: boolean;
  /** false: no exact Muscle Map row, so the muscle chart won't count it. */
  in_muscle_map?: boolean;
  mode?: string;          // resolved progression mode: strength|evolve|volume|amrap
  set_min?: number;
  set_max?: number;
  rest_seconds?: number;  // mode-aware rest timer duration
}

export interface WorkoutSession {
  day: string;
  date: string;
  tab_name: string;
  exercises: Exercise[];
}

export interface ExerciseProgress {
  date: string;
  weight: number;
  volume: number;
  best_reps: number;
  estimated_1rm: number;
}

export interface ProgressResponse {
  exercise: string;
  history: ExerciseProgress[];
}

export interface PREntry {
  exercise: string;
  best_weight: number;
  best_weight_date: string;
  estimated_1rm: number;
  estimated_1rm_date: string;
}

export interface PRsResponse {
  prs: PREntry[];
}

export interface ExerciseSummary {
  exercise: string;
  weight: number;
  prev_weight: number | null;
  weight_change: number | null;
  is_weight_pr: boolean;
  is_1rm_pr: boolean;
}

export interface WorkoutSummaryResponse {
  status: string;
  exercises_logged: number;
  exercise_summaries: ExerciseSummary[];
  new_prs_count: number;
}

export interface StreakData {
  current_streak: number;
  best_streak: number;
  workouts_this_week: number;
  workouts_this_month: number;
  total_workouts: number;
  workout_dates: string[];
}

export interface StreakResponse {
  streaks: StreakData;
}

/**
 * Longest a request may take, body included. Longer than Render's ~60 s cold start; a stalled
 * connection then fails instead of hanging, so the Prehab queue's in-flight job is retried.
 */
export const REQUEST_TIMEOUT_MS = 90_000;
/** Saving a finished workout: a sleeping server wakes, reads the history and writes, so it gets longer. */
export const WORKOUT_SAVE_TIMEOUT_MS = 180_000;

async function request<T>(url: string, init: RequestInit = {}, timeoutMs: number = REQUEST_TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE}${url}`, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(`API error: ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJSON<T>(url: string): Promise<T> {
  return request<T>(url);
}

async function postJSON<T>(url: string, body?: unknown, timeoutMs?: number): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (API_KEY) headers["X-API-Key"] = API_KEY;
  return request<T>(url, {
    method: "POST",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  }, timeoutMs);
}

async function putJSON<T>(url: string, body: unknown): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (API_KEY) headers["X-API-Key"] = API_KEY;
  return request<T>(url, {
    method: "PUT",
    headers,
    body: JSON.stringify(body),
  });
}

export interface CompletedExercise {
  name: string;
  weight: string;
  sets: string;
  reps: string;
  target: string;
  set_results: string[];
  rest_times: string[];
  notes: string;
  /** Reps left in the tank after the last set: "0" | "1" | "2" | "3+" | "". */
  rir?: string;
}

export interface CompleteWorkoutRequest {
  day: string;
  exercises: CompletedExercise[];
  is_deload: boolean;
  /** The phone's date (YYYY-MM-DD) when the workout started; the server's own date if absent. */
  date?: string;
}

export interface HistoryExercise {
  date: string;
  day: string;
  exercise: string;
  weight: string;
  sets: string;
  set1: string;
  set2: string;
  set3: string;
  set4: string;
  set5: string;
  rest1: string;
  rest2: string;
  rest3: string;
  rest4: string;
  notes: string;
}

export interface HistorySession {
  date: string;
  day: string;
  exercises: HistoryExercise[];
}

export interface HistorySessionsResponse {
  sessions: HistorySession[];
}

export interface MuscleVolume {
  volume: number;
  tier: number;
  percentile: number | null;
}

export interface WeekVolumeResponse {
  week: string;
  week_start: string;
  week_end: string;
  is_partial: boolean;
  muscles: Record<string, MuscleVolume>;
  warnings: string[];
}

export interface MuscleWeekEntry {
  week: string;
  volume: number;
  tier: number;
}

export interface MuscleHistoryResponse {
  muscle: string;
  weeks: MuscleWeekEntry[];
}

export interface PrehabSectionProgress {
  done: number;
  total: number;
}

export interface PrehabDetail {
  shoulderrehab?: PrehabSectionProgress;
  weights: Record<string, string>;
}

export interface PrehabSession {
  date: string;
  done: number;
  total: number;
  sections: Record<string, PrehabSectionProgress>;
  notes: string;
  detail?: PrehabDetail;
}

export interface PrehabHistoryResponse {
  sessions: PrehabSession[];
}

export interface PrehabCompleteRequest {
  date: string;
  done: number;
  total: number;
  sections: Record<string, PrehabSectionProgress>;
  notes: string;
  detail?: PrehabDetail;
}

export interface PrehabSetIn {
  side: "R" | "L" | "";
  set: number;
  reps: number | null;
  seconds: number | null;
  weight: string;
  unit: "kg" | "band steps" | "";
}

export interface PrehabExerciseLogReq {
  date: string;
  exercise_id: string;
  exercise: string;
  effort: "easy" | "right" | "hard" | "";
  sets: PrehabSetIn[];
}

export interface PrehabSetRow {
  date: string;
  exercise_id: string;
  exercise: string;
  side: string;
  set: number;
  reps: number | null;
  seconds: number | null;
  weight: string;
  unit: string;
  effort: string;
  saved_at: string;
}

export interface PrehabSetsResponse {
  sets: PrehabSetRow[];
}

/**
 * Daily rows fetched for the Prehab tab and the For Adham screen. Both use the ["prehab-history"]
 * query key, so both must ask for the same number of rows.
 */
export const PREHAB_HISTORY_LIMIT = 1000;

export const api = {
  // New Structure-based endpoints
  getStructure: (type: string) =>
    fetchJSON<WorkoutSession>(`/api/structure/${type}`),
  completeWorkoutNew: (data: CompleteWorkoutRequest) =>
    postJSON<WorkoutSummaryResponse>("/api/workouts/complete", data, WORKOUT_SAVE_TIMEOUT_MS),
  getHistorySessions: (params?: { type?: string; limit?: number; offset?: number }) => {
    const q = new URLSearchParams();
    if (params?.type) q.set("type", params.type);
    if (params?.limit) q.set("limit", String(params.limit));
    if (params?.offset) q.set("offset", String(params.offset));
    const qs = q.toString();
    return fetchJSON<HistorySessionsResponse>(`/api/history/sessions${qs ? `?${qs}` : ""}`);
  },
  getHistorySession: (date: string, day: string) =>
    fetchJSON<HistorySession>(`/api/history/session/${encodeURIComponent(date)}/${encodeURIComponent(day)}`),
  getProgress: (exercise: string) =>
    fetchJSON<ProgressResponse>(`/api/progress/${encodeURIComponent(exercise)}`),
  getPRs: () => fetchJSON<PRsResponse>("/api/prs"),
  getStreaks: () => fetchJSON<StreakResponse>("/api/streaks"),
  getPrehabHistory: (limit = 30) =>
    fetchJSON<PrehabHistoryResponse>(`/api/prehab/history?limit=${limit}`),
  putPrehabSets: (body: PrehabExerciseLogReq) =>
    putJSON<{ status: string }>("/api/prehab/sets", body),
  getPrehabSets: (from?: string, to?: string) => {
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    const qs = params.toString();
    return fetchJSON<PrehabSetsResponse>(`/api/prehab/sets${qs ? `?${qs}` : ""}`);
  },
  completePrehab: (data: PrehabCompleteRequest) =>
    postJSON<{ status: string }>("/api/prehab/complete", data),
  getWeekVolume: (date?: string) =>
    fetchJSON<WeekVolumeResponse>(`/api/volume/week${date ? `?date=${date}` : ""}`),
  getMuscleHistory: (muscle: string, weeks?: number) =>
    fetchJSON<MuscleHistoryResponse>(
      `/api/volume/history?muscle=${encodeURIComponent(muscle)}&weeks=${weeks ?? 12}`
    ),
};
