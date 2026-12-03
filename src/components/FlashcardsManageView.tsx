import { useEffect, useRef, useState } from "react";
import { useApi } from "../lib/hooks/useApi";
import { Button } from "./ui/button";
import { parseMarkdownToHtml } from "../lib/utils";
import FlashcardsForecastView from "./FlashcardsForecastView";
import {
  proposedDue,
  type ManagedFlashcard,
  type ManagedDirection,
  type ManageAction,
  type DirectionScope,
} from "../lib/flashcards-manage";

interface ListResponse {
  items: ManagedFlashcard[];
  total: number;
  notebooks: { id: string; name: string }[];
  page_size: number;
}
interface Preview {
  action: ManageAction;
  reference_at: string;
  target_at?: string;
  rows: { card: ManagedFlashcard; direction: ManagedDirection; next: string | null }[];
}
const directionName = (direction: string) => (direction === "en_to_pl" ? "EN → PL" : "PL → EN");
const actions: { value: ManageAction; label: string }[] = [
  { value: "half", label: "Halve remaining time" },
  { value: "now", label: "Now" },
  { value: "tomorrow", label: "Tomorrow, 09:00" },
  { value: "week", label: "In 7 days" },
  { value: "date", label: "Choose date" },
  { value: "reset", label: "Reset learning" },
];
const control = "rounded-md border border-input bg-background p-2 text-sm text-foreground";
const dateText = (date: string) =>
  new Date(date).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
function dueText(direction: ManagedDirection) {
  if (direction.fsrs_state === "New") return "New · waiting for introduction";
  const days = Math.ceil((Date.parse(direction.due_at) - Date.now()) / 86400000);
  return `${dateText(direction.due_at)} · ${days <= 0 ? "due now" : `in ${days} days`}`;
}

function PhraseText({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`markdown-content ${className}`} dangerouslySetInnerHTML={{ __html: parseMarkdownToHtml(text) }} />
  );
}

export default function FlashcardsManageView() {
  const { apiCall, isAuthenticated } = useApi();
  const [data, setData] = useState<ListResponse | null>(null);
  const [filters, setFilters] = useState({
    search: "",
    notebook: "",
    direction: "both",
    state: "all",
    due: "all",
    sort: "due_asc",
  });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [scope, setScope] = useState<DirectionScope>("both");
  const [action, setAction] = useState<ManageAction>("half");
  const [targetDate, setTargetDate] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [forecastOpen, setForecastOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (search === filters.search) return;
    const timer = setTimeout(() => {
      setFilters((previous) => (previous.search === search ? previous : { ...previous, search }));
      setPage(1);
      setSelected(new Set());
    }, 300);
    return () => clearTimeout(timer);
  }, [search, filters.search]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ ...filters, page: String(page) });
    apiCall<ListResponse>(`/api/flashcards/manage?${params}`, { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return;
        if (page > 1 && (page - 1) * response.page_size >= response.total) {
          setPage(1);
          return;
        }
        setData(response);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setData(null);
          setError(failure instanceof Error ? failure.message : "Could not load flashcards");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [apiCall, isAuthenticated, filters, page, reload]);

  useEffect(() => {
    if (preview && !dialog.current?.open) dialog.current?.showModal();
    if (!preview) dialog.current?.close();
  }, [preview]);

  function filter(key: keyof typeof filters, value: string) {
    setFilters((previous) => ({ ...previous, [key]: value }));
    setPage(1);
    setSelected(new Set());
  }
  function changePage(next: number) {
    setPage(next);
    setSelected(new Set());
  }
  function prepare(operation = action, cards = data?.items.filter((card) => selected.has(card.id)) ?? []) {
    setError(null);
    const reference = new Date();
    let target: string | undefined;
    if (operation === "tomorrow") {
      const tomorrow = new Date(reference);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(9, 0, 0, 0);
      target = tomorrow.toISOString();
    }
    if (operation === "date") {
      if (!targetDate || !Number.isFinite(new Date(targetDate).getTime())) {
        setError("Choose a date and time first.");
        return;
      }
      target = new Date(targetDate).toISOString();
    }
    const reference_at = reference.toISOString();
    const rows = cards.flatMap((card) =>
      card.directions
        .filter((d) => scope === "both" || scope === d.direction)
        .map((direction) => ({
          card,
          direction,
          next:
            operation !== "reset" && direction.fsrs_state === "New"
              ? null
              : proposedDue(operation, direction.due_at, reference_at, target),
        }))
    );
    if (!rows.some((row) => row.next !== null)) {
      setError("No scheduled directions to change. New cards follow the new-phrase queue.");
      return;
    }
    setPreview({ action: operation, reference_at, target_at: target, rows });
  }
  async function commit() {
    if (!preview || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiCall<{ updated: number }>("/api/flashcards/manage", {
        method: "POST",
        body: JSON.stringify({
          action: preview.action,
          reference_at: preview.reference_at,
          target_at: preview.target_at,
          expected: preview.rows.map((row) => row.direction),
        }),
      });
      setNotice(
        `${result.updated} learning directions updated.${preview.action === "reset" ? " Learning progress reset; review history preserved. New phrases follow your introduction limit." : ""}`
      );
      setPreview(null);
      setSelected(new Set());
      setReload((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update flashcards");
    } finally {
      setBusy(false);
    }
  }
  const allSelected = !!data?.items.length && data.items.every((card) => selected.has(card.id));
  const unavailable = loading || busy || search !== filters.search;

  return (
    <section className="mx-auto max-w-7xl space-y-6 py-8">
      <a href="/flashcards" className="text-sm text-muted-foreground hover:text-foreground">
        ← Back to Flashcards
      </a>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Manage flashcards</h1>
          <p className="mt-2 text-muted-foreground">
            Find a phrase, bring its next review closer, or start learning it again.
          </p>
        </div>
        <Button
          aria-expanded={forecastOpen}
          aria-controls="flashcards-forecast"
          onClick={() => setForecastOpen((open) => !open)}
        >
          {forecastOpen ? "Hide review schedule" : "Show review schedule"}
        </Button>
      </div>
      {error && !preview && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-md border border-border p-3">
          {notice}
        </p>
      )}
      {forecastOpen && <FlashcardsForecastView revision={reload} />}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid gap-1 text-sm">
          Search English / Polish
          <input
            className={control}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Find a forgotten phrase…"
          />
        </label>
        <label className="grid gap-1 text-sm">
          Notebook
          <select
            className={control}
            value={filters.notebook}
            onChange={(event) => filter("notebook", event.target.value)}
          >
            <option value="">All notebooks</option>
            {data?.notebooks.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Direction to filter / sort
          <select
            className={control}
            value={filters.direction}
            onChange={(event) => filter("direction", event.target.value)}
          >
            <option value="both">Both · earlier scheduled review</option>
            <option value="en_to_pl">EN → PL</option>
            <option value="pl_to_en">PL → EN</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Learning state
          <select className={control} value={filters.state} onChange={(event) => filter("state", event.target.value)}>
            {["all", "New", "Learning", "Review", "Relearning"].map((state) => (
              <option key={state} value={state}>
                {state === "all" ? "All states" : state}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Review date
          <select className={control} value={filters.due} onChange={(event) => filter("due", event.target.value)}>
            <option value="all">All dates</option>
            <option value="overdue">Due now / overdue</option>
            <option value="30">More than 30 days away</option>
            <option value="90">More than 90 days away</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Sort by
          <select className={control} value={filters.sort} onChange={(event) => filter("sort", event.target.value)}>
            <option value="due_asc">Next review · soonest first</option>
            <option value="due_desc">Next review · furthest first</option>
            <option value="en">English · A–Z</option>
            <option value="pl">Polish · A–Z</option>
          </select>
        </label>
      </div>
      <div className="space-y-3 rounded-lg border border-border bg-card p-4">
        <p className="text-sm font-medium">{selected.size} phrases selected on this page</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">
            Apply to
            <select
              className={control}
              value={scope}
              onChange={(event) => setScope(event.target.value as DirectionScope)}
            >
              <option value="both">Both directions</option>
              <option value="en_to_pl">EN → PL only</option>
              <option value="pl_to_en">PL → EN only</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Action
            <select
              className={control}
              value={action}
              onChange={(event) => setAction(event.target.value as ManageAction)}
            >
              {actions.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          {action === "date" && (
            <label className="grid gap-1 text-sm">
              Date and time (local)
              <input
                type="datetime-local"
                className={control}
                value={targetDate}
                onChange={(event) => setTargetDate(event.target.value)}
              />
            </label>
          )}
          <Button disabled={unavailable || !selected.size} onClick={() => prepare()}>
            Preview changes
          </Button>
          <Button variant="ghost" disabled={!selected.size} onClick={() => setSelected(new Set())}>
            Clear selection
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Date changes preserve learning progress. Halving keeps overdue dates unchanged. New cards follow the
          introduction queue. Times use your local timezone.
        </p>
      </div>
      <div aria-busy={loading}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span role="status">{loading ? "Loading flashcards…" : `${data?.total ?? 0} matching phrases`}</span>
          <Button
            variant="ghost"
            disabled={unavailable}
            onClick={() => {
              setSelected(new Set());
              setReload((value) => value + 1);
            }}
          >
            Refresh
          </Button>
        </div>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted">
              <tr>
                <th className="p-3">
                  <input
                    aria-label="Select all phrases on this page"
                    type="checkbox"
                    checked={allSelected}
                    disabled={unavailable}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(data?.items.map((c) => c.id)))}
                  />
                </th>
                <th className="p-3">English / Polish</th>
                <th className="p-3">Notebook</th>
                <th className="p-3">EN → PL</th>
                <th className="p-3">PL → EN</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((card) => (
                <tr key={card.id} className="border-t border-border align-top">
                  <td className="p-3">
                    <input
                      type="checkbox"
                      aria-label={`Select ${card.en_text}`}
                      checked={selected.has(card.id)}
                      disabled={unavailable}
                      onChange={() =>
                        setSelected((previous) => {
                          const next = new Set(previous);
                          if (next.has(card.id)) next.delete(card.id);
                          else next.add(card.id);
                          return next;
                        })
                      }
                    />
                  </td>
                  <td className="min-w-60 max-w-md break-words p-3">
                    <PhraseText text={card.en_text} className="font-medium" />
                    <PhraseText text={card.pl_text} className="mt-1 text-muted-foreground" />
                  </td>
                  <td className="p-3">{card.notebook_name}</td>
                  {(["en_to_pl", "pl_to_en"] as const).map((direction) => {
                    const d = card.directions.find((item) => item.direction === direction);
                    return (
                      <td key={direction} className="min-w-44 p-3">
                        {d ? (
                          <>
                            <div>{dueText(d)}</div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              {d.fsrs_state} · {d.reps} reviews · {d.lapses} lapses
                            </div>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    );
                  })}
                  <td className="p-3">
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={unavailable}
                        onClick={() => prepare("now", [card])}
                      >
                        Now
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={unavailable}
                        onClick={() => prepare("reset", [card])}
                      >
                        Reset
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && !data?.items.length && (
            <p className="p-8 text-center text-muted-foreground">No flashcards match these filters.</p>
          )}
        </div>
        <div className="mt-4 flex items-center justify-between gap-2">
          <Button variant="outline" disabled={unavailable || page === 1} onClick={() => changePage(page - 1)}>
            Previous
          </Button>
          <span className="text-sm">
            Page {page} / {Math.max(1, Math.ceil((data?.total ?? 0) / 50))}
          </span>
          <Button
            variant="outline"
            disabled={unavailable || page * 50 >= (data?.total ?? 0)}
            onClick={() => changePage(page + 1)}
          >
            Next
          </Button>
        </div>
      </div>
      <dialog
        ref={dialog}
        onCancel={(event) => {
          if (busy) event.preventDefault();
          else setPreview(null);
        }}
        className="m-auto max-h-[85vh] w-[min(56rem,95vw)] overflow-y-auto rounded-lg border border-border bg-background p-6 text-foreground backdrop:bg-black/50"
        aria-labelledby="manage-preview-title"
      >
        {preview && (
          <div className="space-y-4">
            <h2 id="manage-preview-title" className="text-xl font-semibold">
              {actions.find((a) => a.value === preview.action)?.label} · preview
            </h2>
            <p>
              {new Set(preview.rows.map((r) => r.card.id)).size} phrases ·{" "}
              {preview.rows.filter((r) => r.next !== null).length} directions to update
            </p>
            {preview.action === "reset" ? (
              <p>
                Learning progress and counters will be reset. Review history stays intact. Phrases with both directions
                reset return to the new-phrase queue and follow your introduction limit.
              </p>
            ) : (
              <p>
                Learning progress and review history stay intact. Future reviews will continue to be scheduled
                automatically.
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="p-2">Phrase / direction</th>
                    <th className="p-2">Current</th>
                    <th className="p-2">After change</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.direction.id} className="border-t border-border">
                      <td className="p-2">
                        <PhraseText text={row.card.en_text} />
                        <PhraseText text={row.card.pl_text} className="text-muted-foreground" />
                        <span className="text-muted-foreground">{directionName(row.direction.direction)}</span>
                      </td>
                      <td className="p-2">{dueText(row.direction)}</td>
                      <td className="p-2">
                        {preview.action === "reset"
                          ? "New · introduction queue"
                          : row.next
                            ? dateText(row.next)
                            : "Unchanged · new card"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  setError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant={preview.action === "reset" ? "destructive" : "default"}
                disabled={busy}
                onClick={() => void commit()}
              >
                {busy ? "Saving…" : preview.action === "reset" ? "Confirm reset" : "Apply changes"}
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
}
