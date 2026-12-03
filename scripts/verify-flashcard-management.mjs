// Optional PostgreSQL integration check. Install @electric-sql/pglite in an
// isolated directory and pass its dist/index.js path as the first argument.
// No application credentials or external database connections are used.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import process from "node:process";
import { pathToFileURL, URL } from "node:url";

const report = (message) => process.stdout.write(`${message}\n`);

const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : "@electric-sql/pglite");
const db = new PGlite();
try {
  await db.exec(`
    create schema auth;
    create role authenticated;
    create role service_role;
    create function auth.uid() returns uuid language sql as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table users (id uuid primary key);
    create table phrases (id uuid primary key);
  `);
  for (const name of [
    "20260809130000_add_flashcards_fsrs.sql",
    "20260810100000_add_flashcard_phrase_introductions.sql",
    "20261203120000_flashcard_management.sql",
  ]) {
    const sql = await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
    await db.exec(sql.replace("create extension if not exists pgcrypto;", ""));
  }
  const owner = randomUUID(),
    other = randomUUID(),
    phrase = randomUUID(),
    card = randomUUID();
  const en = randomUUID(),
    pl = randomUUID();
  const reference = new Date().toISOString();
  const future = new Date(Date.parse(reference) + 60 * 86400000).toISOString();
  const overdue = new Date(Date.parse(reference) - 2 * 86400000).toISOString();
  await db.query("insert into users values ($1), ($2)", [owner, other]);
  await db.query("insert into phrases values ($1)", [phrase]);
  await db.query("insert into flashcards (id,user_id,phrase_id) values ($1,$2,$3)", [card, owner, phrase]);
  await db.query(
    `insert into flashcard_directions (id,flashcard_id,direction,fsrs_state,due_at,reps,lapses,stability,difficulty,last_review_at)
    values ($1,$3,'en_to_pl','Review',$4,7,2,20,5,now()), ($2,$3,'pl_to_en','Review',$5,9,3,30,6,now())`,
    [en, pl, card, future, overdue]
  );
  await db.query(
    "insert into flashcard_phrase_introductions (user_id,phrase_id,introduced_on) values ($1,$2,current_date)",
    [owner, phrase]
  );
  await db.query(
    `insert into flashcard_reviews (flashcard_direction_id,flashcard_id,phrase_id,user_id,direction,fsrs_rating,answer_match_kind,expected_answer,prompt_text,previous_card,next_card,fsrs_log)
    values ($1,$2,$3,$4,'en_to_pl','Good','exact','answer','prompt','{}','{}','{}')`,
    [en, card, phrase, owner]
  );
  const snapshot = async (id) =>
    (await db.query("select to_jsonb(d) - 'flashcard_id' as card from flashcard_directions d where id=$1", [id]))
      .rows[0].card;
  const apply = (action, expected, target = null, user = owner) =>
    db.query("select manage_flashcard_directions($1,$2,$3::jsonb,$4,$5) as count", [
      user,
      action,
      JSON.stringify(expected),
      reference,
      target,
    ]);
  const count = async (table) => Number((await db.query(`select count(*) as count from ${table}`)).rows[0].count);
  const initialEn = await snapshot(en),
    initialPl = await snapshot(pl);
  await apply("half", [initialEn, initialPl]);
  const half = await snapshot(en);
  assert.equal(Date.parse(half.due_at), Date.parse(reference) + 30 * 86400000);
  assert.equal(half.reps, 7);
  assert.equal(half.stability, 20);
  assert.equal(Date.parse((await snapshot(pl)).due_at), Date.parse(overdue));
  report("PASS: halving remaining time, overdue dates unchanged, learning state preserved");

  const stale = await snapshot(pl);
  await apply("now", [stale]);
  const before = await snapshot(en);
  await assert.rejects(apply("week", [before, stale]), (error) => error.code === "40001");
  assert.deepEqual(await snapshot(en), before);
  await assert.rejects(apply("now", [before], null, other), (error) => error.code === "42501");
  report("PASS: stale batch rolled back atomically; another owner cannot update cards");

  await apply("reset", [await snapshot(en)]);
  assert.equal((await snapshot(en)).fsrs_state, "New");
  assert.equal((await snapshot(pl)).fsrs_state, "Review");
  assert.equal(await count("flashcard_phrase_introductions"), 1);
  assert.equal(await count("flashcard_reviews"), 1);
  await apply("reset", [await snapshot(pl)]);
  assert.equal(await count("flashcard_phrase_introductions"), 0);
  assert.equal(await count("flashcard_reviews"), 1);
  for (const id of [en, pl]) {
    const row = await snapshot(id);
    for (const key of ["stability", "difficulty", "scheduled_days", "elapsed_days", "learning_steps", "reps", "lapses"])
      assert.equal(row[key], 0);
    assert.equal(row.last_review_at, null);
    assert.ok(row.reset_at);
  }
  const newSnapshot = await snapshot(en);
  assert.equal((await apply("week", [newSnapshot])).rows[0].count, 0);
  assert.deepEqual(await snapshot(en), newSnapshot);
  report("PASS: partial/full reset, counters, introduction queue, history, skipping new cards");

  // Match API behavior: preserve original database timestamp precision.
  const previous = await snapshot(en);
  const next = {
    ...previous,
    fsrs_state: "Learning",
    reps: 1,
    stability: 1,
    difficulty: 5,
    due_at: future,
    last_review_at: reference,
  };
  delete previous.id;
  delete previous.direction;
  delete previous.reset_at;
  const review = () =>
    db.query(
      `select record_flashcard_review($1,$2,'Good','exact','answer','answer','prompt',$3::jsonb,$4::jsonb,'{}')`,
      [en, owner, JSON.stringify(previous), JSON.stringify(next)]
    );
  await review();
  assert.equal((await snapshot(en)).reps, 1);
  assert.equal(await count("flashcard_reviews"), 2);
  await assert.rejects(review(), (error) => error.code === "40001");
  assert.equal(await count("flashcard_reviews"), 2);
  report("PASS: valid reviews save; stale reviews cannot overwrite updates or duplicate history");

  for (const action of ["date", "tomorrow", "week", "now"]) {
    await apply(action, [await snapshot(en)], future);
    const expected =
      action === "week"
        ? Date.parse(reference) + 7 * 86400000
        : action === "now"
          ? Date.parse(reference)
          : Date.parse(future);
    assert.equal(Date.parse((await snapshot(en)).due_at), expected);
  }
  await db.exec(
    "grant usage on schema auth to authenticated; grant all on all tables in schema public to authenticated;"
  );
  const ownSnapshot = await snapshot(en);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [other]);
  await db.exec("set role authenticated");
  assert.equal(await count("flashcards"), 0);
  await assert.rejects(apply("reset", [ownSnapshot], null, owner), (error) => error.code === "42501");
  await assert.rejects(apply("reset", [ownSnapshot], null, other), (error) => error.code === "42501");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
  assert.equal(await count("flashcards"), 1);
  await apply("reset", [ownSnapshot]);
  report("PASS: exact dates, tomorrow, week, immediate scheduling and authenticated RLS isolation");
} finally {
  await db.close();
}
