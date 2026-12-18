import { beforeEach, describe, expect, it, vi } from "vitest";
import type { APIContext } from "astro";
import { GET } from "../pages/api/flashcards/audio";
import { getSupabaseClient } from "../lib/utils";

vi.mock("../lib/utils", () => ({ getSupabaseClient: vi.fn() }));

function context(query = "", userId: string | null = "user-1") {
  return {
    locals: { userId },
    request: new Request(`https://example.com/api/flashcards/audio?phrase_id=phrase-1${query}`),
  } as APIContext;
}

function database(slots = ["EN3", "EN1", "EN2"], owned = true) {
  const sign = vi.fn(async (path: string) => ({ data: { signedUrl: `https://audio.test/${path}` }, error: null }));
  const filters = vi.fn();
  const db = {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: (key: string, value: string) => {
          filters(table, key, value);
          return query;
        },
        single: async () => ({ data: owned ? { id: "phrase-1" } : null, error: null }),
        in: async (_key: string, requested: string[]) => ({
          data: slots
            .filter((slot) => requested.includes(slot))
            .map((slot) => ({ voice_slot: slot, path: `${slot}.mp3` })),
          error: null,
        }),
      };
      return query;
    },
    storage: { from: () => ({ createSignedUrl: sign }) },
  };
  vi.mocked(getSupabaseClient).mockReturnValue(db as unknown as ReturnType<typeof getSupabaseClient>);
  return { sign, filters };
}

beforeEach(() => vi.clearAllMocks());

describe("flashcard audio API", () => {
  it("returns only the first available voice by default", async () => {
    const { sign, filters } = database();
    const response = await GET(context());
    expect(await response.json()).toEqual({ url: "https://audio.test/EN1.mp3", voice_slot: "EN1" });
    expect(sign).toHaveBeenCalledOnce();
    expect(filters).toHaveBeenCalledWith("phrases", "notebooks.user_id", "user-1");
  });

  it.each(["EN2", "EN3"])("resolves %s only when explicitly requested", async (slot) => {
    const { sign } = database();
    const response = await GET(context(`&voice_slot=${slot}`));
    expect(await response.json()).toEqual({ url: `https://audio.test/${slot}.mp3`, voice_slot: slot });
    expect(sign).toHaveBeenCalledOnce();
  });

  it("keeps the first-available fallback and skips a missing requested voice", async () => {
    const { sign } = database(["EN3", "EN2"]);
    expect(await (await GET(context())).json()).toEqual({ url: "https://audio.test/EN2.mp3", voice_slot: "EN2" });
    expect(await (await GET(context("&voice_slot=EN1"))).json()).toEqual({ url: null });
    expect(sign).toHaveBeenCalledOnce();
  });

  it("rejects invalid slots before querying storage", async () => {
    const { sign } = database();
    expect((await GET(context("&voice_slot=PL"))).status).toBe(400);
    expect(sign).not.toHaveBeenCalled();
  });

  it("requires authentication and ownership for additional voices", async () => {
    const { sign } = database(["EN2"], false);
    expect((await GET(context("&voice_slot=EN2", null))).status).toBe(401);
    expect((await GET(context("&voice_slot=EN2"))).status).toBe(404);
    expect(sign).not.toHaveBeenCalled();
  });
});
