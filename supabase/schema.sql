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

-- ═════════════════════════════════════════════════════════════
--  Trinkgeld, Poker, Admin
-- ═════════════════════════════════════════════════════════════

-- Trinkgeld für den Croupier: 50 €, nur wenn genug Geld da ist
create or replace function public.casino_tip(p_id text) returns jsonb language plpgsql as $$
declare b integer;
begin
  update public.profiles set balance = balance - 50 where id = p_id and balance >= 50 returning balance into b;
  if b is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'balance', b);
end $$;

-- Poker-Tisch (6 Plätze)
create table if not exists public.pk_seats (
  seat      smallint primary key check (seat between 0 and 5),
  pid       text not null unique,
  sat_at    timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create table if not exists public.pk_state (
  id         text primary key,
  host       text,
  version    integer not null default 0,
  state      jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
insert into public.pk_state (id) values ('main') on conflict do nothing;
create table if not exists public.pk_actions (
  id         uuid primary key default gen_random_uuid(),
  round      bigint not null,
  pid        text not null,
  seat       smallint not null,
  type       text not null,
  amount     integer,
  created_at timestamptz not null default now()
);
create index if not exists pk_actions_round on public.pk_actions (round, created_at);

-- Zeitstempel (gilt jetzt für Blackjack und Poker)
create or replace function public.bj_touch() returns trigger language plpgsql as $$
begin
  if tg_table_name in ('bj_seats', 'pk_seats') then new.last_seen := now(); else new.updated_at := now(); end if;
  return new;
end $$;
drop trigger if exists bj_touch on public.pk_seats;
create trigger bj_touch before update on public.pk_seats for each row execute function public.bj_touch();
drop trigger if exists bj_touch on public.pk_state;
create trigger bj_touch before update on public.pk_state for each row execute function public.bj_touch();

create or replace function public.pk_takeover(p_id text) returns public.pk_state language plpgsql as $$
declare r public.pk_state;
begin
  update public.pk_state set host = p_id, version = version + 1
   where id = 'main'
     and exists (select 1 from public.pk_seats where pid = p_id)
     and (host is null or host = p_id
          or not exists (select 1 from public.pk_seats s where s.pid = pk_state.host)
          or updated_at < now() - interval '10 seconds')
  returning * into r;
  if r.id is null then select * into r from public.pk_state where id = 'main'; end if;
  return r;
end $$;

grant select, insert, update, delete on public.pk_seats, public.pk_state, public.pk_actions to anon, authenticated;
grant execute on function public.casino_tip(text), public.pk_takeover(text) to anon, authenticated;
alter table public.pk_seats   enable row level security;
alter table public.pk_state   enable row level security;
alter table public.pk_actions enable row level security;
do $$
declare t text;
begin
  foreach t in array array['pk_seats', 'pk_state', 'pk_actions'] loop
    execute format('drop policy if exists "open read"   on public.%I', t);
    execute format('drop policy if exists "open insert" on public.%I', t);
    execute format('drop policy if exists "open update" on public.%I', t);
    execute format('drop policy if exists "open delete" on public.%I', t);
    execute format('create policy "open read"   on public.%I for select to anon, authenticated using (true)', t);
    execute format('create policy "open insert" on public.%I for insert to anon, authenticated with check (true)', t);
    execute format('create policy "open update" on public.%I for update to anon, authenticated using (true) with check (true)', t);
    execute format('create policy "open delete" on public.%I for delete to anon, authenticated using (true)', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ───────── Admin ─────────
-- Die PIN steht NICHT in dieser Datei (sie liegt öffentlich auf GitHub).
-- Setze sie einmalig separat im SQL Editor:
--   insert into public.app_admin (id, pin) values (1, 'DEINE-PIN') on conflict (id) do update set pin = excluded.pin;
create table if not exists public.app_admin (
  id  integer primary key default 1 check (id = 1),
  pin text not null check (char_length(pin) >= 4)
);
alter table public.app_admin enable row level security;   -- keine Regeln = von außen nicht lesbar
revoke all on public.app_admin from anon, authenticated;

create or replace function public.admin_ok(p_pin text) returns boolean
language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.app_admin where id = 1 and pin = p_pin)
$$;

create or replace function public.admin_login(p_pin text) returns boolean
language sql security definer set search_path = public stable as $$
  select public.admin_ok(p_pin)
$$;

create or replace function public.admin_rename(p_pin text, p_id text, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  if char_length(trim(p_name)) = 0 then raise exception 'Name fehlt'; end if;
  update public.profiles set name = left(trim(p_name), 20) where id = p_id;
end $$;

create or replace function public.admin_set_balance(p_pin text, p_id text, p_balance integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  update public.profiles set balance = greatest(0, p_balance) where id = p_id;
end $$;

create or replace function public.admin_delete(p_pin text, p_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  delete from public.bj_seats where pid = p_id;
  delete from public.pk_seats where pid = p_id;
  delete from public.profiles where id = p_id;
end $$;

revoke execute on function public.admin_ok(text) from anon, authenticated, public;
grant execute on function public.admin_login(text), public.admin_rename(text, text, text),
  public.admin_set_balance(text, text, integer), public.admin_delete(text, text) to anon, authenticated;

-- ═════════════════════════════════════════════════════════════
--  Roulette & Crash (gemeinsame Tische ohne feste Plätze)
-- ═════════════════════════════════════════════════════════════
create table if not exists public.casino_state (
  id         text primary key,                 -- 'roulette' | 'crash'
  host       text,
  version    integer not null default 0,
  state      jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
insert into public.casino_state (id) values ('roulette'), ('crash') on conflict do nothing;

create table if not exists public.casino_present (
  game      text not null,
  pid       text not null,
  last_seen timestamptz not null default now(),
  primary key (game, pid)
);

create table if not exists public.casino_actions (
  id         uuid primary key default gen_random_uuid(),
  game       text not null,
  round      bigint not null,
  pid        text not null,
  type       text not null,
  amount     integer,
  data       jsonb,
  created_at timestamptz not null default now()   -- Serverzeit: wichtig fürs Auszahlen bei Crash
);
create index if not exists casino_actions_round on public.casino_actions (game, round, created_at);

create or replace function public.bj_touch() returns trigger language plpgsql as $$
begin
  if tg_table_name in ('bj_seats', 'pk_seats', 'casino_present') then new.last_seen := now(); else new.updated_at := now(); end if;
  return new;
end $$;
drop trigger if exists bj_touch on public.casino_state;
create trigger bj_touch before update on public.casino_state for each row execute function public.bj_touch();
drop trigger if exists bj_touch on public.casino_present;
create trigger bj_touch before update on public.casino_present for each row execute function public.bj_touch();

create or replace function public.casino_takeover(p_game text, p_id text) returns public.casino_state language plpgsql as $$
declare r public.casino_state;
begin
  update public.casino_state set host = p_id, version = version + 1
   where id = p_game
     and exists (select 1 from public.casino_present where game = p_game and pid = p_id and last_seen > now() - interval '30 seconds')
     and (host is null or host = p_id
          or not exists (select 1 from public.casino_present cp where cp.game = p_game and cp.pid = casino_state.host and cp.last_seen > now() - interval '30 seconds')
          or updated_at < now() - interval '10 seconds')
  returning * into r;
  if r.id is null then select * into r from public.casino_state where id = p_game; end if;
  return r;
end $$;

grant select, insert, update, delete on public.casino_state, public.casino_present, public.casino_actions to anon, authenticated;
grant execute on function public.casino_takeover(text, text) to anon, authenticated;
alter table public.casino_state   enable row level security;
alter table public.casino_present enable row level security;
alter table public.casino_actions enable row level security;
do $$
declare t text;
begin
  foreach t in array array['casino_state', 'casino_present', 'casino_actions'] loop
    execute format('drop policy if exists "open read"   on public.%I', t);
    execute format('drop policy if exists "open insert" on public.%I', t);
    execute format('drop policy if exists "open update" on public.%I', t);
    execute format('drop policy if exists "open delete" on public.%I', t);
    execute format('create policy "open read"   on public.%I for select to anon, authenticated using (true)', t);
    execute format('create policy "open insert" on public.%I for insert to anon, authenticated with check (true)', t);
    execute format('create policy "open update" on public.%I for update to anon, authenticated using (true) with check (true)', t);
    execute format('create policy "open delete" on public.%I for delete to anon, authenticated using (true)', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- Gelöschte Konten auch aus Roulette/Crash entfernen
create or replace function public.admin_delete(p_pin text, p_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  delete from public.bj_seats where pid = p_id;
  delete from public.pk_seats where pid = p_id;
  delete from public.casino_present where pid = p_id;
  delete from public.profiles where id = p_id;
end $$;

-- ═════════════════════════════════════════════════════════════
--  Plinko, Zweier-Spiele (Vier gewinnt, Schiffe versenken), Belohnungen
-- ═════════════════════════════════════════════════════════════

-- Plinko: 16 Reihen, Zufall und Auszahlung auf dem Server
create or replace function public.plinko_drop(p_id text, p_bet integer, p_count integer) returns jsonb language plpgsql as $$
declare
  mults numeric[] := array[16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1, 0.5, 1, 1.1, 1.2, 1.4, 1.4, 2, 9, 16];
  bal integer; total integer := 0; i integer; r integer; k integer; path text; pay integer; balls jsonb := '[]'::jsonb;
begin
  if p_bet not in (10, 50, 100, 200, 500, 1000) or p_count < 1 or p_count > 10 then
    return jsonb_build_object('ok', false, 'why', 'input');
  end if;
  select balance into bal from public.profiles where id = p_id for update;
  if bal is null then return jsonb_build_object('ok', false, 'why', 'profile'); end if;
  if bal < p_bet * p_count then return jsonb_build_object('ok', false, 'why', 'money'); end if;
  for i in 1..p_count loop
    path := ''; k := 0;
    for r in 1..16 loop
      if random() < 0.5 then path := path || 'L'; else path := path || 'R'; k := k + 1; end if;
    end loop;
    pay := floor(p_bet * mults[k + 1])::int;
    total := total + pay;
    balls := balls || jsonb_build_object('path', path, 'bucket', k, 'mult', mults[k + 1], 'payout', pay);
  end loop;
  update public.profiles set balance = balance - p_bet * p_count + total where id = p_id returning balance into bal;
  return jsonb_build_object('ok', true, 'balance', bal, 'balls', balls);
end $$;

-- Zweier-Spiele: Vier gewinnt ('c4') und Schiffe versenken ('bs')
create table if not exists public.duel_games (
  id         text primary key,
  game       text not null,
  p1         text,
  p2         text,
  p1_name    text,
  p2_name    text,
  state      jsonb not null default '{}',
  version    integer not null default 0,
  finished   boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists duel_games_open on public.duel_games (game, finished, created_at);
drop trigger if exists bj_touch on public.duel_games;
create trigger bj_touch before update on public.duel_games for each row execute function public.bj_touch();

-- Belohnungen: Sieg 250 €, Niederlage 100 €, Remis 175 €; pro Spiel und Person nur einmal; Tageslimit
create table if not exists public.game_rewards (
  ref        text not null,
  pid        text not null,
  game       text not null,
  amount     integer not null,
  day        date not null,
  created_at timestamptz not null default now(),
  primary key (ref, pid)
);

create or replace function public.game_reward(p_id text, p_game text, p_ref text, p_result text) returns jsonb language plpgsql as $$
declare
  amt integer := case p_result when 'win' then 250 when 'lose' then 100 when 'draw' then 175 else 0 end;
  today date := (now() at time zone 'Europe/Berlin')::date;
  lim integer := case p_game when 'imposter' then 20 else 10 end;
  used integer; b integer;
begin
  if amt = 0 or p_game not in ('schach', 'c4', 'bs', 'imposter') then return jsonb_build_object('ok', false, 'why', 'input'); end if;
  if not exists (select 1 from public.profiles where id = p_id) then return jsonb_build_object('ok', false, 'why', 'profile'); end if;
  select count(*) into used from public.game_rewards where pid = p_id and game = p_game and day = today;
  if used >= lim then return jsonb_build_object('ok', false, 'why', 'limit', 'limit', lim); end if;
  insert into public.game_rewards (ref, pid, game, amount, day) values (p_ref, p_id, p_game, amt, today) on conflict do nothing;
  if not found then return jsonb_build_object('ok', false, 'why', 'done'); end if;
  update public.profiles set balance = balance + amt where id = p_id returning balance into b;
  return jsonb_build_object('ok', true, 'amount', amt, 'balance', b, 'left', lim - used - 1);
end $$;

grant select, insert, update, delete on public.duel_games to anon, authenticated;
grant select on public.game_rewards to anon, authenticated;
grant execute on function public.plinko_drop(text, integer, integer), public.game_reward(text, text, text, text) to anon, authenticated;
alter table public.duel_games   enable row level security;
alter table public.game_rewards enable row level security;
drop policy if exists "open read" on public.game_rewards;
create policy "open read" on public.game_rewards for select to anon, authenticated using (true);
do $$
declare t text := 'duel_games';
begin
  execute format('drop policy if exists "open read"   on public.%I', t);
  execute format('drop policy if exists "open insert" on public.%I', t);
  execute format('drop policy if exists "open update" on public.%I', t);
  execute format('drop policy if exists "open delete" on public.%I', t);
  execute format('create policy "open read"   on public.%I for select to anon, authenticated using (true)', t);
  execute format('create policy "open insert" on public.%I for insert to anon, authenticated with check (true)', t);
  execute format('create policy "open update" on public.%I for update to anon, authenticated using (true) with check (true)', t);
  execute format('create policy "open delete" on public.%I for delete to anon, authenticated using (true)', t);
  begin
    execute format('alter publication supabase_realtime add table public.%I', t);
  exception when duplicate_object then null;
  end;
end $$;

-- Optional: alte Zweier-Spiele aufräumen
-- delete from public.duel_games where updated_at < now() - interval '7 days';
