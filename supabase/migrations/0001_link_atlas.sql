-- Link Atlas backend schema (applied to the Supabase project as migration "link_atlas_schema").

-- Every workspace, channel and item is one JSON record. Devices sync with last-write-wins on updated_at.
create table public.records (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (char_length(id) between 1 and 120),
  type text not null check (type in ('workspace', 'channel', 'item')),
  data jsonb not null default '{}'::jsonb,
  updated_at bigint not null default 0,
  deleted boolean not null default false,
  txid xid8 not null default pg_current_xact_id(),
  primary key (user_id, id)
);
create index records_user_txid on public.records (user_id, txid, id);

alter table public.records enable row level security;
create policy "records: read own" on public.records for select to authenticated using ((select auth.uid()) = user_id);
create policy "records: add own" on public.records for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "records: change own" on public.records for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "records: remove own" on public.records for delete to authenticated using ((select auth.uid()) = user_id);

-- Stale writes (older updated_at, e.g. from a device that was offline) are ignored; real writes get a new txid for pulls.
create or replace function public.records_lww() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.updated_at < old.updated_at then
    return null;
  end if;
  new.txid := pg_current_xact_id();
  return new;
end $$;
create trigger records_lww before update on public.records for each row execute function public.records_lww();

-- Pull everything changed since a cursor. Only rows from finished transactions (txid < snapshot xmin) are returned,
-- so a slow concurrent write can never be skipped.
create or replace function public.pull_records(since_tx text default null, since_id text default '', max_rows int default 1000)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  hi xid8 := pg_snapshot_xmin(pg_current_snapshot());
  lo xid8 := coalesce(nullif(since_tx, '')::xid8, '0'::xid8);
  lim int := greatest(1, least(coalesce(max_rows, 1000), 5000));
  out jsonb;
  n int;
begin
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type, 'data', r.data, 'updated_at', r.updated_at,
                                               'deleted', r.deleted, 'tx', r.txid::text) order by r.txid, r.id), '[]'::jsonb),
         count(*)
    into out, n
    from (select * from public.records
           where user_id = (select auth.uid())
             and (txid, id) > (lo, coalesce(since_id, ''))
             and txid < hi
           order by txid, id
           limit lim) r;
  if n >= lim then
    return jsonb_build_object('rows', out, 'tx', out -> (n - 1) ->> 'tx', 'id', out -> (n - 1) ->> 'id', 'more', true);
  end if;
  return jsonb_build_object('rows', out, 'tx', hi::text, 'id', '', 'more', false);
end $$;

alter publication supabase_realtime add table public.records;

-- Files (the archive). Each user owns the folder named after their user id.
insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', false, 52428800)
on conflict (id) do nothing;

create policy "files: read own" on storage.objects for select to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "files: add own" on storage.objects for insert to authenticated
  with check (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "files: change own" on storage.objects for update to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "files: remove own" on storage.objects for delete to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- The first account is the owner. New sign-ups are closed unless the owner opens them.
create table public.app_settings (
  id int primary key default 1 check (id = 1),
  signups_open boolean not null default false,
  last_ping timestamptz
);
insert into public.app_settings default values;
alter table public.app_settings enable row level security;

create or replace function public.admin_status() returns jsonb language sql stable security definer set search_path = '' as $$
  with o as (select id from auth.users order by created_at limit 1)
  select jsonb_build_object(
    'is_owner', coalesce((select auth.uid()) = (select id from o), false),
    'signups_open', (select signups_open from public.app_settings where id = 1))
$$;

create or replace function public.set_signups_open(open boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is distinct from (select id from auth.users order by created_at limit 1) then
    raise exception 'Only the owner of this Link Atlas can change sign-ups';
  end if;
  update public.app_settings set signups_open = open where id = 1;
end $$;

create or replace function public.storage_usage() returns jsonb language sql stable security definer set search_path = '' as $$
  with o as (select id from auth.users order by created_at limit 1),
  mine as (select coalesce(sum((metadata ->> 'size')::bigint), 0) as bytes, count(*) as n
             from storage.objects where bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text)
  select jsonb_build_object(
    'bytes', (select bytes from mine),
    'files', (select n from mine),
    'project_bytes', case when (select auth.uid()) = (select id from o)
                          then (select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects) end,
    'db_bytes', case when (select auth.uid()) = (select id from o) then pg_database_size(current_database()) end)
$$;

-- Called by the scheduled GitHub Action so the free project never counts as inactive.
create or replace function public.keepalive() returns timestamptz language sql security definer set search_path = '' as $$
  update public.app_settings set last_ping = now() where id = 1 returning last_ping
$$;

revoke execute on function public.admin_status() from public, anon;
revoke execute on function public.set_signups_open(boolean) from public, anon;
revoke execute on function public.storage_usage() from public, anon;
revoke execute on function public.pull_records(text, text, int) from public, anon;
grant execute on function public.admin_status() to authenticated;
grant execute on function public.set_signups_open(boolean) to authenticated;
grant execute on function public.storage_usage() to authenticated;
grant execute on function public.pull_records(text, text, int) to authenticated;
grant execute on function public.keepalive() to anon, authenticated;
