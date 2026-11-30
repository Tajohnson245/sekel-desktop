-- SEKEL-173: finish the follow-ups left by 20261110120200 / 20261110120300.
--
-- Those migrations added constraints NOT VALID so a bad existing row could not
-- fail a release. Each constraint below is validated only when it is still
-- NOT VALID and no existing row violates it, so this migration never fails
-- and is safe to re-run. (On prod every check returned 0 rows on 2026-11-30.)

do $$
declare
    t text;
    orphans bigint;
begin
    -- user_id -> auth.users FKs on the pre-local-first tables (now in `legacy`).
    foreach t in array array['decks', 'note_types', 'notes', 'cards', 'reviews'] loop
        if exists (
            select 1 from pg_constraint
            where conrelid = to_regclass(format('legacy.%I', t))
              and conname = t || '_user_id_fkey'
              and not convalidated
        ) then
            execute format(
                'select count(*) from legacy.%I x where not exists (select 1 from auth.users u where u.id = x.user_id)',
                t
            ) into orphans;
            if orphans = 0 then
                execute format('alter table legacy.%I validate constraint %I', t, t || '_user_id_fkey');
            else
                raise notice 'legacy.%: % orphan rows; leaving %_user_id_fkey NOT VALID', t, orphans, t;
            end if;
        end if;
    end loop;

    -- backup snapshot rows may only point inside their owner's folder.
    if exists (
        select 1 from pg_constraint
        where conrelid = 'public.backup_snapshots'::regclass
          and conname = 'backup_snapshots_storage_path_owner_check'
          and not convalidated
    ) then
        select count(*) into orphans from public.backup_snapshots
        where not (starts_with(storage_path, user_id::text || '/') and strpos(storage_path, '..') = 0);
        if orphans = 0 then
            alter table public.backup_snapshots validate constraint backup_snapshots_storage_path_owner_check;
        else
            raise notice 'backup_snapshots: % rows outside their owner folder; leaving the check NOT VALID', orphans;
        end if;
    end if;
end
$$;
