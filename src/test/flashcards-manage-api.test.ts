import { beforeEach, describe, expect, it, vi } from "vitest";
import type { APIContext } from "astro";
import { GET, POST } from "../pages/api/flashcards/manage";
import { getSupabaseClient } from "../lib/utils";

vi.mock("../lib/utils", () => ({ getSupabaseClient: vi.fn() }));
const id = "00000000-0000-4000-8000-000000000001";
const rpc = vi.fn();
function context(body?: unknown, userId: string | null = "user-1", params = "") {
  return {
    locals: { userId },
    request: new Request(
      `https://example.com/api/flashcards/manage${params}`,
      body === undefined ? undefined : { method: "POST", body: JSON.stringify(body) }
    ),
  } as APIContext;
}
const payload = () => ({
  action: "half",
  reference_at: new Date().toISOString(),
  expected: [
    {
      id,
      direction: "en_to_pl",
      fsrs_state: "Review",
      due_at: "2027-01-01T12:00:00Z",
      last_review_at: null,
      reset_at: null,
      stability: 10,
      difficulty: 5,
      scheduled_days: 30,
      elapsed_days: 1,
      learning_steps: 0,
      reps: 3,
      lapses: 1,
    },
  ],
});
beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: 2, error: null });
  vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof getSupabaseClient>);
});
describe("management API", () => {
  it("requires authentication for listing and mutation", async () => {
    expect((await GET(context(undefined, null))).status).toBe(401);
    expect((await POST(context(payload(), null))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("bounds operations and rejects invalid actions, duplicate IDs and expired previews", async () => {
    for (const body of [
      null,
      { ...payload(), action: "delete" },
      { ...payload(), expected: [] },
      { ...payload(), expected: Array(101).fill({ id }) },
      { ...payload(), expected: [{ id }, { id }] },
      { ...payload(), reference_at: "2020-01-01" },
      { ...payload(), action: "date", target_at: "invalid" },
    ]) {
      expect((await POST(context(body))).status).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("passes the authenticated owner and preview snapshot to the atomic operation", async () => {
    const body = payload();
    const response = await POST(context({ ...body, user_id: "other-user" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ updated: 2 });
    expect(rpc).toHaveBeenCalledWith(
      "manage_flashcard_directions",
      expect.objectContaining({
        p_user_id: "user-1",
        p_expected: body.expected,
        p_action: "half",
        p_reference_at: body.reference_at,
      })
    );
  });
  it("reports stale snapshots and inaccessible directions", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "40001" } });
    expect((await POST(context(payload()))).status).toBe(409);
    rpc.mockResolvedValueOnce({ error: { code: "42501" } });
    expect((await POST(context(payload()))).status).toBe(403);
  });
  it("rejects invalid listing filters", async () => {
    expect((await GET(context(undefined, "user-1", "?page=0"))).status).toBe(400);
    expect((await GET(context(undefined, "user-1", "?due=oops"))).status).toBe(400);
  });
  it("finds cards beyond the first database page before paging the response", async () => {
    const filters = vi.fn();
    const rows = Array.from({ length: 1002 }, (_, index) => ({
      id: String(index),
      phrase_id: String(index),
      phrases: {
        en_text: index === 1001 ? "needle" : "word",
        pl_text: "słowo",
        notebook_id: "book",
        notebooks: { name: "Notebook" },
      },
      flashcard_directions: [{ id: `${index}-en`, direction: "en_to_pl", due_at: "2027-01-01", fsrs_state: "Review" }],
    }));
    const range = vi.fn(async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }));
    const query = {
      select: () => query,
      eq: (...args: unknown[]) => {
        filters(...args);
        return query;
      },
      order: () => query,
      range,
    };
    vi.mocked(getSupabaseClient).mockReturnValue({ from: () => query } as unknown as ReturnType<
      typeof getSupabaseClient
    >);
    const response = await GET(context(undefined, "user-1", "?search=needle"));
    const result = await response.json();
    expect(result.total).toBe(1);
    expect(result.items[0].id).toBe("1001");
    expect(range).toHaveBeenCalledTimes(2);
    expect(filters).toHaveBeenCalledWith("user_id", "user-1");
    expect(filters).toHaveBeenCalledWith("status", "active");
  });
});
