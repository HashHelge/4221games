-- 4221-Games · Supabase-Setup (Online-Schach mit Uhr + Chat, Online-Imposter)
-- In Supabase: SQL Editor → New query → alles einfügen → Run
-- Das Skript kann gefahrlos mehrfach ausgeführt werden. Es löscht keine Spieldaten.

-- ───────── Schach ─────────
create table if not exists public.chess_games (
  id          text primary key,                 -- 5-stelliger Spielcode
  white       text,                             -- Browser-ID Spieler Weiß
  black       text,                             -- Browser-ID Spieler Schwarz
  fen         text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  pgn         text not null default '',
  result      text,                             -- '1-0' | '0-1' | '½-½'
  reason      text,                             -- Schachmatt, Aufgabe, Patt …
  rematch     text,                             -- Code des Revanche-Spiels
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Erweiterungen für Uhr, Namen und Chat (für bestehende Datenbanken)
alter table public.chess_games add column if not exists white_name   text;
alter table public.chess_games add column if not exists black_name   text;
alter table public.chess_games add column if not exists tc_base      integer;   -- Sekunden, leer = Arbeitsmodus
alter table public.chess_games add column if not exists tc_inc       integer not null default 0;
alter table public.chess_games add column if not exists white_ms     integer;   -- Restzeit Weiß beim letzten Zug
alter table public.chess_games add column if not exists black_ms     integer;
alter table public.chess_games add column if not exists last_move_at timestamptz not null default now();

-- Zeitpunkt des letzten Zuges setzt der Server (verhindert Uhren-Tricks und Zeitzonen-Probleme)
create or replace function public.chess_touch() returns trigger language plpgsql as $$
begin
  if new.pgn is distinct from old.pgn then
    new.last_move_at := now();
  end if;
  return new;
end $$;
drop trigger if exists chess_touch on public.chess_games;
create trigger chess_touch before update on public.chess_games
  for each row execute function public.chess_touch();

create table if not exists public.chess_chat (
  id          uuid primary key default gen_random_uuid(),
  game_id     text not null references public.chess_games(id) on delete cascade,
  sender      text not null,
  name        text,
  body        text not null check (char_length(body) between 1 and 300),
  created_at  timestamptz not null default now()
);
create index if not exists chess_chat_game on public.chess_chat (game_id, created_at);

-- ───────── Imposter ─────────
create table if not exists public.imposter_rooms (
  id          text primary key,                 -- 5-stelliger Raumcode
  host        text not null,                    -- Browser-ID des Hosts
  phase       text not null default 'lobby',    -- lobby | playing | voting | result
  settings    jsonb not null default '{}',
  round       jsonb,                            -- aktuelle Runde (Wort, Rollen, Ergebnis)
  score       jsonb not null default '{"civ":0,"imp":0}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.imposter_players (
  room_id     text not null references public.imposter_rooms(id) on delete cascade,
  client_id   text not null,
  name        text not null,
  vote        text,                             -- client_id der verdächtigten Person
  joined_at   timestamptz not null default now(),
  primary key (room_id, client_id)
);

-- ───────── Zugriff (ohne Login, für alle mit Link) ─────────
-- Neuere Supabase-Projekte geben neue Tabellen nicht mehr automatisch frei.
-- Diese Zeilen erlauben der Website den Zugriff.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.chess_games      to anon, authenticated;
grant select, insert, update, delete on public.chess_chat       to anon, authenticated;
grant select, insert, update, delete on public.imposter_rooms   to anon, authenticated;
grant select, insert, update, delete on public.imposter_players to anon, authenticated;

alter table public.chess_games      enable row level security;
alter table public.chess_chat       enable row level security;
alter table public.imposter_rooms   enable row level security;
alter table public.imposter_players enable row level security;

do $$
declare t text;
begin
  foreach t in array array['chess_games', 'chess_chat', 'imposter_rooms', 'imposter_players'] loop
    execute format('drop policy if exists "open read"   on public.%I', t);
    execute format('drop policy if exists "open insert" on public.%I', t);
    execute format('drop policy if exists "open update" on public.%I', t);
    execute format('drop policy if exists "open delete" on public.%I', t);
    execute format('create policy "open read"   on public.%I for select to anon, authenticated using (true)', t);
    execute format('create policy "open insert" on public.%I for insert to anon, authenticated with check (true)', t);
    execute format('create policy "open update" on public.%I for update to anon, authenticated using (true) with check (true)', t);
    execute format('create policy "open delete" on public.%I for delete to anon, authenticated using (true)', t);
    -- Live-Updates aktivieren
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- Alte Policies aus der ersten Version entfernen (falls vorhanden)
drop policy if exists "chess read"   on public.chess_games;
drop policy if exists "chess insert" on public.chess_games;
drop policy if exists "chess update" on public.chess_games;

-- Optional: alte Spiele/Räume aufräumen – bei Bedarf manuell ausführen
-- delete from public.chess_games    where updated_at < now() - interval '7 days';
-- delete from public.imposter_rooms where updated_at < now() - interval '2 days';

-- ═════════════════════════════════════════════════════════════
--  Profile + Blackjack
-- ═════════════════════════════════════════════════════════════

-- Aktueller 12-Stunden-Zeitraum (deutsche Zeit): z. B. 2026-12-11-1 (0–12 Uhr) oder -2 (12–24 Uhr)
create or replace function public.bj_period() returns text language sql stable as $$
  select to_char(now() at time zone 'Europe/Berlin', 'YYYY-MM-DD') ||
         case when extract(hour from now() at time zone 'Europe/Berlin') >= 12 then '-2' else '-1' end
$$;

create table if not exists public.profiles (
  id          text primary key,                       -- Browser-ID
  name        text not null,
  flair       text,                                   -- Emoji
  avatar      text,                                   -- kleines Profilbild (data:image/jpeg;base64,…)
  balance     integer not null default 1000,          -- Startguthaben 1000 €
  last_claim  text not null default public.bj_period(),
  trash_day   date,
  trash_count integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.bj_seats (
  seat      smallint primary key check (seat between 0 and 4),
  pid       text not null unique,
  sat_at    timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

create table if not exists public.bj_state (
  id         text primary key,
  host       text,
  version    integer not null default 0,
  state      jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
insert into public.bj_state (id) values ('main') on conflict do nothing;

create table if not exists public.bj_actions (
  id         uuid primary key default gen_random_uuid(),
  round      bigint not null,
  pid        text not null,
  seat       smallint not null,
  type       text not null,
  amount     integer,
  created_at timestamptz not null default now()
);
create index if not exists bj_actions_round on public.bj_actions (round, created_at);

create table if not exists public.bj_payouts (
  round bigint not null,
  pid   text not null,
  delta integer not null,
  primary key (round, pid)
);

-- Zeitstempel setzt der Server
create or replace function public.bj_touch() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'bj_seats' then new.last_seen := now(); else new.updated_at := now(); end if;
  return new;
end $$;
drop trigger if exists bj_touch on public.bj_seats;
create trigger bj_touch before update on public.bj_seats for each row execute function public.bj_touch();
drop trigger if exists bj_touch on public.bj_state;
create trigger bj_touch before update on public.bj_state for each row execute function public.bj_touch();
drop trigger if exists bj_touch on public.profiles;
create trigger bj_touch before update on public.profiles for each row execute function public.bj_touch();

-- Serverzeit (für synchrone Countdowns)
create or replace function public.bj_now() returns double precision language sql stable as $$
  select extract(epoch from now()) * 1000
$$;

-- Dealer-Rolle übernehmen, wenn der bisherige Dealer weg ist
create or replace function public.bj_takeover(p_id text) returns public.bj_state language plpgsql as $$
declare r public.bj_state;
begin
  update public.bj_state set host = p_id, version = version + 1
   where id = 'main'
     and exists (select 1 from public.bj_seats where pid = p_id)
     and (host is null or host = p_id
          or not exists (select 1 from public.bj_seats s where s.pid = bj_state.host)
          or updated_at < now() - interval '10 seconds')
  returning * into r;
  if r.id is null then select * into r from public.bj_state where id = 'main'; end if;
  return r;
end $$;

-- 1000 € abholen: einmal pro 12-Stunden-Zeitraum (0 und 12 Uhr), nicht ansammelbar
create or replace function public.bj_claim(p_id text) returns jsonb language plpgsql as $$
declare per text := public.bj_period(); b integer;
begin
  update public.profiles set balance = balance + 1000, last_claim = per
   where id = p_id and last_claim is distinct from per
  returning balance into b;
  if b is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'balance', b);
end $$;

-- Mülleimer: unter 10 € gibt's 10 €, höchstens 2-mal pro Tag
create or replace function public.bj_trash(p_id text) returns jsonb language plpgsql as $$
declare today date := (now() at time zone 'Europe/Berlin')::date; p public.profiles; b integer;
begin
  select * into p from public.profiles where id = p_id for update;
  if p.id is null then return jsonb_build_object('ok', false, 'why', 'profile'); end if;
  if p.balance >= 10 then return jsonb_build_object('ok', false, 'why', 'rich'); end if;
  if p.trash_day = today and p.trash_count >= 2 then return jsonb_build_object('ok', false, 'why', 'limit'); end if;
  update public.profiles
     set balance = balance + 10,
         trash_count = case when trash_day = today then trash_count + 1 else 1 end,
         trash_day = today
   where id = p_id returning balance into b;
  return jsonb_build_object('ok', true, 'balance', b);
end $$;

-- Auszahlung einer Runde: jede Runde und Person nur einmal
create or replace function public.bj_settle(p_round bigint, p_deltas jsonb) returns void language plpgsql as $$
declare r record;
begin
  for r in select key, value::int as delta from jsonb_each_text(p_deltas) loop
    insert into public.bj_payouts (round, pid, delta) values (p_round, r.key, r.delta) on conflict do nothing;
    if found then
      update public.profiles set balance = greatest(0, balance + r.delta) where id = r.key;
    end if;
  end loop;
end $$;

grant select, insert, update, delete on public.profiles, public.bj_seats, public.bj_state, public.bj_actions, public.bj_payouts to anon, authenticated;
grant execute on function public.bj_period(), public.bj_now(), public.bj_takeover(text), public.bj_claim(text), public.bj_trash(text), public.bj_settle(bigint, jsonb) to anon, authenticated;

alter table public.profiles   enable row level security;
alter table public.bj_seats   enable row level security;
alter table public.bj_state   enable row level security;
alter table public.bj_actions enable row level security;
alter table public.bj_payouts enable row level security;

do $$
declare t text;
begin
  foreach t in array array['profiles', 'bj_seats', 'bj_state', 'bj_actions', 'bj_payouts'] loop
    execute format('drop policy if exists "open read"   on public.%I', t);
    execute format('drop policy if exists "open insert" on public.%I', t);
    execute format('drop policy if exists "open update" on public.%I', t);
    execute format('drop policy if exists "open delete" on public.%I', t);
    execute format('create policy "open read"   on public.%I for select to anon, authenticated using (true)', t);
    execute format('create policy "open insert" on public.%I for insert to anon, authenticated with check (true)', t);
    execute format('create policy "open update" on public.%I for update to anon, authenticated using (true) with check (true)', t);
    execute format('create policy "open delete" on public.%I for delete to anon, authenticated using (true)', t);
    if t <> 'bj_payouts' then
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null;
      end;
    end if;
  end loop;
end $$;

-- Optional: alte Blackjack-Aktionen aufräumen
-- delete from public.bj_actions where created_at < now() - interval '1 day';
