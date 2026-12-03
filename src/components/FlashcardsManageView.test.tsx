// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FlashcardsManageView from "./FlashcardsManageView";

const { apiCall } = vi.hoisted(() => ({ apiCall: vi.fn() }));
vi.mock("../lib/hooks/useApi", () => ({ useApi: () => ({ apiCall, isAuthenticated: true }) }));
let container: HTMLDivElement;
let root: Root;
const direction = (id: string, name: string) => ({
  id,
  direction: name,
  due_at: "2090-02-01T12:00:00Z",
  fsrs_state: "Review",
  stability: 10,
  difficulty: 5,
  scheduled_days: 60,
  elapsed_days: 1,
  learning_steps: 0,
  reps: 4,
  lapses: 1,
  last_review_at: "2026-01-01T12:00:00Z",
  reset_at: null,
});
const card = {
  id: "card",
  phrase_id: "phrase",
  en_text: "Remember",
  pl_text: "Pamiętać",
  notebook_id: "book",
  notebook_name: "Notebook",
  directions: [direction("en", "en_to_pl"), direction("pl", "pl_to_en")],
};
function button(text: string) {
  const found = [...container.querySelectorAll("button")].find((item) => item.textContent === text);
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
async function choose(label: string, value: string) {
  const select = [...container.querySelectorAll("label")]
    .find((item) => item.textContent?.startsWith(label))
    ?.querySelector("select");
  if (!select) throw new Error(`Missing select: ${label}`);
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  apiCall.mockReset();
  apiCall.mockImplementation(async (_url: string, options?: RequestInit) =>
    options?.method === "POST"
      ? { updated: 2 }
      : { items: [card], total: 1, notebooks: [{ id: "book", name: "Notebook" }], page_size: 50 }
  );
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value() {
        this.setAttribute("open", "");
      },
    },
    close: {
      configurable: true,
      value() {
        this.removeAttribute("open");
      },
    },
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<FlashcardsManageView />));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("flashcard management interactions", () => {
  it("previews both directions by default and cancels without writing", async () => {
    await click("Reset");
    const dialog = container.querySelector("dialog");
    expect(dialog?.open).toBe(true);
    expect(dialog?.textContent).toContain("1 phrases · 2 directions");
    expect(dialog?.textContent).toContain("introduction limit");
    await click("Cancel");
    expect(dialog?.open).toBe(false);
    expect(apiCall.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  });
  it("resets only the selected direction and refreshes the list", async () => {
    await choose("Apply to", "pl_to_en");
    await click("Reset");
    expect(container.querySelector("dialog")?.textContent).toContain("1 directions");
    await click("Confirm reset");
    const mutation = apiCall.mock.calls.find(([, options]) => options?.method === "POST");
    const body = JSON.parse(mutation?.[1].body);
    expect(body.action).toBe("reset");
    expect(body.expected.map((d: { id: string }) => d.id)).toEqual(["pl"]);
    expect(container.querySelector("dialog")?.open).toBe(false);
    expect(container.textContent).toContain("review history preserved");
    expect(apiCall.mock.calls.filter(([, options]) => options?.method !== "POST")).toHaveLength(2);
  });
  it("uses selected phrases for bulk preview and freezes the preview time on save", async () => {
    await act(async () =>
      container.querySelector<HTMLInputElement>('input[aria-label="Select all phrases on this page"]')?.click()
    );
    await click("Preview changes");
    expect(container.querySelector("dialog")?.textContent).toContain("Halve remaining time");
    await click("Apply changes");
    const mutation = apiCall.mock.calls.find(([, options]) => options?.method === "POST");
    const body = JSON.parse(mutation?.[1].body);
    expect(body.action).toBe("half");
    expect(body.expected).toHaveLength(2);
    expect(Number.isFinite(Date.parse(body.reference_at))).toBe(true);
    expect(container.textContent).toContain("0 phrases selected");
  });
  it("keeps the preview open on conflict and lets the user cancel and refresh", async () => {
    apiCall.mockImplementation(async (_url: string, options?: RequestInit) => {
      if (options?.method === "POST")
        throw new Error("Flashcards changed since the preview. Refresh the table and try again.");
      return { items: [card], total: 1, notebooks: [], page_size: 50 };
    });
    await click("Now");
    await click("Apply changes");
    expect(container.querySelector("dialog")?.open).toBe(true);
    expect(container.querySelector('dialog [role="alert"]')?.textContent).toContain("Flashcards changed");
    await click("Cancel");
    await click("Refresh");
    expect(container.querySelector("dialog")?.open).toBe(false);
  });
});
