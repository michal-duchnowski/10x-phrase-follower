import { describe, expect, it } from "vitest";
import { buildFlashcardsForecast } from "./flashcards-forecast";
import type { FlashcardDirection } from "./fsrs.service";

const card = (due_at: string, direction: FlashcardDirection = "en_to_pl", fsrs_state = "Review") => ({
  due_at,
  direction,
  fsrs_state,
});
const now = new Date("2026-12-03T12:00:00Z");
describe("scheduled flashcard distribution", () => {
  it("counts directions on their scheduled calendar day, separating overdue and new cards", () => {
    const data = buildFlashcardsForecast(
      [
        card("2026-12-02T22:59:59Z"), // yesterday in Warsaw
        card("2026-12-02T23:00:00Z"), // today, already due
        card("2026-12-03T22:59:59Z", "pl_to_en", "Learning"),
        card("2026-12-03T23:00:00Z", "pl_to_en", "Relearning"), // tomorrow
        card("2026-12-04T12:00:00Z", "en_to_pl", "New"),
      ],
      now
    );
    expect(data.daily[0]).toMatchObject({ start_date: "2026-12-03", total: 2, en_to_pl: 1, pl_to_en: 1 });
    expect(data.daily[1]).toMatchObject({ start_date: "2026-12-04", total: 1, pl_to_en: 1 });
    expect(data.overdue.total).toBe(1);
    expect(data.new_directions).toBe(1);
    expect(data.scheduled_total).toBe(4);
    expect(data.weekly[0].total).toBe(3);
  });
  it("keeps empty days and weeks so zero-review periods are visible", () => {
    const data = buildFlashcardsForecast([], now);
    expect(data.daily).toHaveLength(30);
    expect(data.weekly).toHaveLength(12);
    expect(data.daily.every((bucket) => bucket.total === 0)).toBe(true);
    expect(data.weekly[0]).toMatchObject({ start_date: "2026-12-03", end_date: "2026-12-09" });
    expect(data.weekly[11].end_date).toBe("2027-02-24");
  });
  it("handles daily and weekly horizon boundaries without losing or duplicating reviews", () => {
    const data = buildFlashcardsForecast(
      [
        card("2027-01-01T12:00:00Z"), // day 29
        card("2027-01-02T12:00:00Z"), // day 30
        card("2027-02-24T12:00:00Z"), // day 83
        card("2027-02-25T12:00:00Z"), // day 84
        card("2029-01-01T12:00:00Z", "pl_to_en"),
      ],
      now
    );
    expect(data.daily.reduce((sum, bucket) => sum + bucket.total, 0)).toBe(1);
    expect(data.weekly.reduce((sum, bucket) => sum + bucket.total, 0)).toBe(3);
    expect(data.later).toEqual({ total: 2, en_to_pl: 1, pl_to_en: 1 });
    expect(data.weekly.reduce((sum, bucket) => sum + bucket.total, data.later.total + data.overdue.total)).toBe(
      data.scheduled_total
    );
  });
  it.each([
    ["2027-03-27T23:30:00Z", "2027-03-28T22:30:00Z", "2027-03-29"],
    ["2027-10-30T22:30:00Z", "2027-10-31T23:30:00Z", "2027-11-01"],
  ])("uses calendar days across daylight saving changes (%s)", (reference, due, tomorrow) => {
    const data = buildFlashcardsForecast([card(due)], new Date(reference));
    expect(data.daily[1]).toMatchObject({ start_date: tomorrow, total: 1 });
    expect(data.daily[0].total).toBe(0);
  });
});
