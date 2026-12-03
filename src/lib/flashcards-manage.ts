import type { FlashcardDirection, StoredFsrsCard } from "./fsrs.service";

export interface ManagedDirection extends StoredFsrsCard {
  id: string;
  direction: FlashcardDirection;
  reset_at: string | null;
}
export interface ManagedFlashcard {
  id: string;
  phrase_id: string;
  en_text: string;
  pl_text: string;
  notebook_id: string;
  notebook_name: string;
  directions: ManagedDirection[];
}
export type ManageAction = "half" | "now" | "tomorrow" | "week" | "date" | "reset";
export type DirectionScope = "both" | FlashcardDirection;

export function proposedDue(action: ManageAction, due: string, reference: string, target?: string): string {
  const now = Date.parse(reference);
  if (action === "half")
    return new Date(Math.min(Date.parse(due), now + Math.max(0, Date.parse(due) - now) / 2)).toISOString();
  if (action === "week") return new Date(now + 7 * 86400000).toISOString();
  if (action === "date" || action === "tomorrow") {
    if (!target) throw new Error("A target date is required");
    return new Date(target).toISOString();
  }
  return new Date(now).toISOString();
}

export function filterManagedCards(cards: ManagedFlashcard[], params: URLSearchParams, now = Date.now()) {
  const normalize = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ł/g, "l");
  const search = normalize(params.get("search")?.trim() ?? "");
  const scope = params.get("direction") ?? "both";
  const state = params.get("state") ?? "all";
  const due = params.get("due") ?? "all";
  const sort = params.get("sort") ?? "due_asc";
  const relevant = (card: ManagedFlashcard) => card.directions.filter((d) => scope === "both" || d.direction === scope);
  const dueValue = (card: ManagedFlashcard) => {
    const dates = relevant(card)
      .filter((d) => d.fsrs_state !== "New")
      .map((d) => Date.parse(d.due_at));
    return dates.length ? Math.min(...dates) : null;
  };
  return cards
    .filter((card) => {
      if (search && !normalize(`${card.en_text}\n${card.pl_text}`).includes(search)) return false;
      if (params.get("notebook") && card.notebook_id !== params.get("notebook")) return false;
      return relevant(card).some((d) => {
        if (state !== "all" && d.fsrs_state !== state) return false;
        if (due === "all") return true;
        if (d.fsrs_state === "New") return false;
        const time = Date.parse(d.due_at);
        return due === "overdue" ? time <= now : time > now + Number(due) * 86400000;
      });
    })
    .sort((a, b) => {
      let order: number;
      if (sort === "en" || sort === "pl")
        order = a[sort === "en" ? "en_text" : "pl_text"].localeCompare(b[sort === "en" ? "en_text" : "pl_text"]);
      else {
        const av = dueValue(a),
          bv = dueValue(b);
        // New cards have no scheduled review and always sort last.
        if (av === null || bv === null) return av === bv ? a.id.localeCompare(b.id) : av === null ? 1 : -1;
        order = (av - bv) * (sort === "due_desc" ? -1 : 1);
      }
      return order || a.id.localeCompare(b.id);
    });
}
