create table public.training_journals (
  user_id uuid primary key references auth.users (id) on delete cascade,
  journal jsonb not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  constraint training_journals_shape check (
    jsonb_typeof(journal) = 'object'
    and journal ? 'workouts'
    and jsonb_typeof(journal -> 'workouts') = 'array'
    and journal ? 'active'
    and jsonb_typeof(journal -> 'active') in ('null', 'object')
  )
);

alter table public.training_journals enable row level security;

revoke all on public.training_journals from public, anon, authenticated;
grant select on public.training_journals to authenticated;
grant insert (user_id, journal), update (journal)
  on public.training_journals to authenticated;

create policy "Members can read their own journal"
  on public.training_journals for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Members can create their own journal"
  on public.training_journals for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Members can update their own journal"
  on public.training_journals for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create function public.advance_training_journal_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := pg_catalog.statement_timestamp();
  return new;
end;
$$;

revoke execute on function public.advance_training_journal_revision() from public, anon, authenticated;

create trigger advance_training_journal_revision
before update on public.training_journals
for each row execute function public.advance_training_journal_revision();
