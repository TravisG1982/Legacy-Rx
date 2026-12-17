import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useVisibleOrderRefresh } from "./use-visible-order-refresh";

const effects = vi.hoisted(() => ({
  cleanup: undefined as (() => void) | undefined,
}));
vi.mock("react", () => ({
  useEffect: (setup: () => (() => void) | undefined) => {
    effects.cleanup = setup();
  },
  useRef: (current: unknown) => ({ current }),
}));

class TestTab extends EventTarget {
  visibilityState = "visible";

  show(visible: boolean) {
    this.visibilityState = visible ? "visible" : "hidden";
    this.dispatchEvent(new Event("visibilitychange"));
  }
}

let tab: TestTab;

beforeEach(() => {
  tab = new TestTab();
  vi.stubGlobal("document", tab);
  vi.useFakeTimers();
});
afterEach(() => {
  effects.cleanup?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("refreshes after one visible minute, pauses while hidden, and catches up on return", async () => {
  const refresh = vi.fn(async () => {});
  useVisibleOrderRefresh(refresh);
  await vi.advanceTimersByTimeAsync(59_999);
  expect(refresh).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(refresh).toHaveBeenCalledTimes(1);
  tab.show(false);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  tab.show(true);
  expect(refresh).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(refresh).toHaveBeenCalledTimes(3);
});

it("does not overlap requests or restart its timer after unmounting during a refresh", async () => {
  let finish!: () => void;
  const refresh = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  useVisibleOrderRefresh(refresh);
  await vi.advanceTimersByTimeAsync(60_000);
  tab.show(false);
  tab.show(true);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(refresh).toHaveBeenCalledTimes(1);

  effects.cleanup?.();
  effects.cleanup = undefined;
  finish();
  tab.show(false);
  tab.show(true);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(refresh).toHaveBeenCalledTimes(1);
});
