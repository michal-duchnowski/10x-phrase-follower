import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { APIContext } from "astro";
import { GET } from "../pages/api/flashcards/forecast";
import { getSupabaseClient } from "../lib/utils";

vi.mock("../lib/utils", () => ({ getSupabaseClient: vi.fn() }));
function context(userId: string | null = "user-1") {
  return { locals: { userId }, request: new Request("https://example.com/api/flashcards/forecast") } as APIContext;
}
function row(index: number, fsrs_state = "Review", user_id = "user-1", status = "active") {
  return {
    id: String(index),
    direction: index % 2 === 0 ? "en_to_pl" : "pl_to_en",
    fsrs_state,
    due_at: "2026-12-04T12:00:00Z",
    flashcards: { user_id, status },
  };
}
function database(input: ReturnType<typeof row>[], failLaterPage = false) {
  let rows = [...input];
  const range = vi.fn(async (from: number, to: number) =>
    failLaterPage && from > 0
      ? { data: null, error: new Error("Unavailable") }
      : { data: rows.slice(from, to + 1), error: null }
  );
  const order = vi.fn(() => query);
  const eq = vi.fn((key: string, value: string) => {
    if (key === "flashcards.user_id") rows = rows.filter((item) => item.flashcards.user_id === value);
    if (key === "flashcards.status") rows = rows.filter((item) => item.flashcards.status === value);
    return query;
  });
  const query = { select: () => query, eq, order, range };
  vi.mocked(getSupabaseClient).mockReturnValue({ from: () => query } as unknown as ReturnType<
    typeof getSupabaseClient
  >);
  return { range, eq, order };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
describe("review forecast API", () => {
  it("requires authentication", async () => {
    expect((await GET(context(null))).status).toBe(401);
    expect(getSupabaseClient).not.toHaveBeenCalled();
  });
  it("counts all pages of active cards belonging to the authenticated user", async () => {
    const { range, eq, order } = database([
      ...Array.from({ length: 1000 }, (_, index) => row(index, "New")),
      row(1000),
      row(1001),
      row(1002, "Review", "someone-else"),
      row(1003, "Review", "user-1", "archived"),
    ]);
    const response = await GET(context());
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const result = await response.json();
    expect(result.daily[1]).toMatchObject({ total: 2, en_to_pl: 1, pl_to_en: 1 });
    expect(result.new_directions).toBe(1000);
    expect(result.scheduled_total).toBe(2);
    expect(range).toHaveBeenCalledTimes(2);
    expect(eq).toHaveBeenCalledWith("flashcards.user_id", "user-1");
    expect(eq).toHaveBeenCalledWith("flashcards.status", "active");
    expect(order).toHaveBeenCalledWith("id");
  });
  it("reports a failed page instead of returning a partial chart", async () => {
    database(
      Array.from({ length: 1001 }, (_, index) => row(index)),
      true
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await GET(context())).status).toBe(500);
  });
});
