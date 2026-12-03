import { describe, expect, it } from "vitest";
import { filterManagedCards, proposedDue, type ManagedDirection, type ManagedFlashcard } from "./flashcards-manage";

const now = "2026-12-03T12:00:00.000Z";
function managedDirection(
  id = "a",
  due = "2027-02-01T12:00:00.000Z",
  state: ManagedDirection["fsrs_state"] = "Review"
): ManagedDirection {
  return {
    id,
    direction: "en_to_pl",
    due_at: due,
    fsrs_state: state,
    stability: 10,
    difficulty: 5,
    scheduled_days: 60,
    elapsed_days: 1,
    learning_steps: 0,
    reps: state === "New" ? 0 : 4,
    lapses: 1,
    last_review_at: now,
    reset_at: null,
  };
}
function card(
  id: string,
  en: string,
  pl: string,
  directions: ManagedDirection[],
  notebook = "book-1"
): ManagedFlashcard {
  return { id, phrase_id: id, en_text: en, pl_text: pl, directions, notebook_id: notebook, notebook_name: notebook };
}
const cards = [
  card("a", "Forget", "Zapomnieć", [managedDirection()]),
  card("b", "Remember", "Pamiętać", [
    managedDirection("b", "2026-12-10T12:00:00.000Z"),
    { ...managedDirection("b2", "2027-05-01T12:00:00.000Z"), direction: "pl_to_en" },
  ]),
  card("c", "A new word", "Żółć", [managedDirection("c", now, "New")], "book-2"),
];
const find = (params: Record<string, string>) =>
  filterManagedCards(cards, new URLSearchParams(params), Date.parse(now)).map((c) => c.id);

describe("flashcard management", () => {
  it("halves the remaining time rather than time since the last review", () => {
    expect(proposedDue("half", "2027-02-01T12:00:00.000Z", now)).toBe("2027-01-02T12:00:00.000Z");
    expect(proposedDue("half", "2026-12-01T12:00:00.000Z", now)).toBe("2026-12-01T12:00:00.000Z");
  });
  it("supports immediate, week and exact date scheduling", () => {
    expect(proposedDue("now", cards[0].directions[0].due_at, now)).toBe(now);
    expect(proposedDue("week", now, now)).toBe("2026-12-10T12:00:00.000Z");
    expect(proposedDue("date", now, now, "2026-12-04T09:00:00+01:00")).toBe("2026-12-04T08:00:00.000Z");
  });
  it("finds either language without case or Polish diacritics", () => {
    expect(find({ search: "FORG" })).toEqual(["a"]);
    expect(find({ search: "pamiet" })).toEqual(["b"]);
    expect(find({ search: "zolc" })).toEqual(["c"]);
  });
  it("sorts paired cards by the earlier review and keeps new cards last", () => {
    expect(find({})).toEqual(["b", "a", "c"]);
    expect(find({ sort: "due_desc" })).toEqual(["a", "b", "c"]);
    expect(find({ direction: "pl_to_en", sort: "due_desc" })).toEqual(["b"]);
  });
  it("filters by notebook, state and distant review dates", () => {
    expect(find({ notebook: "book-2", state: "New" })).toEqual(["c"]);
    expect(find({ due: "90" })).toEqual(["b"]);
    expect(find({ due: "90", direction: "en_to_pl" })).toEqual([]);
    expect(find({ due: "overdue" })).toEqual([]);
  });
  it("requires state and date filters to match the same direction", () => {
    const mixed = card("mixed", "word", "słowo", [
      managedDirection("1", now, "Learning"),
      { ...managedDirection("2", "2027-05-01T12:00:00Z"), direction: "pl_to_en" },
    ]);
    expect(filterManagedCards([mixed], new URLSearchParams({ state: "Learning", due: "90" }), Date.parse(now))).toEqual(
      []
    );
  });
});
