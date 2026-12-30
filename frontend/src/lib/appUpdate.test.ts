import { describe, expect, it } from "vitest";
import { AUTO_UPDATE_WINDOW_MS, updateAction } from "./appUpdate";

describe("installing a new version", () => {
  it("nothing to do without a new version", () => {
    expect(updateAction({ needRefresh: false, workoutActive: false, msSinceShown: 0 })).toBe("none");
  });
  it("installs straight away just after he opens the app, with no workout going", () => {
    expect(updateAction({ needRefresh: true, workoutActive: false, msSinceShown: 3000 })).toBe("auto");
  });
  it("never reloads under him mid-workout: offers it instead", () => {
    expect(updateAction({ needRefresh: true, workoutActive: true, msSinceShown: 3000 })).toBe("offer");
  });
  it("offers it once he's been using the app a while", () => {
    expect(updateAction({ needRefresh: true, workoutActive: false, msSinceShown: AUTO_UPDATE_WINDOW_MS + 1 })).toBe("offer");
  });
});
