-- SEKEL-173: restore delete_own_account() for clients that still call it.
--
-- v2.0.0 (and earlier) delete an account through this RPC. Prod's history
-- records 20260212040000, but the function had been dropped by hand, so
-- account deletion failed for everyone who hasn't updated to v2.1.0
-- (which uses the delete-account edge function and only falls back here).
--
-- Re-created hardened (same as 20261110120700 intended): fixed empty
-- search_path, schema-qualified names, callable only by authenticated users.
-- Deleting the auth user cascades every user-owned row (every FK to
-- auth.users is ON DELETE CASCADE). Storage objects are left behind, as
-- before; the edge function path cleans those up.

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then
        return;
    end if;
    delete from auth.users where id = auth.uid();
end;
$$;

revoke execute on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;
