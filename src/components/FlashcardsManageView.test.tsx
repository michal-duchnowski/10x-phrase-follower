// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FlashcardsManageView from "./FlashcardsManageView";
import { buildFlashcardsForecast } from "../lib/flashcards-forecast";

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
  en_text: "**Remember**",
  pl_text: "*Pamiętać*",
  notebook_id: "book",
  notebook_name: "Notebook",
  directions: [direction("en", "en_to_pl"), direction("pl", "pl_to_en")],
};
const forecast = buildFlashcardsForecast(
  [
    { direction: "en_to_pl", due_at: "2026-12-04T12:00:00Z", fsrs_state: "Review" },
    { direction: "pl_to_en", due_at: "2026-12-04T12:00:00Z", fsrs_state: "Review" },
    { direction: "pl_to_en", due_at: "2026-12-03T12:00:00Z", fsrs_state: "Review" },
  ],
  new Date("2026-12-03T12:00:00Z")
);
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
  apiCall.mockImplementation(async (url: string, options?: RequestInit) =>
    options?.method === "POST"
      ? { updated: 2 }
      : url === "/api/flashcards/forecast"
        ? forecast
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
  it("renders Markdown in both table languages and the change preview", async () => {
    expect(container.querySelector("tbody strong")?.textContent).toBe("Remember");
    expect(container.querySelector("tbody em")?.textContent).toBe("Pamiętać");
    expect(container.querySelector("tbody")?.textContent).not.toContain("*");
    await click("Now");
    expect(container.querySelector("dialog strong")?.textContent).toBe("Remember");
    expect(container.querySelector("dialog em")?.textContent).toBe("Pamiętać");
    expect(container.querySelector("dialog")?.textContent).not.toContain("*");
  });
  it("escapes HTML supplied inside phrase Markdown", async () => {
    apiCall.mockResolvedValue({
      items: [{ ...card, en_text: '**Safe** <img src=x onerror="alert(1)">' }],
      total: 1,
      notebooks: [],
      page_size: 50,
    });
    await click("Refresh");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("tbody strong")?.textContent).toBe("Safe");
    expect(container.querySelector("tbody")?.textContent).toContain('<img src=x onerror="alert(1)">');
  });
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
  it("loads the chart only on demand and switches grouping and direction without fetching again", async () => {
    const calls = () => apiCall.mock.calls.filter(([url]) => url === "/api/flashcards/forecast");
    expect(calls()).toHaveLength(0);
    expect(container.querySelector("#flashcards-forecast")).toBeNull();
    await click("Show review schedule");
    expect(calls()).toHaveLength(1);
    const panel = container.querySelector("#flashcards-forecast");
    expect(panel?.textContent).toContain("independent of table filters");
    expect(panel?.querySelectorAll("tbody tr")).toHaveLength(30);
    expect(panel?.querySelectorAll("tbody tr")[1].lastElementChild?.textContent).toBe("2");
    await choose("Count directions", "en_to_pl");
    expect(panel?.querySelectorAll("tbody tr")[1].lastElementChild?.textContent).toBe("1");
    await click("12 weeks");
    expect(panel?.querySelectorAll("tbody tr")).toHaveLength(12);
    expect(panel?.querySelectorAll("tbody tr")[0].lastElementChild?.textContent).toBe("1");
    expect(calls()).toHaveLength(1);
    await click("Hide review schedule");
    expect(container.querySelector("#flashcards-forecast")).toBeNull();
    await click("Show review schedule");
    expect(calls()).toHaveLength(2);
  });
  it("refreshes the open schedule after changing card dates", async () => {
    await click("Show review schedule");
    await click("Now");
    await click("Apply changes");
    expect(apiCall.mock.calls.filter(([url]) => url === "/api/flashcards/forecast")).toHaveLength(2);
  });
  it("offers a retry when loading the chart fails", async () => {
    apiCall.mockRejectedValueOnce(new Error("Schedule unavailable"));
    await click("Show review schedule");
    expect(container.querySelector('#flashcards-forecast [role="alert"]')?.textContent).toContain(
      "Schedule unavailable"
    );
    await click("Refresh schedule");
    expect(container.querySelector('#flashcards-forecast [role="alert"]')).toBeNull();
    expect(container.querySelectorAll("#flashcards-forecast tbody tr")).toHaveLength(30);
  });
});
