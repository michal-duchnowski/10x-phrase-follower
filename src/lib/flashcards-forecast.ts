import type { FlashcardDirection } from "./fsrs.service";

export interface ForecastCounts {
  en_to_pl: number;
  pl_to_en: number;
  total: number;
}
export interface ForecastBucket extends ForecastCounts {
  start_date: string;
  end_date: string;
}
export interface FlashcardsForecast {
  generated_at: string;
  timezone: string;
  daily: ForecastBucket[];
  weekly: ForecastBucket[];
  overdue: ForecastCounts;
  later: ForecastCounts;
  new_directions: number;
  scheduled_total: number;
}
interface ForecastDirection {
  direction: FlashcardDirection;
  due_at: string;
  fsrs_state: string;
}
const emptyCounts = (): ForecastCounts => ({ en_to_pl: 0, pl_to_en: 0, total: 0 });
const increment = (counts: ForecastCounts, direction: FlashcardDirection) => {
  counts[direction]++;
  counts.total++;
};

// Bucket by calendar days in the learning timezone, including DST transitions.
// Each existing direction appears once; this does not simulate future answers.
export function buildFlashcardsForecast(directions: ForecastDirection[], now = new Date()): FlashcardsForecast {
  const timezone = "Europe/Warsaw";
  const calendar = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const dayNumber = (date: Date) => {
    const parts = calendar.formatToParts(date);
    const part = (name: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === name)?.value);
    return Date.UTC(part("year"), part("month") - 1, part("day")) / 86400000;
  };
  const today = dayNumber(now);
  const dateKey = (offset: number) => new Date((today + offset) * 86400000).toISOString().slice(0, 10);
  const buckets = (count: number, days: number) =>
    Array.from({ length: count }, (_, index) => ({
      start_date: dateKey(index * days),
      end_date: dateKey(index * days + days - 1),
      ...emptyCounts(),
    }));
  const result: FlashcardsForecast = {
    generated_at: now.toISOString(),
    timezone,
    daily: buckets(30, 1),
    weekly: buckets(12, 7),
    overdue: emptyCounts(),
    later: emptyCounts(),
    new_directions: 0,
    scheduled_total: 0,
  };
  for (const card of directions) {
    if (card.fsrs_state === "New") {
      result.new_directions++;
      continue;
    }
    result.scheduled_total++;
    const offset = dayNumber(new Date(card.due_at)) - today;
    if (offset < 0) {
      increment(result.overdue, card.direction);
      continue;
    }
    if (offset < 30) increment(result.daily[offset], card.direction);
    if (offset < 84) increment(result.weekly[Math.floor(offset / 7)], card.direction);
    else increment(result.later, card.direction);
  }
  return result;
}
