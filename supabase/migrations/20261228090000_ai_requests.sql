-- Only for the optional function supabase/functions/gemini, which keeps the
-- shared Gemini key out of the app: counts how many requests each person makes
-- a day. Run it once in the SQL editor, after the files before it.

create table public.ai_requests (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default current_date,
  count integer not null default 0,
  primary key (user_id, day)
);
-- No rules and no rights: nobody reaches it with the key that is in the app.
alter table public.ai_requests enable row level security;
revoke all on public.ai_requests from anon, authenticated;
grant select, insert, update, delete on public.ai_requests to service_role;

-- One more request today; answers how many that makes. Forgets earlier days.
create function public.count_ai_request(person uuid) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  made integer;
begin
  delete from public.ai_requests where user_id = person and day < current_date;
  insert into public.ai_requests as r (user_id, count) values (person, 1)
  on conflict (user_id, day) do update set count = r.count + 1
  returning r.count into made;
  return made;
end;
$$;
revoke execute on function public.count_ai_request(uuid) from public, anon, authenticated;
grant execute on function public.count_ai_request(uuid) to service_role;
