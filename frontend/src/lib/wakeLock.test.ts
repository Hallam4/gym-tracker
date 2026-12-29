import { describe, expect, it } from "vitest";
import { keepScreenAwake, type WakeEnv } from "./wakeLock";

// A fake phone: a wake lock that can be granted, refused or dropped, and a page that can be hidden.
function fakeEnv(opts: { supported?: boolean; refuseFirst?: boolean } = {}) {
  const handlers: Record<string, (() => void)[]> = {};
  const state = { visible: true, requests: 0, held: 0, refuseNext: !!opts.refuseFirst };
  let dropHeld: (() => void) | null = null;
  const env: WakeEnv = {
    wakeLock: opts.supported === false ? undefined : {
      request: async () => {
        state.requests++;
        if (state.refuseNext) {
          state.refuseNext = false;
          throw new DOMException("not allowed", "NotAllowedError");
        }
        state.held++;
        const listeners: (() => void)[] = [];
        let released = false;
        const drop = () => {
          if (released) return;
          released = true;
          state.held--;
          listeners.forEach((l) => l());
        };
        dropHeld = drop;
        return { get released() { return released; }, release: async () => drop(), addEventListener: (_t: "release", l: () => void) => listeners.push(l) };
      },
    },
    visible: () => state.visible,
    on: (event, handler) => { (handlers[event] ??= []).push(handler); },
    off: (event, handler) => { handlers[event] = (handlers[event] ?? []).filter((h) => h !== handler); },
  };
  const fire = (event: string) => (handlers[event] ?? []).forEach((h) => h());
  const settle = () => new Promise((r) => setTimeout(r, 0));
  // The phone drops the lock when the app is hidden.
  const hide = () => { state.visible = false; dropHeld?.(); fire("visibilitychange"); };
  const show = () => { state.visible = true; fire("visibilitychange"); };
  return { env, state, fire, settle, hide, show, handlers };
}

describe("keeping the screen awake while the app is open", () => {
  it("asks for the lock straight away when the app is on screen", async () => {
    const f = fakeEnv();
    keepScreenAwake(f.env);
    await f.settle();
    expect(f.state.held).toBe(1);
  });

  it("asks again when he comes back to the app (the phone drops it when he leaves)", async () => {
    const f = fakeEnv();
    keepScreenAwake(f.env);
    await f.settle();
    f.hide();
    expect(f.state.held).toBe(0);
    f.show();
    await f.settle();
    expect(f.state.held).toBe(1);
  });

  it("doesn't ask while the app is hidden", async () => {
    const f = fakeEnv();
    f.state.visible = false;
    keepScreenAwake(f.env);
    await f.settle();
    expect(f.state.requests).toBe(0);
  });

  it("a refused first ask is retried on his next tap", async () => {
    const f = fakeEnv({ refuseFirst: true });
    keepScreenAwake(f.env);
    await f.settle();
    expect(f.state.held).toBe(0);
    f.fire("pointerdown");
    await f.settle();
    expect(f.state.held).toBe(1);
  });

  it("never holds two locks: taps while it's held or being asked for do nothing", async () => {
    const f = fakeEnv();
    keepScreenAwake(f.env);
    f.fire("pointerdown"); // while the first ask is still pending
    await f.settle();
    f.fire("pointerdown"); // while held
    await f.settle();
    expect(f.state.requests).toBe(1);
    expect(f.state.held).toBe(1);
  });

  it("does nothing on a phone without the feature", async () => {
    const f = fakeEnv({ supported: false });
    expect(() => keepScreenAwake(f.env)).not.toThrow();
    f.fire("pointerdown");
    await f.settle();
    expect(f.state.requests).toBe(0);
  });

  it("stopping lets the screen sleep again and stops listening", async () => {
    const f = fakeEnv();
    const stop = keepScreenAwake(f.env);
    await f.settle();
    stop();
    await f.settle();
    expect(f.state.held).toBe(0);
    expect((f.handlers.visibilitychange ?? []).length + (f.handlers.pointerdown ?? []).length).toBe(0);
  });
});
