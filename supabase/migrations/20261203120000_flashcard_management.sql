-- All selected directions change together, or none do. Reviews remain intact.
create or replace function manage_flashcard_directions(
  p_user_id uuid, p_action text, p_expected jsonb,
  p_reference_at timestamptz, p_target_at timestamptz default null
) returns integer language plpgsql security invoker set search_path = public as $$
declare
  v_card flashcard_directions%rowtype;
  v_expected jsonb;
  v_count integer := 0;
  v_ids uuid[];
begin
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('half', 'now', 'tomorrow', 'week', 'date', 'reset')
    or p_expected is null or jsonb_typeof(p_expected) <> 'array' or jsonb_array_length(p_expected) not between 1 and 100
    or p_reference_at is null or abs(extract(epoch from (now() - p_reference_at))) > 900
    or (p_action in ('date', 'tomorrow') and p_target_at is null) then
    raise exception 'Invalid operation';
  end if;
  select array_agg((item->>'id')::uuid) into v_ids from jsonb_array_elements(p_expected) item;
  if (select count(distinct id) from unnest(v_ids) id) <> cardinality(v_ids) then
    raise exception 'Duplicate direction IDs';
  end if;
  -- Serialize operations on a phrase, including resets of opposite directions.
  perform f.id from flashcards f
    where f.user_id = p_user_id and f.id in (select flashcard_id from flashcard_directions where id = any(v_ids))
    order by f.id for update;
  -- Stable lock order also coordinates with record_flashcard_review.
  perform d.id from flashcard_directions d join flashcards f on f.id = d.flashcard_id
    where d.id = any(v_ids) and f.user_id = p_user_id and f.status = 'active'
    order by d.id for update of d;
  if (select count(*) from flashcard_directions d join flashcards f on f.id = d.flashcard_id
      where d.id = any(v_ids) and f.user_id = p_user_id and f.status = 'active') <> cardinality(v_ids) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  for v_card in select * from flashcard_directions where id = any(v_ids) order by id loop
    select item into v_expected from jsonb_array_elements(p_expected) item where item->>'id' = v_card.id::text;
    if not (v_expected ?& array['id','direction','due_at','fsrs_state','reps','reset_at','stability','difficulty','scheduled_days','elapsed_days','learning_steps','lapses','last_review_at'])
      or not (to_jsonb(v_card) @> (v_expected - 'due_at' - 'last_review_at' - 'reset_at'))
      or v_card.due_at is distinct from (v_expected->>'due_at')::timestamptz
      or v_card.last_review_at is distinct from (v_expected->>'last_review_at')::timestamptz
      or v_card.reset_at is distinct from (v_expected->>'reset_at')::timestamptz then
      raise exception 'Flashcard changed' using errcode = '40001';
    end if;
    if p_action = 'reset' then
      update flashcard_directions set fsrs_state = 'New', due_at = p_reference_at,
        stability = 0, difficulty = 0, scheduled_days = 0, elapsed_days = 0,
        learning_steps = 0, reps = 0, lapses = 0, last_review_at = null, reset_at = now()
        where id = v_card.id;
    elsif v_card.fsrs_state = 'New' then
      continue; -- New cards are introduced through the existing new-phrase queue.
    else
      update flashcard_directions set due_at = case p_action
        when 'half' then case when v_card.due_at <= p_reference_at then v_card.due_at
          else p_reference_at + (v_card.due_at - p_reference_at) / 2 end
        when 'week' then p_reference_at + interval '168 hours'
        when 'date' then p_target_at
        when 'tomorrow' then p_target_at
        else p_reference_at end
        where id = v_card.id;
    end if;
    v_count := v_count + 1;
  end loop;
  if p_action = 'reset' then
    delete from flashcard_phrase_introductions i using flashcards f
      where i.user_id = p_user_id and f.user_id = p_user_id and i.phrase_id = f.phrase_id
      and f.id in (select flashcard_id from flashcard_directions where id = any(v_ids))
      and not exists (select 1 from flashcard_directions d where d.flashcard_id = f.id and d.fsrs_state <> 'New');
  end if;
  return v_count;
end; $$;

revoke all on function manage_flashcard_directions(uuid, text, jsonb, timestamptz, timestamptz) from public;
grant execute on function manage_flashcard_directions(uuid, text, jsonb, timestamptz, timestamptz) to authenticated, service_role;

-- A review calculated before an administrative change must not overwrite it.
create or replace function record_flashcard_review(
  p_direction_id uuid, p_user_id uuid, p_rating fsrs_rating_enum, p_match answer_match_kind_enum,
  p_user_answer text, p_expected text, p_prompt text, p_previous jsonb, p_next jsonb, p_log jsonb
) returns void language plpgsql security invoker as $$
declare v_flashcard_id uuid; v_phrase_id uuid; v_direction flashcard_direction_enum; v_card flashcard_directions%rowtype;
begin
  select d.flashcard_id, f.phrase_id, d.direction into v_flashcard_id, v_phrase_id, v_direction
  from flashcard_directions d join flashcards f on f.id = d.flashcard_id
  where d.id = p_direction_id and f.user_id = p_user_id and f.status = 'active' for update of d;
  if not found then raise exception 'Flashcard direction not found'; end if;
  select * into v_card from flashcard_directions where id = p_direction_id;
  if not (to_jsonb(v_card) @> (p_previous - 'due_at' - 'last_review_at'))
    or v_card.due_at is distinct from (p_previous->>'due_at')::timestamptz
    or v_card.last_review_at is distinct from (p_previous->>'last_review_at')::timestamptz then
    raise exception 'Flashcard changed' using errcode = '40001';
  end if;
  update flashcard_directions set due_at = (p_next->>'due_at')::timestamptz, stability = (p_next->>'stability')::double precision,
    difficulty = (p_next->>'difficulty')::double precision, scheduled_days = (p_next->>'scheduled_days')::integer,
    elapsed_days = (p_next->>'elapsed_days')::integer, learning_steps = (p_next->>'learning_steps')::integer,
    reps = (p_next->>'reps')::integer, lapses = (p_next->>'lapses')::integer,
    fsrs_state = (p_next->>'fsrs_state')::fsrs_card_state_enum, last_review_at = nullif(p_next->>'last_review_at', '')::timestamptz
  where id = p_direction_id;
  insert into flashcard_reviews (flashcard_direction_id, flashcard_id, phrase_id, user_id, direction, fsrs_rating, answer_match_kind, user_answer, expected_answer, prompt_text, previous_card, next_card, fsrs_log)
  values (p_direction_id, v_flashcard_id, v_phrase_id, p_user_id, v_direction, p_rating, p_match, p_user_answer, p_expected, p_prompt, p_previous, p_next, p_log);
end; $$;
