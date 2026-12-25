-- The cloud copy of Deep Tutor Pro. Paste all of this into the SQL editor of a
-- new Supabase project and run it once (README, "Cloud copy").
--
-- One row per unit, note, document and so on. The app combines devices; the
-- database only keeps rows, numbers every change, and lets each person reach
-- nothing but their own. Students, marks and conversations have no place here:
-- the check on "kind" refuses them, whatever an app sends.

create table public.workspaces (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  -- New after the copy was deleted, so that other devices notice.
  epoch uuid not null default gen_random_uuid(),
  rev bigint not null default 0,
  created_at timestamptz not null default now()
);

create table public.workspace_items (
  user_id uuid not null default auth.uid() references public.workspaces (user_id) on delete cascade,
  kind text not null check (kind in ('programmes', 'classes', 'units', 'notes', 'references', 'papers', 'formats', 'bank', 'settings')),
  id text not null check (length(id) between 1 and 200),
  rev bigint not null,
  -- The item as JSON. Empty when it was deleted, or is kept on a device only.
  data text,
  deleted_at text,
  size integer generated always as (coalesce(octet_length(data), 0)) stored,
  changed_at timestamptz not null default now(),
  primary key (user_id, kind, id),
  unique (user_id, rev)
);

alter table public.workspaces enable row level security;
alter table public.workspace_items enable row level security;

create policy "own workspace: read" on public.workspaces for select to authenticated using ((select auth.uid()) = user_id);
create policy "own workspace: add" on public.workspaces for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own workspace: change" on public.workspaces for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own workspace: delete" on public.workspaces for delete to authenticated using ((select auth.uid()) = user_id);

create policy "own items: read" on public.workspace_items for select to authenticated using ((select auth.uid()) = user_id);
create policy "own items: add" on public.workspace_items for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own items: change" on public.workspace_items for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Nothing for people who are not signed in.
revoke all on public.workspaces, public.workspace_items from anon, authenticated;
grant select, insert, update, delete on public.workspaces to authenticated;
grant select, insert, update on public.workspace_items to authenticated;

-- Saves changes together. Each names the revision it was made from; when
-- another device was quicker, that change is not saved but listed as a
-- conflict, and the app combines the two. Runs with the caller's own rights.
create function public.sync_push(copy uuid, changes jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  me uuid := auth.uid();
  last bigint;
  held bigint;
  c record;
  saved jsonb := '[]';
  conflicts jsonb := '[]';
begin
  -- Locked: one device at a time, so that revisions become visible in order.
  select w.rev into last from public.workspaces w where w.user_id = me and w.epoch = copy for update;
  if last is null then
    raise exception 'This cloud copy was deleted.' using errcode = 'PT410';
  end if;
  for c in select * from jsonb_to_recordset(changes) as x(kind text, id text, base bigint, data text, deleted_at text) loop
    select i.rev into held from public.workspace_items i where i.user_id = me and i.kind = c.kind and i.id = c.id;
    if coalesce(held, 0) <> coalesce(c.base, 0) then
      conflicts := conflicts || jsonb_build_object('kind', c.kind, 'id', c.id);
      continue;
    end if;
    last := last + 1;
    insert into public.workspace_items (user_id, kind, id, rev, data, deleted_at)
    values (me, c.kind, c.id, last, c.data, c.deleted_at)
    on conflict (user_id, kind, id) do update set rev = excluded.rev, data = excluded.data, deleted_at = excluded.deleted_at, changed_at = now();
    saved := saved || jsonb_build_object('kind', c.kind, 'id', c.id, 'rev', last);
  end loop;
  update public.workspaces set rev = last where user_id = me;
  return jsonb_build_object('saved', saved, 'conflicts', conflicts);
end;
$$;

revoke execute on function public.sync_push(uuid, jsonb) from public, anon;
grant execute on function public.sync_push(uuid, jsonb) to authenticated;
