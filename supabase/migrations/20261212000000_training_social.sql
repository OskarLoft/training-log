begin;

create table public.training_gyms (
  id text primary key,
  name text not null,
  address text not null
);

create table public.training_social_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create table public.training_friendships (
  first_user uuid not null references public.training_social_profiles (user_id) on delete cascade,
  second_user uuid not null references public.training_social_profiles (user_id) on delete cascade,
  requester uuid not null,
  accepted boolean not null default false,
  primary key (first_user, second_user),
  check (first_user < second_user and requester in (first_user, second_user))
);
create index training_friendships_second_user on public.training_friendships(second_user);

create table public.training_shares (
  user_id uuid not null references public.training_social_profiles (user_id) on delete cascade,
  workout_id text not null check (char_length(workout_id) between 1 and 100),
  gym_id text references public.training_gyms (id),
  friends boolean not null default true,
  gym_records boolean not null default false,
  shared_at timestamptz not null default now(),
  primary key (user_id, workout_id),
  check ((friends or gym_records) and (not gym_records or gym_id is not null))
);
create index training_shares_gym on public.training_shares(gym_id) where gym_records;

alter table public.training_gyms enable row level security;
alter table public.training_social_profiles enable row level security;
alter table public.training_friendships enable row level security;
alter table public.training_shares enable row level security;
revoke all on public.training_gyms, public.training_social_profiles, public.training_friendships, public.training_shares
  from public, anon, authenticated;

-- The username is the only public-facing account identifier returned.
create function public.training_social_status(enable_social boolean default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare member uuid := auth.uid();
begin
  if member is null then raise insufficient_privilege; end if;
  if enable_social then
    if not exists (select 1 from public.training_usernames where user_id = member) then
      raise exception using message = 'username_required', errcode = '22023';
    end if;
    insert into public.training_social_profiles (user_id) values (member) on conflict do nothing;
  elsif enable_social = false then
    delete from public.training_social_profiles where user_id = member;
  end if;
  return exists (select 1 from public.training_social_profiles where user_id = member);
end;
$$;

create function public.training_friend_action(friend_name text, action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  member uuid := auth.uid();
  other uuid;
  first_member uuid;
  second_member uuid;
begin
  if not exists (select 1 from public.training_social_profiles where user_id = member) then raise insufficient_privilege; end if;
  select n.user_id into other
  from public.training_usernames n
  join public.training_social_profiles s using (user_id)
  where n.username = lower(btrim(friend_name)) and n.user_id <> member;
  if other is null then raise exception using message = 'member_unavailable', errcode = '22023'; end if;
  first_member := least(member, other);
  second_member := greatest(member, other);
  if action = 'request' then
    insert into public.training_friendships (first_user, second_user, requester) values (first_member, second_member, member)
      on conflict do nothing;
  elsif action = 'accept' then
    update public.training_friendships set accepted = true
    where first_user = first_member and second_user = second_member and requester = other;
  elsif action = 'remove' then
    delete from public.training_friendships where first_user = first_member and second_user = second_member;
  else
    raise invalid_parameter_value;
  end if;
end;
$$;

create function public.training_friends()
returns table (username text, status text) language sql stable security definer set search_path = '' as $$
  select n.username, case when f.accepted then 'friend' when f.requester = auth.uid() then 'outgoing' else 'incoming' end
  from public.training_friendships f
  join public.training_usernames n on n.user_id = case when f.first_user = auth.uid() then f.second_user else f.first_user end
  join public.training_social_profiles profile on profile.user_id = n.user_id
  join public.training_social_profiles viewer on viewer.user_id = auth.uid()
  where auth.uid() in (f.first_user, f.second_user)
  order by f.accepted, n.username;
$$;

-- Use the private journal only to obtain a selected finished workout.
create function public.training_finished_log(entry jsonb)
returns table (id text, completed_at timestamptz, sets jsonb)
language sql stable set search_path = '' as $$
  select v.item ->> 'id',
    case when pg_input_is_valid(v.item ->> 'completedAt', 'timestamptz') then (v.item ->> 'completedAt')::timestamptz end,
    case when jsonb_typeof(v.item -> 'sets') = 'array' then v.item -> 'sets' else '[]'::jsonb end
  from jsonb_array_elements(case when jsonb_typeof(entry -> 'workouts') = 'array' then entry -> 'workouts' else '[]'::jsonb end) v(item);
$$;

create function public.training_share_workout(workout text, selected_gym text default null,
  share_with_friends boolean default true, include_gym_records boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare member uuid := auth.uid();
begin
  if not exists (select 1 from public.training_social_profiles where user_id = member) then raise insufficient_privilege; end if;
  if not coalesce(share_with_friends, false) and not coalesce(include_gym_records, false) then
    delete from public.training_shares where user_id = member and workout_id = workout;
    return;
  end if;
  if not exists (
    select 1 from public.training_journals j
    cross join lateral public.training_finished_log(j.journal) log
    where j.user_id = member and log.id = workout and log.completed_at <= now() and jsonb_array_length(log.sets) > 0
  ) then raise exception using message = 'workout_not_synced', errcode = '22023'; end if;

  insert into public.training_shares (user_id, workout_id, gym_id, friends, gym_records)
    values (member, workout, selected_gym, share_with_friends, include_gym_records)
  on conflict (user_id, workout_id) do update
    set gym_id = excluded.gym_id, friends = excluded.friends, gym_records = excluded.gym_records;
end;
$$;

create function public.training_my_shares()
returns table(workout_id text, gym_id text, friends boolean, gym_records boolean)
language sql stable security definer set search_path = '' as $$
  select s.workout_id, s.gym_id, s.friends, s.gym_records
  from public.training_shares s join public.training_social_profiles p using (user_id)
  where s.user_id = auth.uid();
$$;

create function public.training_friend_feed()
returns table(username text, workout_day date, gym text, exercises text[], set_count integer)
language sql stable security definer set search_path = '' as $$
  select n.username, timezone('Europe/Copenhagen', log.completed_at)::date, g.name,
    array(select distinct left(v.item ->> 'exercise', 80) from jsonb_array_elements(log.sets) v(item)
      where jsonb_typeof(v.item -> 'exercise') = 'string' order by 1 limit 20),
    jsonb_array_length(log.sets)
  from public.training_friendships f
  join public.training_social_profiles viewer on viewer.user_id = auth.uid()
  join public.training_social_profiles author on author.user_id = case when f.first_user = auth.uid() then f.second_user else f.first_user end
  join public.training_usernames n on n.user_id = author.user_id
  join public.training_shares s on s.user_id = author.user_id and s.friends
  join public.training_journals j on j.user_id = author.user_id
  cross join lateral public.training_finished_log(j.journal) log
  left join public.training_gyms g on g.id = s.gym_id
  where f.accepted and auth.uid() in (f.first_user, f.second_user)
    and s.workout_id = log.id and log.completed_at <= now()
  order by log.completed_at desc, n.username
  limit 50;
$$;

create function public.training_gym_records(selected_gym text, exercise text, last_days integer)
returns table(username text, weight numeric, reps integer, workout_day date)
language sql stable security definer set search_path = '' as $$
  with scores as (
    select n.username, log.completed_at,
      case when jsonb_typeof(v.item -> 'weight') = 'number' then (v.item ->> 'weight')::numeric end as weight,
      case when (v.item ->> 'reps') ~ '^[1-9][0-9]{0,2}$' then (v.item ->> 'reps')::integer end as reps
    from public.training_shares s
    join public.training_social_profiles viewer on viewer.user_id = auth.uid()
    join public.training_social_profiles author on author.user_id = s.user_id
    join public.training_usernames n on n.user_id = s.user_id
    join public.training_journals j on j.user_id = s.user_id
    cross join lateral public.training_finished_log(j.journal) log
    cross join lateral jsonb_array_elements(log.sets) v(item)
    where s.gym_records and s.gym_id = selected_gym and log.id = s.workout_id
      and log.completed_at <= now() and last_days in (0, 7, 30, 90)
      and (last_days = 0 or log.completed_at >= now() - make_interval(days => last_days))
      and v.item ->> 'seconds' is null and lower(btrim(v.item ->> 'exercise')) = any (
        case exercise
          when 'bench' then array['bænkpres','bench press','barbell bench press','barbell bench press - medium grip','bænkpres med stang','flat barbell bench press']
          when 'squat' then array['squat','barbell squat','back squat','barbell back squat','squat med stang']
          when 'deadlift' then array['dødløft','deadlift','barbell deadlift','dødløft med stang','conventional deadlift']
          else array[]::text[]
        end
      )
  ), best as (
    select distinct on (scores.username) * from scores
    where scores.weight > 0 and scores.weight <= 550 and scores.reps is not null
    order by scores.username, scores.weight desc, scores.reps desc, scores.completed_at
  )
  select best.username, best.weight, best.reps, timezone('Europe/Copenhagen', best.completed_at)::date
  from best order by best.weight desc, best.reps desc, best.completed_at, best.username limit 25;
$$;

revoke all on function public.training_finished_log(jsonb) from public, anon, authenticated;
revoke all on function public.training_social_status(boolean), public.training_friend_action(text, text),
  public.training_friends(), public.training_share_workout(text, text, boolean, boolean), public.training_my_shares(),
  public.training_friend_feed(), public.training_gym_records(text, text, integer) from public, anon, authenticated;
grant execute on function public.training_social_status(boolean), public.training_friend_action(text, text),
  public.training_friends(), public.training_share_workout(text, text, boolean, boolean), public.training_my_shares(),
  public.training_friend_feed(), public.training_gym_records(text, text, integer) to authenticated;

insert into public.training_gyms (id, name, address) values
  ('sats-adelgade', 'SATS Adelgade', 'Adelgade 5–7, København K'),
  ('sats-amager-strand', 'SATS Amager Strand', 'Amager Strandvej 108, København S'),
  ('sats-blox', 'SATS BLOX', 'Christians Brygge 25, København K'),
  ('sats-fields', 'SATS Field''s', 'Arne Jacobsens Allé 12, København S'),
  ('sats-fisketorvet', 'SATS Fisketorvet', 'Fisketorvet, København V'),
  ('sats-abc', 'SATS Frederiksberg ABC', 'Frederiksberg Allé 98, Frederiksberg'),
  ('sats-falkoner', 'SATS Falkoner', 'Falkoner Plads 1, Frederiksberg'),
  ('sats-nygardsvej', 'SATS Nygårdsvej', 'Nygårdsvej 5, København Ø'),
  ('sats-norrebro', 'SATS Nørrebro', 'Frederikssundsvej 5, København NV'),
  ('sats-parken', 'SATS Parken', 'Øster Allé 42, København Ø'),
  ('sats-sluseholmen', 'SATS Sluseholmen', 'Sluseholmen 15D, København SV'),
  ('sats-sydhavn', 'SATS Sydhavn', 'Scandiagade 15, København SV'),
  ('sats-valby', 'SATS Valby', 'Valby Torvegade 17, Valby'),
  ('sats-vesterport', 'SATS Vesterport', 'Ved Vesterport 1, København V'),
  ('fitnessx-amager', 'FitnessX Amager Strand', 'Amager Strandvej 112A, København S'),
  ('fitnessx-femoren', 'FitnessX Femøren', 'Engvej 163, København S'),
  ('fitnessx-lindgreens', 'FitnessX Lindgreens Allé', 'Lindgreens Allé 9, København S'),
  ('fitnessx-carlsberg', 'FitnessX Carlsberg Byen', 'Thorvald Bindesbølls Plads 1, København V'),
  ('fitnessx-hans-knudsens', 'FitnessX Hans Knudsens Plads', 'Lyngbyvej 62, København Ø'),
  ('loop-osterbro', 'LOOP Fitness Østerbro', 'Teglværksgade 37, København Ø'),
  ('loop-frederiksberg', 'LOOP Fitness Frederiksberg', 'Nordre Fasanvej 43, Frederiksberg'),
  ('loop-flintholm', 'LOOP Fitness Flintholm', 'Stig Lommers Plads 1, Frederiksberg'),
  ('loop-peter-bangs', 'LOOP Fitness Peter Bangs Vej', 'Peter Bangs Vej 39A, Frederiksberg'),
  ('loop-sydhavn', 'LOOP Fitness Sydhavns Plads', 'Sydhavns Plads, København SV'),
  ('loop-valby', 'LOOP Fitness Valby', 'Valby'),
  ('loop-strandlodsvej', 'LOOP Fitness Strandlodsvej', 'Strandlodsvej, København S'),
  ('loop-vanlose', 'LOOP Fitness Vanløse', 'Vanløse'),
  ('loop-bronshoj', 'LOOP Fitness Brønshøj', 'Brønshøj'),
  ('pure-gasvaerk', 'PureGym Gasværksvej', 'Gasværksvej 16, København V'),
  ('pure-englandsvej', 'PureGym Englandsvej', 'Englandsvej 28–30, København S'),
  ('pure-danneskiolds', 'PureGym Danneskiold-Samsøes Allé', 'Danneskiold-Samsøes Allé, København K'),
  ('pure-rued', 'PureGym Rued Langgaards Vej', 'Rued Langgaards Vej, København S'),
  ('pure-lyongade', 'PureGym Lyongade', 'Lyongade, København S'),
  ('pure-sundholmsvej', 'PureGym Sundholmsvej', 'Sundholmsvej, København S'),
  ('pure-emdrupvej', 'PureGym Emdrupvej', 'Emdrupvej, København NV'),
  ('pure-tomsgaardsvej', 'PureGym Tomsgårdsvej', 'Tomsgårdsvej, København NV'),
  ('pure-lygten', 'PureGym Lygten', 'Lygten, København NV'),
  ('pure-husum', 'PureGym Husum', 'Husum, Brønshøj'),
  ('pure-folke', 'PureGym Folke Bernadottes Allé', 'Folke Bernadottes Allé, København Ø'),
  ('pure-kobmagergade', 'PureGym Købmagergade', 'Købmagergade, København K'),
  ('pure-kodbyen', 'PureGym Kødbyen', 'Kødbyen, København V'),
  ('pure-farumgade', 'PureGym Farumgade', 'Farumgade, København N'),
  ('pure-esromgade', 'PureGym Esromgade', 'Esromgade, København N'),
  ('pure-jagtvej', 'PureGym Jagtvej', 'Jagtvej, København N'),
  ('pure-mjolnerparken', 'PureGym Mjølnerparken', 'Mjølnerparken, København N'),
  ('pure-ellebjergvej', 'PureGym Ellebjergvej', 'Ellebjergvej, Valby'),
  ('pure-vanlose-torv', 'PureGym Vanløse Torv', 'Vanløse Torv, Vanløse'),
  ('pure-skalbakken', 'PureGym Skalbakken', 'Skalbakken, Vanløse'),
  ('pure-orestad', 'PureGym Ørestad', 'Ørestad, København S'),
  ('pure-aarhusgade', 'PureGym Århusgade', 'Århusgade, København Ø'),
  ('pure-aebeloegade', 'PureGym Æbeløgade', 'Æbeløgade, København Ø'),
  ('pure-forum', 'PureGym Forum', 'Worsaaesvej, Frederiksberg'),
  ('pure-mariendalsvej', 'PureGym Mariendalsvej', 'Mariendalsvej, Frederiksberg'),
  ('pure-frederiksberg-svommehal', 'PureGym Frederiksberg Svømmehal', 'Helgesvej, Frederiksberg'),
  ('pure-richsvej', 'PureGym C.F. Richs Vej', 'C.F. Richs Vej, Frederiksberg'),
  ('vesterbronx', 'Vesterbronx Gym', 'Vesterbrogade 76, København V'),
  ('copenhagen-gym', 'Copenhagen Gym', 'Valby'),
  ('power-house', 'Power House København', 'København V'),
  ('dgi-byen', 'DGI Byen Træningshuset', 'København V'),
  ('butchers-kodbyen', 'Butcher''s Lab Kødbyen', 'Kødbyen, København V'),
  ('butchers-vanlose', 'Butcher''s Lab Vanløse', 'Vanløse'),
  ('fysisk-form-vesterbro', 'Fysisk Form Vesterbro', 'København V'),
  ('fysisk-form-amagerbro', 'Fysisk Form Amagerbro', 'København S'),
  ('fysisk-form-osterbro', 'Fysisk Form Østerbro', 'København Ø'),
  ('inzhape', 'InZhape', 'København NV'),
  ('la-fit', 'La Fit Fitnesscenter', 'København NV'),
  ('caliteket', 'Caliteket', 'København S'),
  ('cali-klubben', 'Cali Klubben', 'København S'),
  ('arca-hojen', 'ARCA Højen', 'Brønshøj'),
  ('raw-gym-finsensvej', 'Raw Gym Finsensvej', 'Finsensvej, Frederiksberg');

commit;
