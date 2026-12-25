-- For the timetable and for sharing courses with colleagues. Run it once in the
-- SQL editor, after 20261225090000_cloud_copy.sql.

-- The timetable is part of the cloud copy. It names units, rooms and times only.
alter table public.workspace_items drop constraint workspace_items_kind_check;
alter table public.workspace_items add constraint workspace_items_kind_check
  check (kind in ('programmes', 'classes', 'units', 'notes', 'references', 'papers', 'formats', 'bank', 'lessons', 'settings'));

-- A course somebody shares: a copy, made by the app without students or marks.
-- Whoever is signed in and has the code can read it.
create table public.shared_courses (
  code text primary key check (code ~ '^[A-HJKMNP-Z2-9]{12}$'),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (length(title) between 1 and 200),
  data text not null check (octet_length(data) <= 5000000),
  rev bigint not null default 1,
  updated_at timestamptz not null default now()
);
create index shared_courses_by_user on public.shared_courses (user_id);
alter table public.shared_courses enable row level security;

-- Nobody can list the courses of others: the code has to be named through
-- open_shared, which sets app.share_code for that one request.
create policy "shared: read own, or with the code" on public.shared_courses for select to authenticated
  using ((select auth.uid()) = user_id or code = (select current_setting('app.share_code', true)));
create policy "shared: add own" on public.shared_courses for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "shared: change own" on public.shared_courses for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "shared: delete own" on public.shared_courses for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.shared_courses from anon, authenticated;
grant select, insert, update, delete on public.shared_courses to authenticated;

-- The course behind a code; without its content when "known" is still the newest.
create function public.open_shared(share_code text, known bigint default 0)
returns table (rev bigint, data text)
language plpgsql security invoker set search_path = '' as $$
begin
  perform set_config('app.share_code', share_code, true);
  return query
    select s.rev, case when s.rev = known then null else s.data end
    from public.shared_courses s where s.code = share_code;
end;
$$;

-- Share a course, or a newer version of it under the same code.
create function public.put_shared(share_code text, share_title text, share_data text) returns bigint
language sql security invoker set search_path = '' as $$
  insert into public.shared_courses as s (code, title, data) values (share_code, share_title, share_data)
  on conflict (code) do update set title = excluded.title, data = excluded.data, rev = s.rev + 1, updated_at = now()
  returning s.rev;
$$;

revoke execute on function public.open_shared(text, bigint), public.put_shared(text, text, text) from public, anon;
grant execute on function public.open_shared(text, bigint), public.put_shared(text, text, text) to authenticated;
