// New app versions (29 Dec review: they waited behind a button in Settings, so fixes could take days
// to reach his phone). Installing reloads the app, so it happens on its own only when that can't
// interrupt anything: just after the app was opened or brought back, with no Today workout going.
// Otherwise a "new version ready" bar offers it.

/** How soon after the app is opened (or brought back) a new version may install itself. */
export const AUTO_UPDATE_WINDOW_MS = 20_000;

export function updateAction(i: { needRefresh: boolean; workoutActive: boolean; msSinceShown: number }): "none" | "auto" | "offer" {
  if (!i.needRefresh) return "none";
  return !i.workoutActive && i.msSinceShown <= AUTO_UPDATE_WINDOW_MS ? "auto" : "offer";
}
