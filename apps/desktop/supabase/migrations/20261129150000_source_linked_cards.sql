-- SEKEL-165: curated, source-linked AI cards.
--
-- Additive and nullable (expand/contract). AI-generated notes (and the drafts
-- they come from) remember where they came from:
--   source_doc_name  document / video name
--   source_ref       JSON locator {page?, slide?, chunk?, start?, end?}
--                    (stored as text, exactly as the client writes it)
--   source_excerpt   <= 600-char excerpt of the source span
-- card_drafts also gets format, so a cloze / multiple-choice draft keeps its
-- shape when it is accepted into a deck.
--
-- sync_push_v1 is re-created with the same signature (no call-shape change, so
-- no _v2): the notes and card_drafts upserts write the new columns, and keep
-- the stored values when an older client's push omits them. sync_pull_v1 sends
-- whole rows (to_json), so it needs no change. Grants survive CREATE OR REPLACE.
--
-- Not pushed by SEKEL-165: apply with the next release's deploy-server job
-- (or `npm run db:push` on dev once its migration drift is resolved).

alter table public.notes
    add column source_doc_name text,
    add column source_ref text,
    add column source_excerpt text;

alter table public.notes
    add constraint notes_source_excerpt_len check (source_excerpt is null or char_length(source_excerpt) <= 600);

alter table public.card_drafts
    add column format text,
    add column source_doc_name text,
    add column source_ref text,
    add column source_excerpt text;

alter table public.card_drafts
    add constraint card_drafts_source_excerpt_len check (source_excerpt is null or char_length(source_excerpt) <= 600);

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

    insert into public.reviews as t (id, user_id, card_id, rating, review_time, review_duration_ms, state_before, stability_before, difficulty_before, state_after, stability_after, difficulty_after, scheduled_days, session_id, deck_id, review_index, created_at, interval_before, ease_factor_after, review_type, client_changed_at, deleted_at, origin_device)
    select r.id, v_uid, r.card_id, r.rating, r.review_time, r.review_duration_ms, r.state_before, r.stability_before, r.difficulty_before, r.state_after, r.stability_after, r.difficulty_after, r.scheduled_days, r.session_id, r.deck_id, r.review_index, r.created_at, r.interval_before, r.ease_factor_after, r.review_type, least(r.client_changed_at, v_max), null, p_device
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

    return jsonb_build_object('upserted', v_upserted, 'deleted', v_deleted, 'max_seq', public.sync_user_max_seq(v_uid));
end;
$$;
