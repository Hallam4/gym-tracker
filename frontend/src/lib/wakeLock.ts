// Keep the phone's screen on while the app is open (user, 29 Dec 2026: stop it going to sleep mid-workout).
// Uses the Screen Wake Lock API (iPhone home-screen apps from iOS 18.4). The phone drops the lock
// whenever the app is hidden, so it is asked for again on coming back, and on the next tap if an ask
// was refused. Without the API this does nothing.

interface Sentinel {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
}

export interface WakeEnv {
  wakeLock?: { request(type: "screen"): Promise<Sentinel> };
  visible: () => boolean;
  on: (event: "visibilitychange" | "pointerdown", handler: () => void) => void;
  off: (event: "visibilitychange" | "pointerdown", handler: () => void) => void;
}

/** Start keeping the screen awake; returns a function that stops it. */
export function keepScreenAwake(env: WakeEnv): () => void {
  let held: Sentinel | null = null;
  let asking = false;
  let stopped = false;

  const ask = () => {
    if (!env.wakeLock || stopped || asking || (held && !held.released) || !env.visible()) return;
    asking = true;
    env.wakeLock.request("screen").then(
      (s) => {
        if (stopped) {
          void s.release();
          return;
        }
        held = s;
        s.addEventListener("release", () => { if (held === s) held = null; });
      },
      () => { /* refused (e.g. low power mode): the next tap or return asks again */ },
    ).finally(() => { asking = false; });
  };
  const onVisibility = () => { if (env.visible()) ask(); };

  env.on("visibilitychange", onVisibility);
  env.on("pointerdown", ask);
  ask();

  return () => {
    stopped = true;
    env.off("visibilitychange", onVisibility);
    env.off("pointerdown", ask);
    if (held) void held.release();
    held = null;
  };
}

/** The real browser. */
export function browserWakeEnv(): WakeEnv {
  const nav = navigator as Navigator & { wakeLock?: WakeEnv["wakeLock"] };
  return {
    wakeLock: nav.wakeLock,
    visible: () => document.visibilityState === "visible",
    on: (event, handler) => (event === "pointerdown"
      ? window.addEventListener("pointerdown", handler, { capture: true, passive: true })
      : document.addEventListener(event, handler)),
    off: (event, handler) => (event === "pointerdown"
      ? window.removeEventListener("pointerdown", handler, { capture: true })
      : document.removeEventListener(event, handler)),
  };
}
