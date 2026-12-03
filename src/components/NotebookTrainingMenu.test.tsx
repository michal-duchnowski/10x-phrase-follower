// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import NotebookTrainingMenu from "./NotebookTrainingMenu";

it.each([
  "/notebooks/example/training",
  "/notebooks/example/training?phrase_ids=one%2Ctwo&difficulty=hard&pinned=1&notebook_ids=source",
])("opens direction links preserving the training selection in %s", (href) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() => root.render(<NotebookTrainingMenu href={href} />));
    const trigger = container.querySelector("button");
    if (!trigger) throw new Error("Missing training menu trigger");
    expect(container.querySelector('[role="menu"]')).toBeNull();
    act(() => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const links = Array.from(container.querySelectorAll<HTMLAnchorElement>('[role="menuitem"]'));
    expect(links.map((link) => link.textContent)).toEqual(["Both directions", "PL → EN", "EN → PL"]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(
      ["both", "pl_to_en", "en_to_pl"].map(
        (direction) => `${href}${href.includes("?") ? "&" : "?"}direction=${direction}`
      )
    );
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
