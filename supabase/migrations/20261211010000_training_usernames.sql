begin;

create table public.training_usernames (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text collate "C" not null unique check (username ~ '^[a-z0-9._-]{3,30}$')
);
alter table public.training_usernames enable row level security;
revoke all on public.training_usernames from public, anon, authenticated;

create function public.training_username(requested text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  member uuid := auth.uid();
  claimed text;
  candidate text := pg_catalog.lower(pg_catalog.btrim(requested) collate "C");
begin
  if member is null then raise insufficient_privilege; end if;
  if candidate is not null then
    if candidate collate "C" !~ '^[a-z0-9._-]{3,30}$' then raise invalid_parameter_value; end if;
    insert into public.training_usernames (user_id, username) values (member, candidate)
      on conflict (user_id) do nothing;
  end if;
  select username into claimed from public.training_usernames where user_id = member;
  return claimed;
end;
$$;
revoke all on function public.training_username(text) from public, anon, authenticated;
grant execute on function public.training_username(text) to authenticated;

create function public.reserve_training_username()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  candidate text := new.raw_user_meta_data ->> 'training_log_username';
begin
  if candidate is not null then
    insert into public.training_usernames (user_id, username)
      values (new.id, pg_catalog.lower(pg_catalog.btrim(candidate) collate "C"));
  end if;
  return new;
end;
$$;
revoke all on function public.reserve_training_username() from public, anon, authenticated;
create trigger reserve_training_username after insert on auth.users
  for each row execute function public.reserve_training_username();

create function public.training_email_for_username(requested text)
returns text language sql stable security definer set search_path = '' as $$
  select users.email from public.training_usernames as names
    join auth.users as users on users.id = names.user_id where names.username = requested;
$$;
revoke all on function public.training_email_for_username(text) from public, anon, authenticated;
grant execute on function public.training_email_for_username(text) to service_role;

commit;
