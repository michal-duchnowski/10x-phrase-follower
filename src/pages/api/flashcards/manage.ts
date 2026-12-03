/* eslint-disable @typescript-eslint/no-explicit-any */
import type { APIRoute } from "astro";
import type { LocalsWithAuth } from "../../../lib/types";
import { ApiErrors, requireAuth, withErrorHandling } from "../../../lib/errors";
import { getSupabaseClient } from "../../../lib/utils";
import { fetchAllRows } from "../../../lib/supabase-pagination";
import { filterManagedCards, type ManagedFlashcard } from "../../../lib/flashcards-manage";

export const prerender = false;
export const GET: APIRoute = withErrorHandling(async (context) => {
  const userId = (context.locals as LocalsWithAuth).userId;
  requireAuth(userId);
  const params = new URL(context.request.url).searchParams;
  const page = Number(params.get("page") ?? 1);
  if (!Number.isSafeInteger(page) || page < 1) throw ApiErrors.validationError("Invalid page");
  for (const [key, values] of Object.entries({
    direction: ["both", "en_to_pl", "pl_to_en"],
    state: ["all", "New", "Learning", "Review", "Relearning"],
    due: ["all", "overdue", "30", "90"],
    sort: ["due_asc", "due_desc", "en", "pl"],
  })) {
    const value = params.get(key);
    if (value !== null && !values.includes(value)) throw ApiErrors.validationError(`Invalid ${key}`);
  }
  const db: any = getSupabaseClient(context);
  const rows = await fetchAllRows<any>(
    db
      .from("flashcards")
      .select("id,phrase_id,phrases!inner(en_text,pl_text,notebook_id,notebooks!inner(name)),flashcard_directions(*)")
      .eq("user_id", userId)
      .eq("status", "active")
      .order("id")
  );
  const cards: ManagedFlashcard[] = rows.map((row) => {
    const phrase = Array.isArray(row.phrases) ? row.phrases[0] : row.phrases;
    const notebook = Array.isArray(phrase.notebooks) ? phrase.notebooks[0] : phrase.notebooks;
    return {
      id: row.id,
      phrase_id: row.phrase_id,
      en_text: phrase.en_text,
      pl_text: phrase.pl_text,
      notebook_id: phrase.notebook_id,
      notebook_name: notebook.name,
      directions: row.flashcard_directions.map((d: any) => ({
        id: d.id,
        direction: d.direction,
        due_at: d.due_at,
        fsrs_state: d.fsrs_state,
        stability: d.stability,
        difficulty: d.difficulty,
        scheduled_days: d.scheduled_days,
        elapsed_days: d.elapsed_days,
        learning_steps: d.learning_steps,
        reps: d.reps,
        lapses: d.lapses,
        last_review_at: d.last_review_at,
        reset_at: d.reset_at,
      })),
    };
  });
  const notebooks = [
    ...new Map(cards.map((c) => [c.notebook_id, { id: c.notebook_id, name: c.notebook_name }])).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const filtered = filterManagedCards(cards, params);
  return Response.json({
    items: filtered.slice((page - 1) * 50, page * 50),
    total: filtered.length,
    notebooks,
    page_size: 50,
  });
});

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validSnapshot(d: any): boolean {
  const date = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));
  return (
    !!d &&
    typeof d.id === "string" &&
    uuid.test(d.id) &&
    ["en_to_pl", "pl_to_en"].includes(d.direction) &&
    ["New", "Learning", "Review", "Relearning"].includes(d.fsrs_state) &&
    date(d.due_at) &&
    (d.last_review_at === null || date(d.last_review_at)) &&
    (d.reset_at === null || date(d.reset_at)) &&
    ["stability", "difficulty", "scheduled_days", "elapsed_days", "learning_steps", "reps", "lapses"].every(
      (key) => typeof d[key] === "number" && Number.isFinite(d[key]) && d[key] >= 0
    )
  );
}
export const POST: APIRoute = withErrorHandling(async (context) => {
  const userId = (context.locals as LocalsWithAuth).userId;
  requireAuth(userId);
  const body = await context.request.json().catch(() => null);
  if (
    !body ||
    !["half", "now", "tomorrow", "week", "date", "reset"].includes(body.action) ||
    !Array.isArray(body.expected) ||
    body.expected.length < 1 ||
    body.expected.length > 100 ||
    !body.expected.every(validSnapshot) ||
    new Set(body.expected.map((d: any) => d.id)).size !== body.expected.length
  )
    throw ApiErrors.validationError("Invalid flashcard operation");
  if (
    typeof body.reference_at !== "string" ||
    !Number.isFinite(Date.parse(body.reference_at)) ||
    Math.abs(Date.now() - Date.parse(body.reference_at)) > 15 * 60000
  )
    throw ApiErrors.validationError("Preview expired. Prepare the operation again.");
  if (
    ["date", "tomorrow"].includes(body.action) &&
    (typeof body.target_at !== "string" || !Number.isFinite(Date.parse(body.target_at)))
  )
    throw ApiErrors.validationError("Choose a valid date and time");
  const db: any = getSupabaseClient(context);
  const { data, error } = await db.rpc("manage_flashcard_directions", {
    p_user_id: userId,
    p_action: body.action,
    p_expected: body.expected,
    p_reference_at: new Date(body.reference_at).toISOString(),
    p_target_at: ["date", "tomorrow"].includes(body.action) ? new Date(body.target_at).toISOString() : null,
  });
  if (error?.code === "40001")
    throw ApiErrors.conflict("Flashcards changed since the preview. Refresh the table and try again.");
  if (error?.code === "42501") throw ApiErrors.forbidden("One or more flashcards are not accessible");
  if (error) throw ApiErrors.internal("Failed to update flashcards");
  return Response.json({ updated: data });
});
