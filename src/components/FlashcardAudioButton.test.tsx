// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FlashcardAudioButton from "./FlashcardAudioButton";

let container: HTMLDivElement;
let root: Root;
let button: HTMLButtonElement;
let onPlay: ReturnType<typeof vi.fn>;

function pointer(type: string, extra = {}) {
  const event = new Event(type, { bubbles: true });
  Object.assign(event, { pointerId: 1, isPrimary: true, button: 0, clientX: 20, clientY: 20, ...extra });
  act(() => button.dispatchEvent(event));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  onPlay = vi.fn();
  act(() => root.render(<FlashcardAudioButton onPlay={onPlay} />));
  const rendered = container.querySelector("button");
  if (!rendered) throw new Error("Speaker button was not rendered");
  button = rendered;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("flashcard speaker gestures", () => {
  it("plays one voice on tap and suppresses the following browser click", () => {
    pointer("pointerdown");
    pointer("pointerup");
    act(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(onPlay.mock.calls).toEqual([[false]]);
  });

  it("shows readiness after 900ms, plays all voices on release, and suppresses the click", () => {
    pointer("pointerdown");
    act(() => vi.advanceTimersByTime(900));
    expect(button.textContent).toContain("Release to play all voices");
    expect(onPlay).not.toHaveBeenCalled();
    pointer("pointerup");
    act(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(onPlay.mock.calls).toEqual([[true]]);
  });

  it.each(["pointercancel", "pointermove", "pointerout"])("cancels a hold on %s", (type) => {
    pointer("pointerdown");
    pointer(type, { clientY: 100, relatedTarget: document.body });
    act(() => vi.advanceTimersByTime(1000));
    pointer("pointerup");
    act(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(onPlay).not.toHaveBeenCalled();
  });

  it("supports keyboard click and Shift+Enter through the native button click", () => {
    act(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
    act(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0, shiftKey: true })));
    expect(onPlay.mock.calls).toEqual([[false], [true]]);
  });
});
