import type { Exercise } from "../api/gym";

// The weight a Today card starts at. The card shows it and, unless he changes it, the save sends it,
// so the two can never differ again (29 Dec review: evolve cards showed the suggestion but saved the
// sheet weight; strength cards started at a sheet weight the app never updates).

/** "117.5kg" -> "117.5", "40.0" -> "40"; anything that isn't a plain number is kept as typed. */
function tidy(w: string): string {
  const s = w.trim().replace(/\s*kg$/i, "");
  return /^\d+(\.\d+)?$/.test(s) ? String(parseFloat(s)) : s;
}

export function startingWeight(ex: Exercise): string {
  const mode = ex.mode || "evolve";
  // Back after time off: every mode starts at the lighter weight its "Back after" tag describes.
  if (ex.reentry_percent != null && ex.suggested_weight != null) return tidy(ex.suggested_weight);
  if (mode === "evolve" && ex.suggested_weight != null) return tidy(ex.suggested_weight);
  // Strength: the last working weight, so a deload week doesn't reset it (prev_weight can be the deload).
  const working = ex.working_weight ?? ex.prev_weight;
  if (mode === "strength" && working != null) return tidy(String(working));
  return tidy(ex.weight);
}
