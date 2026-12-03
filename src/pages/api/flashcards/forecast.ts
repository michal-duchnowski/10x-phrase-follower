/* eslint-disable @typescript-eslint/no-explicit-any */
import type { APIRoute } from "astro";
import type { LocalsWithAuth } from "../../../lib/types";
import { requireAuth, withErrorHandling } from "../../../lib/errors";
import { getSupabaseClient } from "../../../lib/utils";
import { fetchAllRows } from "../../../lib/supabase-pagination";
import { buildFlashcardsForecast } from "../../../lib/flashcards-forecast";

export const prerender = false;
export const GET: APIRoute = withErrorHandling(async (context) => {
  const userId = (context.locals as LocalsWithAuth).userId;
  requireAuth(userId);
  const db: any = getSupabaseClient(context);
  const directions = await fetchAllRows<any>(
    db
      .from("flashcard_directions")
      .select("direction,due_at,fsrs_state,flashcards!inner(user_id,status)")
      .eq("flashcards.user_id", userId)
      .eq("flashcards.status", "active")
      .order("id")
  );
  return Response.json(buildFlashcardsForecast(directions), { headers: { "Cache-Control": "no-store" } });
});
