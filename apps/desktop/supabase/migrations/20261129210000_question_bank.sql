-- SEKEL-172: question bank — multiple-choice questions and their attempts.
--
-- Additive: two new synced tables (same shape rules as
-- 20261113120100_sync_schema.sql; columns from apps/desktop/src/main/sync/
-- tables.ts, checked by syncSchema.test.ts) and the sync functions re-created
-- with the same signatures to carry them:
--   sync_user_max_seq, sync_pull_v1, sync_prune_v1   + the two tables
--   sync_push_v1    + tombstones / upserts / re-stamps for them
--   sync_hello_v1   + 'tables': the synced tables this server has
--
-- Older clients are unaffected: they never push these tables and skip unknown
-- tables in a pull (inbox.ts). Newer clients push questions /
-- question_attempts only once hello lists them, so a client released before
-- this migration is deployed keeps those rows queued instead of having an
-- older sync_push_v1 silently ignore them. Grants survive CREATE OR REPLACE.
--
-- Not pushed by SEKEL-172: apply with the next release's deploy-server job
-- (or `npm run db:push` on dev once its migration drift is resolved).

create table public.questions (
    id uuid primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    deck_id uuid references public.decks(id) on delete cascade deferrable initially deferred,
    status text not null,
    stem text not null,
    choices json not null,
    correct_index integer not null,
    explanation text,
    rationales json,
    difficulty text,
    concept text,
    exam_key text,
    system_key text,
    tags json not null,
    flagged boolean not null,
    source_doc_name text,
    source_ref text,
    source_excerpt text,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    client_changed_at timestamptz not null,
    deleted_at timestamptz,
    origin_device uuid,
    server_seq bigint not null,
    server_updated_at timestamptz not null
);
create index questions_user_seq_idx on public.questions (user_id, server_seq);
create index questions_deck_id_idx on public.questions (deck_id);
create trigger questions_sync_stamp before insert or update on public.questions
    for each row execute function public.sync_stamp();
alter table public.questions enable row level security;
create policy "Users read their own questions" on public.questions
    for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users insert their own questions" on public.questions
    for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users update their own questions" on public.questions
    for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.questions from public, anon, authenticated;
grant select, insert, update on public.questions to authenticated;
grant all on public.questions to service_role;

create table public.question_attempts (
    id uuid primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    question_id uuid not null references public.questions(id) on delete cascade deferrable initially deferred,
    chosen_index integer,
    correct boolean not null,
    time_ms integer,
    mode text not null,
    block_id uuid,
    created_at timestamptz not null,
    client_changed_at timestamptz not null,
    deleted_at timestamptz,
    origin_device uuid,
    server_seq bigint not null,
    server_updated_at timestamptz not null
);
create index question_attempts_user_seq_idx on public.question_attempts (user_id, server_seq);
create index question_attempts_question_id_idx on public.question_attempts (question_id);
create index question_attempts_user_created_idx on public.question_attempts (user_id, created_at);
create trigger question_attempts_sync_stamp before insert or update on public.question_attempts
    for each row execute function public.sync_stamp();
alter table public.question_attempts enable row level security;
create policy "Users read their own question_attempts" on public.question_attempts
    for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users insert their own question_attempts" on public.question_attempts
    for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users update their own question_attempts" on public.question_attempts
    for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.question_attempts from public, anon, authenticated;
grant select, insert, update on public.question_attempts to authenticated;
grant all on public.question_attempts to service_role;

create or replace function public.sync_user_max_seq(p_user_id uuid)
returns bigint
language sql
stable
set search_path = ''
as $$
    select coalesce(greatest(
        (select max(server_seq) from public.note_types where user_id = p_user_id),
        (select max(server_seq) from public.decks where user_id = p_user_id),
        (select max(server_seq) from public.notes where user_id = p_user_id),
        (select max(server_seq) from public.cards where user_id = p_user_id),
        (select max(server_seq) from public.deck_sessions where user_id = p_user_id),
        (select max(server_seq) from public.reviews where user_id = p_user_id),
        (select max(server_seq) from public.card_drafts where user_id = p_user_id),
        (select max(server_seq) from public.media where user_id = p_user_id),
        (select max(server_seq) from public.plans where user_id = p_user_id),
        (select max(server_seq) from public.user_exam_profiles where user_id = p_user_id),
        (select max(server_seq) from public.card_classifications where user_id = p_user_id),
        (select max(server_seq) from public.time_travel_log where user_id = p_user_id),
        (select max(server_seq) from public.questions where user_id = p_user_id),
        (select max(server_seq) from public.question_attempts where user_id = p_user_id)
    ), 0);
$$;

create or replace function public.sync_hello_v1()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
    v_uid uuid := auth.uid();
    v_cfg jsonb;
begin
    if v_uid is null then
        raise exception 'sync: not signed in' using errcode = '28000';
    end if;
    select value into v_cfg from public.app_config where key = 'sync';
    return jsonb_build_object(
        'enabled', coalesce((v_cfg->>'enabled')::boolean, false)
                   or coalesce(v_cfg->'allow_users' ? v_uid::text, false),
        'server_time', now(),
        'max_seq', public.sync_user_max_seq(v_uid),
        'version', 1,
        -- The synced tables this server has. Clients hold back changes to
        -- tables missing from this list (SEKEL-172); older servers omit it.
        'tables', jsonb_build_array('note_types', 'decks', 'notes', 'cards', 'deck_sessions', 'reviews', 'card_drafts', 'media', 'plans', 'user_exam_profiles', 'card_classifications', 'time_travel_log', 'questions', 'question_attempts')
    );
end;
$$;

create or replace function public.sync_push_v1(p_device uuid, p_changes json, p_force boolean default false)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
    v_uid uuid := auth.uid();
    v_max timestamptz := now() + interval '5 minutes';
    v_n bigint;
    v_upserted bigint := 0;
    v_deleted bigint := 0;
begin
    if v_uid is null then
        raise exception 'sync: not signed in' using errcode = '28000';
    end if;
    if p_device is null then
        raise exception 'sync: device id required' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('sekel-sync:' || v_uid::text, 0));

    -- ── Tombstones ──────────────────────────────────────────────────────────
    update public.note_types t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'note_types', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.decks t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'decks', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.notes t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'notes', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.cards t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'cards', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.deck_sessions t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'deck_sessions', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.reviews t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'reviews', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.card_drafts t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'card_drafts', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.media t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'media', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.plans t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'plans', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.time_travel_log t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'time_travel_log', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.user_exam_profiles t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'user_exam_profiles', '[]'::json)) as d(exam_key text, at timestamptz)
     where t.user_id = v_uid and t.exam_key = d.exam_key
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.questions t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'questions', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    update public.question_attempts t
       set deleted_at = least(d.at, v_max), client_changed_at = least(d.at, v_max), origin_device = p_device
      from json_to_recordset(coalesce(p_changes->'deletes'->'question_attempts', '[]'::json)) as d(id uuid, at timestamptz)
     where t.id = d.id and t.user_id = v_uid
       and (p_force or t.client_changed_at <= least(d.at, v_max));
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    -- ── Upserts (parents before children; FKs are deferred to commit) ──────
    insert into public.note_types as t (id, user_id, name, fields, card_templates, created_at, updated_at, anki_id, anki_meta, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.name, r.fields, r.card_templates, r.created_at, r.updated_at, r.anki_id, r.anki_meta, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.note_types, coalesce(p_changes->'upserts'->'note_types', '[]'::json)) r
    on conflict (id) do update set
        name = excluded.name,
        fields = excluded.fields,
        card_templates = excluded.card_templates,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        anki_id = excluded.anki_id,
        anki_meta = excluded.anki_meta,
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.decks as t (id, user_id, name, description, created_at, updated_at, algorithm, parent_id, anki_id, anki_meta, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.name, r.description, r.created_at, r.updated_at, r.algorithm, r.parent_id, r.anki_id, r.anki_meta, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.decks, coalesce(p_changes->'upserts'->'decks', '[]'::json)) r
    on conflict (id) do update set
        name = excluded.name,
        description = excluded.description,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        algorithm = excluded.algorithm,
        parent_id = excluded.parent_id,
        anki_id = excluded.anki_id,
        anki_meta = excluded.anki_meta,
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.notes as t (id, user_id, deck_id, note_type_id, fields, tags, created_at, updated_at, anki_id, anki_guid, anki_meta, format, source_doc_name, source_ref, source_excerpt, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.deck_id, r.note_type_id, r.fields, r.tags, r.created_at, r.updated_at, r.anki_id, r.anki_guid, r.anki_meta, r.format, r.source_doc_name, r.source_ref, r.source_excerpt, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.notes, coalesce(p_changes->'upserts'->'notes', '[]'::json)) r
    on conflict (id) do update set
        deck_id = excluded.deck_id,
        note_type_id = excluded.note_type_id,
        fields = excluded.fields,
        tags = excluded.tags,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        anki_id = excluded.anki_id,
        anki_guid = excluded.anki_guid,
        anki_meta = excluded.anki_meta,
        format = excluded.format,
        -- A push from an app version without source links omits these (NULL):
        -- keep the stored value. A card's source never changes after creation.
        source_doc_name = coalesce(excluded.source_doc_name, t.source_doc_name),
        source_ref = coalesce(excluded.source_ref, t.source_ref),
        source_excerpt = coalesce(excluded.source_excerpt, t.source_excerpt),
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.cards as t (id, user_id, note_id, template_index, state, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, last_review, created_at, updated_at, anki_id, ease_factor, anki_meta, learning_steps, suspended, buried_until, flag, is_leech, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.note_id, r.template_index, r.state, r.due, r.stability, r.difficulty, r.elapsed_days, r.scheduled_days, r.reps, r.lapses, r.last_review, r.created_at, r.updated_at, r.anki_id, r.ease_factor, r.anki_meta, r.learning_steps, r.suspended, r.buried_until, r.flag, r.is_leech, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.cards, coalesce(p_changes->'upserts'->'cards', '[]'::json)) r
    on conflict (id) do update set
        note_id = excluded.note_id,
        template_index = excluded.template_index,
        state = excluded.state,
        due = excluded.due,
        stability = excluded.stability,
        difficulty = excluded.difficulty,
        elapsed_days = excluded.elapsed_days,
        scheduled_days = excluded.scheduled_days,
        reps = excluded.reps,
        lapses = excluded.lapses,
        last_review = excluded.last_review,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        anki_id = excluded.anki_id,
        ease_factor = excluded.ease_factor,
        anki_meta = excluded.anki_meta,
        learning_steps = excluded.learning_steps,
        -- A push from an app version without triage omits these (NULL): keep
        -- the stored value. Newer clients always send all four.
        suspended = coalesce(excluded.suspended, t.suspended),
        buried_until = case when excluded.suspended is null then t.buried_until else excluded.buried_until end,
        flag = coalesce(excluded.flag, t.flag),
        is_leech = coalesce(excluded.is_leech, t.is_leech),
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.deck_sessions as t (id, user_id, deck_id, status, started_at, completed_at, created_at, kind, scope, system_keys, updated_at, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.deck_id, r.status, r.started_at, r.completed_at, r.created_at, r.kind, r.scope, r.system_keys, r.updated_at, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.deck_sessions, coalesce(p_changes->'upserts'->'deck_sessions', '[]'::json)) r
    on conflict (id) do update set
        deck_id = excluded.deck_id,
        status = excluded.status,
        started_at = excluded.started_at,
        completed_at = excluded.completed_at,
        created_at = excluded.created_at,
        kind = excluded.kind,
        scope = excluded.scope,
        system_keys = excluded.system_keys,
        updated_at = excluded.updated_at,
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.reviews as t (id, user_id, card_id, rating, review_time, review_duration_ms, state_before, stability_before, difficulty_before, state_after, stability_after, difficulty_after, scheduled_days, session_id, deck_id, review_index, created_at, interval_before, ease_factor_after, review_type, confidence, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.card_id, r.rating, r.review_time, r.review_duration_ms, r.state_before, r.stability_before, r.difficulty_before, r.state_after, r.stability_after, r.difficulty_after, r.scheduled_days, r.session_id, r.deck_id, r.review_index, r.created_at, r.interval_before, r.ease_factor_after, r.review_type, r.confidence, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.reviews, coalesce(p_changes->'upserts'->'reviews', '[]'::json)) r
    on conflict (id) do update set
        card_id = excluded.card_id,
        rating = excluded.rating,
        review_time = excluded.review_time,
        review_duration_ms = excluded.review_duration_ms,
        state_before = excluded.state_before,
        stability_before = excluded.stability_before,
        difficulty_before = excluded.difficulty_before,
        state_after = excluded.state_after,
        stability_after = excluded.stability_after,
        difficulty_after = excluded.difficulty_after,
        scheduled_days = excluded.scheduled_days,
        session_id = excluded.session_id,
        deck_id = excluded.deck_id,
        review_index = excluded.review_index,
        created_at = excluded.created_at,
        interval_before = excluded.interval_before,
        ease_factor_after = excluded.ease_factor_after,
        review_type = excluded.review_type,
        -- A push from an app version without confidence omits it (NULL): keep
        -- the stored value. A review's confidence never changes after it's written.
        confidence = coalesce(excluded.confidence, t.confidence),
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.card_drafts as t (id, user_id, front, back, source, created_at, updated_at, format, source_doc_name, source_ref, source_excerpt, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.front, r.back, r.source, r.created_at, r.updated_at, r.format, r.source_doc_name, r.source_ref, r.source_excerpt, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.card_drafts, coalesce(p_changes->'upserts'->'card_drafts', '[]'::json)) r
    on conflict (id) do update set
        front = excluded.front,
        back = excluded.back,
        source = excluded.source,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        format = coalesce(excluded.format, t.format),
        source_doc_name = coalesce(excluded.source_doc_name, t.source_doc_name),
        source_ref = coalesce(excluded.source_ref, t.source_ref),
        source_excerpt = coalesce(excluded.source_excerpt, t.source_excerpt),
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.media as t (id, user_id, filename, file_hash, file_size, mime_type, created_at, storage_path, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.filename, r.file_hash, r.file_size, r.mime_type, r.created_at, r.storage_path, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.media, coalesce(p_changes->'upserts'->'media', '[]'::json)) r
    on conflict (id) do update set
        filename = excluded.filename,
        file_hash = excluded.file_hash,
        file_size = excluded.file_size,
        mime_type = excluded.mime_type,
        created_at = excluded.created_at,
        storage_path = excluded.storage_path,
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.plans as t (id, user_id, exam_key, name, cards_per_day, suggested_per_day, snapshot, status, activated_at, created_at, updated_at, deck_filter, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.exam_key, r.name, r.cards_per_day, r.suggested_per_day, r.snapshot, r.status, r.activated_at, r.created_at, r.updated_at, r.deck_filter, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.plans, coalesce(p_changes->'upserts'->'plans', '[]'::json)) r
    on conflict (id) do update set
        exam_key = excluded.exam_key,
        name = excluded.name,
        cards_per_day = excluded.cards_per_day,
        suggested_per_day = excluded.suggested_per_day,
        snapshot = excluded.snapshot,
        status = excluded.status,
        activated_at = excluded.activated_at,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deck_filter = excluded.deck_filter,
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.time_travel_log as t (id, user_id, triggered_at, overdue_count, window_days, daily_target, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.triggered_at, r.overdue_count, r.window_days, r.daily_target, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.time_travel_log, coalesce(p_changes->'upserts'->'time_travel_log', '[]'::json)) r
    on conflict (id) do update set
        triggered_at = excluded.triggered_at,
        overdue_count = excluded.overdue_count,
        window_days = excluded.window_days,
        daily_target = excluded.daily_target,
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.questions as t (id, user_id, deck_id, status, stem, choices, correct_index, explanation, rationales, difficulty, concept, exam_key, system_key, tags, flagged, source_doc_name, source_ref, source_excerpt, created_at, updated_at, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.deck_id, r.status, r.stem, r.choices, r.correct_index, r.explanation, r.rationales, r.difficulty, r.concept, r.exam_key, r.system_key, r.tags, r.flagged, r.source_doc_name, r.source_ref, r.source_excerpt, r.created_at, r.updated_at, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.questions, coalesce(p_changes->'upserts'->'questions', '[]'::json)) r
    on conflict (id) do update set
        deck_id = excluded.deck_id,
        status = excluded.status,
        stem = excluded.stem,
        choices = excluded.choices,
        correct_index = excluded.correct_index,
        explanation = excluded.explanation,
        rationales = excluded.rationales,
        difficulty = excluded.difficulty,
        concept = excluded.concept,
        exam_key = excluded.exam_key,
        system_key = excluded.system_key,
        tags = excluded.tags,
        flagged = excluded.flagged,
        source_doc_name = excluded.source_doc_name,
        source_ref = excluded.source_ref,
        source_excerpt = excluded.source_excerpt,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.question_attempts as t (id, user_id, question_id, chosen_index, correct, time_ms, mode, block_id, created_at, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.question_id, r.chosen_index, r.correct, r.time_ms, r.mode, r.block_id, r.created_at, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.question_attempts, coalesce(p_changes->'upserts'->'question_attempts', '[]'::json)) r
    on conflict (id) do update set
        question_id = excluded.question_id,
        chosen_index = excluded.chosen_index,
        correct = excluded.correct,
        time_ms = excluded.time_ms,
        mode = excluded.mode,
        block_id = excluded.block_id,
        created_at = excluded.created_at,
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    insert into public.user_exam_profiles as t (user_id, exam_key, exam_date, is_primary, session_mode, created_at, updated_at, last_notified_threshold, client_changed_at, deleted_at, origin_device)
    select v_uid, r.exam_key, r.exam_date, r.is_primary, r.session_mode, r.created_at, r.updated_at, r.last_notified_threshold, least(r.client_changed_at, v_max), null, p_device
      from json_populate_recordset(null::public.user_exam_profiles, coalesce(p_changes->'upserts'->'user_exam_profiles', '[]'::json)) r
    on conflict (user_id, exam_key) do update set
        exam_date = excluded.exam_date,
        is_primary = excluded.is_primary,
        session_mode = excluded.session_mode,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        last_notified_threshold = excluded.last_notified_threshold,
        client_changed_at = excluded.client_changed_at,
        deleted_at = excluded.deleted_at,
        origin_device = excluded.origin_device
     where p_force or t.client_changed_at <= excluded.client_changed_at;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    -- Classifications sync per (card, exam) as a set, because classifying a
    -- card replaces its whole set. A set newer than every server row of that
    -- (card, exam) wins: rows it drops are tombstoned, rows it has upserted.
    with sets as (
        select s.card_id, s.exam_key, least(s.at, v_max) as at, coalesce(s.rows, '[]'::json) as rows
          from json_to_recordset(coalesce(p_changes->'upserts'->'card_classifications', '[]'::json))
               as s(card_id uuid, exam_key text, at timestamptz, rows json)
    ), fresh as (
        select * from sets s
         where p_force or not exists (
             select 1 from public.card_classifications c
              where c.user_id = v_uid and c.card_id = s.card_id and c.exam_key = s.exam_key
                and c.client_changed_at > s.at)
    )
    update public.card_classifications c
       set deleted_at = f.at, client_changed_at = f.at, origin_device = p_device
      from fresh f
     where c.user_id = v_uid and c.card_id = f.card_id and c.exam_key = f.exam_key and c.deleted_at is null
       and not exists (
           select 1 from json_to_recordset(f.rows) as r(system_key text)
            where r.system_key is not distinct from c.system_key);
    get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

    with sets as (
        select s.card_id, s.exam_key, least(s.at, v_max) as at, coalesce(s.rows, '[]'::json) as rows
          from json_to_recordset(coalesce(p_changes->'upserts'->'card_classifications', '[]'::json))
               as s(card_id uuid, exam_key text, at timestamptz, rows json)
    ), fresh as (
        select * from sets s
         where p_force or not exists (
             select 1 from public.card_classifications c
              where c.user_id = v_uid and c.card_id = s.card_id and c.exam_key = s.exam_key
                and c.client_changed_at > s.at)
    )
    insert into public.card_classifications as t (user_id, card_id, exam_key, system_key, topic_key, confidence, split_weight, classified_at, model_version, client_changed_at, deleted_at, origin_device)
    select v_uid, f.card_id, f.exam_key, r.system_key, r.topic_key, r.confidence, r.split_weight, r.classified_at, r.model_version, f.at, null, p_device
      from fresh f
      cross join lateral json_to_recordset(f.rows)
           as r(system_key text, topic_key text, confidence double precision, split_weight double precision, classified_at timestamptz, model_version text)
    on conflict (card_id, exam_key, system_key) do update set
        topic_key = excluded.topic_key,
        confidence = excluded.confidence,
        split_weight = excluded.split_weight,
        classified_at = excluded.classified_at,
        model_version = excluded.model_version,
        client_changed_at = excluded.client_changed_at,
        deleted_at = null,
        origin_device = excluded.origin_device;
    get diagnostics v_n = row_count; v_upserted := v_upserted + v_n;

    -- ── Losing changes re-send the winner ───────────────────────────────────
    -- A change older than the server's copy leaves the row as it is but
    -- re-stamps it (new server_seq, origin_device cleared), so every device
    -- pulls the winning version again — including this one, which may have
    -- skipped that version while its own edit was still waiting to be pushed.
    update public.note_types t set origin_device = null
      from json_populate_recordset(null::public.note_types, coalesce(p_changes->'upserts'->'note_types', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.note_types t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'note_types', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.decks t set origin_device = null
      from json_populate_recordset(null::public.decks, coalesce(p_changes->'upserts'->'decks', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.decks t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'decks', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.notes t set origin_device = null
      from json_populate_recordset(null::public.notes, coalesce(p_changes->'upserts'->'notes', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.notes t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'notes', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.cards t set origin_device = null
      from json_populate_recordset(null::public.cards, coalesce(p_changes->'upserts'->'cards', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.cards t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'cards', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.deck_sessions t set origin_device = null
      from json_populate_recordset(null::public.deck_sessions, coalesce(p_changes->'upserts'->'deck_sessions', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.deck_sessions t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'deck_sessions', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.reviews t set origin_device = null
      from json_populate_recordset(null::public.reviews, coalesce(p_changes->'upserts'->'reviews', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.reviews t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'reviews', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.card_drafts t set origin_device = null
      from json_populate_recordset(null::public.card_drafts, coalesce(p_changes->'upserts'->'card_drafts', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.card_drafts t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'card_drafts', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.media t set origin_device = null
      from json_populate_recordset(null::public.media, coalesce(p_changes->'upserts'->'media', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.media t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'media', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.plans t set origin_device = null
      from json_populate_recordset(null::public.plans, coalesce(p_changes->'upserts'->'plans', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.plans t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'plans', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.time_travel_log t set origin_device = null
      from json_populate_recordset(null::public.time_travel_log, coalesce(p_changes->'upserts'->'time_travel_log', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.time_travel_log t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'time_travel_log', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.user_exam_profiles t set origin_device = null
      from json_populate_recordset(null::public.user_exam_profiles, coalesce(p_changes->'upserts'->'user_exam_profiles', '[]'::json)) r
     where not p_force and t.user_id = v_uid and t.exam_key = r.exam_key and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.user_exam_profiles t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'user_exam_profiles', '[]'::json)) as d(exam_key text, at timestamptz)
     where not p_force and t.user_id = v_uid and t.exam_key = d.exam_key and t.client_changed_at > least(d.at, v_max);

    with sets as (
        select s.card_id, s.exam_key, least(s.at, v_max) as at
          from json_to_recordset(coalesce(p_changes->'upserts'->'card_classifications', '[]'::json))
               as s(card_id uuid, exam_key text, at timestamptz)
    )
    update public.card_classifications c set origin_device = null
      from sets s
     where not p_force and c.user_id = v_uid and c.card_id = s.card_id and c.exam_key = s.exam_key
       and exists (
           select 1 from public.card_classifications c2
            where c2.user_id = v_uid and c2.card_id = s.card_id and c2.exam_key = s.exam_key
              and c2.client_changed_at > s.at);

    update public.questions t set origin_device = null
      from json_populate_recordset(null::public.questions, coalesce(p_changes->'upserts'->'questions', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.questions t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'questions', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    update public.question_attempts t set origin_device = null
      from json_populate_recordset(null::public.question_attempts, coalesce(p_changes->'upserts'->'question_attempts', '[]'::json)) r
     where not p_force and t.id = r.id and t.user_id = v_uid and t.client_changed_at > least(r.client_changed_at, v_max);
    update public.question_attempts t set origin_device = null
      from json_to_recordset(coalesce(p_changes->'deletes'->'question_attempts', '[]'::json)) as d(id uuid, at timestamptz)
     where not p_force and t.id = d.id and t.user_id = v_uid and t.client_changed_at > least(d.at, v_max);

    return jsonb_build_object('upserted', v_upserted, 'deleted', v_deleted, 'max_seq', public.sync_user_max_seq(v_uid));
end;
$$;

create or replace function public.sync_pull_v1(p_since bigint, p_limit integer default 500, p_skip_device uuid default null)
returns json
language plpgsql
stable
set search_path = ''
as $$
declare
    v_uid uuid := auth.uid();
    v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 2000);
    v_changes json;
    v_next bigint;
    v_count integer;
begin
    if v_uid is null then
        raise exception 'sync: not signed in' using errcode = '28000';
    end if;
    with merged as (
        (select 'note_types'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.note_types x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'decks'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.decks x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'notes'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.notes x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'cards'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.cards x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'deck_sessions'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.deck_sessions x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'reviews'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.reviews x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'card_drafts'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.card_drafts x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'media'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.media x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'plans'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.plans x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'user_exam_profiles'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.user_exam_profiles x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'card_classifications'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.card_classifications x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'time_travel_log'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.time_travel_log x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'questions'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.questions x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
        union all
        (select 'question_attempts'::text as t, x.server_seq as seq, x.origin_device as dev, to_json(x) as row
           from public.question_attempts x
          where x.user_id = v_uid and x.server_seq > p_since
          order by x.server_seq limit v_limit)
    ), page as (
        select * from merged order by seq limit v_limit
    )
    select coalesce(json_agg(json_build_object(
               't', t, 'seq', seq,
               'row', case when p_skip_device is not null and dev = p_skip_device then null else row end
           ) order by seq), '[]'::json),
           max(seq),
           count(*)
      into v_changes, v_next, v_count
      from page;
    return json_build_object('changes', v_changes, 'next', coalesce(v_next, p_since), 'more', v_count = v_limit);
end;
$$;

create or replace function public.sync_prune_v1(p_before_seq bigint)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
    v_uid uuid := auth.uid();
    v_n bigint;
    v_pruned bigint := 0;
begin
    if v_uid is null then
        raise exception 'sync: not signed in' using errcode = '28000';
    end if;
    if p_before_seq is null then
        raise exception 'sync: cursor required' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('sekel-sync:' || v_uid::text, 0));
    update public.note_types set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.decks set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.notes set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.cards set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.deck_sessions set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.reviews set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.card_drafts set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.media set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.plans set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.user_exam_profiles set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.card_classifications set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.time_travel_log set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.questions set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    update public.question_attempts set deleted_at = now(), client_changed_at = now(), origin_device = null
     where user_id = v_uid and deleted_at is null and server_seq <= p_before_seq;
    get diagnostics v_n = row_count; v_pruned := v_pruned + v_n;
    return jsonb_build_object('pruned', v_pruned, 'max_seq', public.sync_user_max_seq(v_uid));
end;
$$;
