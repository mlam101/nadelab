-- nadelab schema. Paste into Supabase → SQL Editor → Run. Safe to re-run.

create table if not exists public.matches (
  id           text primary key,              -- faceit-<id> | valve-<matchId> | local-<hash>
  source       text not null,                 -- faceit | valve | local
  map          text not null,
  rounds       int,
  parsed_at    timestamptz not null default now(),
  submitted_by uuid references auth.users on delete set null
);

create table if not exists public.nades (
  id        bigint generated always as identity primary key,
  match_id  text not null references public.matches(id) on delete cascade,
  map       text not null,
  type      text not null,                    -- flash | he | smoke | molotov
  source    text,
  side      text,                             -- T | CT
  steamid   text,
  name      text,
  round     int,
  t         real,                             -- seconds into the round
  from_x real, from_y real, from_z real,
  land_x real, land_y real, land_z real,
  path      jsonb,
  stats     jsonb
);
create index if not exists nades_map_type on public.nades (map, type);
create index if not exists nades_steamid on public.nades (steamid);

-- one row per signed-in user; the worker tracks their FACEIT matches
create table if not exists public.profiles (
  user_id         uuid primary key references auth.users on delete cascade default auth.uid(),
  faceit_nickname text,
  steamid         text,                       -- SteamID64; entered by the user or filled in from FACEIT
  track           boolean not null default true,
  updated_at      timestamptz not null default now()
);

-- one-off matches people ask to add
create table if not exists public.submissions (
  id         bigint generated always as identity primary key,
  user_id    uuid references auth.users on delete cascade default auth.uid(),
  kind       text not null check (kind in ('faceit_match', 'sharecode')),
  value      text not null,
  status     text not null default 'pending', -- pending | done | error
  error      text,
  match_id   text,
  created_at timestamptz not null default now(),
  unique (kind, value)
);

-- Valve auto-pull: the player's match-history auth code and where the walk last stopped
alter table public.profiles add column if not exists steam_auth_code text;
alter table public.profiles add column if not exists last_sharecode  text;
alter table public.profiles add column if not exists valve_error     text;
-- "import all": the oldest share code the player has; the worker walks forward from it once
alter table public.profiles add column if not exists valve_backfill_from text;

-- when the match was played (for date filters)
alter table public.matches add column if not exists played_at timestamptz;
alter table public.nades   add column if not exists played_at timestamptz;
create index if not exists nades_played_at on public.nades (played_at);
update public.matches set played_at = parsed_at where played_at is null;
update public.nades n set played_at = m.played_at from public.matches m where n.match_id = m.id and n.played_at is null;

-- where a submission came from: typed by the player, or queued by the history walk
alter table public.submissions add column if not exists source     text not null default 'manual';
alter table public.submissions add column if not exists updated_at timestamptz not null default now();

alter table public.matches     enable row level security;
alter table public.nades       enable row level security;
alter table public.profiles    enable row level security;
alter table public.submissions enable row level security;

-- anyone can browse utility; only the worker (service role, bypasses RLS) writes it
drop policy if exists "read matches" on public.matches;
create policy "read matches" on public.matches for select using (true);
drop policy if exists "read nades" on public.nades;
create policy "read nades" on public.nades for select using (true);

drop policy if exists "own profile read" on public.profiles;
create policy "own profile read" on public.profiles for select using (auth.uid() = user_id);
drop policy if exists "own profile insert" on public.profiles;
create policy "own profile insert" on public.profiles for insert with check (auth.uid() = user_id);
drop policy if exists "own profile update" on public.profiles;
create policy "own profile update" on public.profiles for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own submissions read" on public.submissions;
create policy "own submissions read" on public.submissions for select using (auth.uid() = user_id);
drop policy if exists "own submissions insert" on public.submissions;
create policy "own submissions insert" on public.submissions for insert with check (auth.uid() = user_id and status = 'pending');

-- uploaded .dem files: the browser gzips them and uploads in parts under demos/<user id>/;
-- the worker joins the parts, parses the demo, and deletes the files (keeps the 1 GB free tier clear)
alter table public.submissions drop constraint if exists submissions_kind_check;
alter table public.submissions add constraint submissions_kind_check check (kind in ('faceit_match', 'sharecode', 'upload'));
insert into storage.buckets (id, name, public, file_size_limit)
  values ('demos', 'demos', false, 50000000)
  on conflict (id) do update set public = false, file_size_limit = 50000000;
drop policy if exists "upload own demos" on storage.objects;
create policy "upload own demos" on storage.objects for insert to authenticated
  with check (bucket_id = 'demos' and (storage.foldername(name))[1] = auth.uid()::text);

-- Private bot settings (the Steam bot's refresh token). RLS on and no policies, so only the
-- service role (worker, edge functions) can touch it; the site never sees the token.
create table if not exists public.bot_secrets (
  name       text primary key,
  value      text not null,
  meta       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.bot_secrets enable row level security;
revoke all on public.bot_secrets from anon, authenticated;

-- map list with counts for the viewer header
create or replace view public.map_counts with (security_invoker = true) as
  select map, count(*)::int as matches, coalesce(sum(n.c), 0)::int as nades
  from public.matches m
  left join lateral (select count(*) as c from public.nades where match_id = m.id) n on true
  group by map;

-- Newer Supabase projects don't grant table access to the API roles automatically
grant usage on schema public to anon, authenticated, service_role;
grant select on public.matches, public.nades, public.map_counts to anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert on public.submissions to authenticated;
grant all on all tables in schema public to service_role;
revoke all on public.bot_secrets from anon, authenticated;
grant usage, select on all sequences in schema public to authenticated, service_role;
