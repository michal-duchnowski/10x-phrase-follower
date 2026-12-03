import { useEffect, useState } from "react";
import { useApi } from "../lib/hooks/useApi";
import { Button } from "./ui/button";
import type { FlashcardsForecast, ForecastBucket } from "../lib/flashcards-forecast";

const dateLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
const bucketLabel = (bucket: ForecastBucket, index: number, mode: string) =>
  mode === "daily"
    ? index === 0
      ? "Today"
      : index === 1
        ? "Tomorrow"
        : dateLabel(bucket.start_date)
    : `${dateLabel(bucket.start_date)} – ${dateLabel(bucket.end_date)}`;

export default function FlashcardsForecastView({ revision }: { revision: number }) {
  const { apiCall } = useApi();
  const [data, setData] = useState<FlashcardsForecast | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"daily" | "weekly">("daily");
  const [direction, setDirection] = useState<"both" | "en_to_pl" | "pl_to_en">("both");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    apiCall<FlashcardsForecast>("/api/flashcards/forecast", { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setData(response);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setData(null);
          setError(failure instanceof Error ? failure.message : "Could not load review schedule");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [apiCall, revision, refresh]);
  const count = (bucket: { total: number; en_to_pl: number; pl_to_en: number }) =>
    direction === "both" ? bucket.total : bucket[direction];
  const buckets = data?.[mode] ?? [];
  const maximum = Math.max(1, ...buckets.map(count));
  const total = buckets.reduce((sum, bucket) => sum + count(bucket), 0);

  return (
    <section
      id="flashcards-forecast"
      aria-labelledby="forecast-heading"
      aria-busy={loading}
      className="space-y-4 rounded-lg border border-border bg-card p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="forecast-heading" className="text-xl font-semibold">
            Upcoming reviews
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            All active flashcards, independent of table filters. Each learning direction counts as one review.
          </p>
        </div>
        <Button variant="outline" disabled={loading} onClick={() => setRefresh((value) => value + 1)}>
          Refresh schedule
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Current scheduled dates only, with no new phrases added. Your future answers and repeat learning steps can
        create additional reviews or change these dates.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-2" role="group" aria-label="Schedule grouping">
          <Button
            size="sm"
            variant={mode === "daily" ? "default" : "outline"}
            aria-pressed={mode === "daily"}
            onClick={() => setMode("daily")}
          >
            30 days
          </Button>
          <Button
            size="sm"
            variant={mode === "weekly" ? "default" : "outline"}
            aria-pressed={mode === "weekly"}
            onClick={() => setMode("weekly")}
          >
            12 weeks
          </Button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          Count directions
          <select
            value={direction}
            onChange={(event) => setDirection(event.target.value as typeof direction)}
            className="rounded-md border border-input bg-background p-2 text-foreground"
          >
            <option value="both">Both directions</option>
            <option value="en_to_pl">EN → PL</option>
            <option value="pl_to_en">PL → EN</option>
          </select>
        </label>
      </div>
      {loading && <p role="status">Loading review schedule…</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error} Use Refresh schedule to try again.
        </p>
      )}
      {data && !loading && (
        <>
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {[
              { label: "Overdue before today", value: count(data.overdue) },
              { label: "Today", value: count(data.daily[0]) },
              { label: "Tomorrow", value: count(data.daily[1]) },
              { label: mode === "daily" ? "Next 30 days (incl. today)" : "Next 12 weeks (incl. today)", value: total },
            ].map((stat) => (
              <div key={stat.label} className="rounded-md bg-muted/50 p-3">
                <div className="text-muted-foreground">{stat.label}</div>
                <div className="mt-1 text-2xl font-semibold tabular-nums">{stat.value}</div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-4 text-xs text-muted-foreground" aria-label="Chart legend">
            {direction !== "pl_to_en" && (
              <span className="flex items-center gap-2">
                <span className="size-3 rounded-sm bg-primary" />
                EN → PL
              </span>
            )}
            {direction !== "en_to_pl" && (
              <span className="flex items-center gap-2">
                <span className="size-3 rounded-sm bg-sky-500" />
                PL → EN
              </span>
            )}
            <span>Bar height = review count · peak {maximum === 1 && total === 0 ? 0 : maximum}</span>
          </div>
          {total === 0 && (
            <p role="status" className="text-sm">
              No reviews scheduled in this period for the selected directions.
            </p>
          )}
          {/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Keyboard users need to scroll this chart horizontally. */}
          <div
            className="overflow-x-auto pb-2"
            tabIndex={0}
            role="region"
            aria-label="Scheduled review counts chart; scroll horizontally to see later dates"
          >
            <div
              className="grid gap-2"
              style={{
                gridTemplateColumns: `repeat(${buckets.length}, minmax(${mode === "daily" ? "2.75" : "5"}rem, 1fr))`,
              }}
            >
              {buckets.map((bucket, index) => {
                const label = bucketLabel(bucket, index, mode);
                const en = direction === "pl_to_en" ? 0 : bucket.en_to_pl;
                const pl = direction === "en_to_pl" ? 0 : bucket.pl_to_en;
                return (
                  <div
                    key={bucket.start_date}
                    className="text-center text-xs"
                    title={`${label}: ${count(bucket)} reviews (EN → PL: ${en}, PL → EN: ${pl})`}
                  >
                    <div className="mb-1 font-semibold tabular-nums">{count(bucket)}</div>
                    <div
                      className="flex h-40 flex-col justify-end border-b border-border bg-muted/20"
                      aria-hidden="true"
                    >
                      <div className="bg-sky-500" style={{ height: `${(pl / maximum) * 100}%` }} />
                      <div className="bg-primary" style={{ height: `${(en / maximum) * 100}%` }} />
                    </div>
                    <div className="mt-2 text-muted-foreground">{label}</div>
                  </div>
                );
              })}
            </div>
          </div>
          {/* eslint-enable jsx-a11y/no-noninteractive-tabindex */}
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Show exact counts as a table</summary>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="p-2">Period</th>
                    {direction !== "pl_to_en" && <th className="p-2">EN → PL</th>}
                    {direction !== "en_to_pl" && <th className="p-2">PL → EN</th>}
                    <th className="p-2">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {buckets.map((bucket, index) => (
                    <tr key={bucket.start_date} className="border-t border-border">
                      <td className="p-2">
                        {bucketLabel(bucket, index, mode)} · {bucket.start_date}
                        {mode === "weekly" ? ` – ${bucket.end_date}` : ""}
                      </td>
                      {direction !== "pl_to_en" && <td className="p-2">{bucket.en_to_pl}</td>}
                      {direction !== "en_to_pl" && <td className="p-2">{bucket.pl_to_en}</td>}
                      <td className="p-2 font-medium">{count(bucket)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <p className="text-xs text-muted-foreground">
            Overdue reviews are shown separately and are not moved into future days. {data.new_directions} new learning
            directions are excluded. {count(data.later)} reviews fall after the 12-week horizon. Weeks are consecutive
            7-day periods starting today. Dates: {data.timezone}. Updated:{" "}
            {new Date(data.generated_at).toLocaleString()}.
          </p>
        </>
      )}
    </section>
  );
}
