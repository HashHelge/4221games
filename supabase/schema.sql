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

create or replace function public.game_reward(p_id text, p_game text, p_ref text, p_result text) returns jsonb language plpgsql security definer set search_path = public as $$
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

-- Auszahlung für alle Spieler einer Runde (jeder Browser darf sie anstoßen, gebucht wird pro Person nur einmal).
-- p_players: [{"pid": "...", "name": "Anna", "result": "win"|"lose"|"draw"}]
-- Wer noch kein Konto hat, bekommt eins (1.000 € Startguthaben) – so kommt das Geld immer an.
create or replace function public.game_payout(p_game text, p_ref text, p_players jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Europe/Berlin')::date;
  lim integer := case p_game when 'imposter' then 20 else 10 end;
  p jsonb; v_pid text; v_res text; amt integer; used integer; prev integer; why text; created boolean;
  out jsonb := '[]'::jsonb;
begin
  if p_game not in ('schach', 'c4', 'bs', 'imposter') or p_ref is null or length(p_ref) > 80
     or jsonb_typeof(p_players) <> 'array' or jsonb_array_length(p_players) > 16 then
    return jsonb_build_object('ok', false, 'why', 'input');
  end if;
  for p in select value from jsonb_array_elements(p_players) loop
    v_pid := p->>'pid'; v_res := p->>'result';
    amt := case v_res when 'win' then 250 when 'lose' then 100 when 'draw' then 175 else 0 end;
    if v_pid is null or amt = 0 then continue; end if;
    created := false;
    select r.amount into prev from public.game_rewards r where r.ref = p_ref and r.pid = v_pid;
    if found then
      why := 'paid'; amt := prev;
    else
      insert into public.profiles (id, name) values (v_pid, left(coalesce(nullif(trim(p->>'name'), ''), 'Spieler'), 24))
        on conflict (id) do nothing;
      created := found;
      select count(*) into used from public.game_rewards r where r.pid = v_pid and r.game = p_game and r.day = today;
      if used >= lim then
        why := 'limit'; amt := 0;
      else
        insert into public.game_rewards (ref, pid, game, amount, day) values (p_ref, v_pid, p_game, amt, today) on conflict do nothing;
        if found then
          update public.profiles set balance = balance + amt where id = v_pid;
        else
          select r.amount into amt from public.game_rewards r where r.ref = p_ref and r.pid = v_pid;
        end if;
        why := 'paid';
      end if;
    end if;
    out := out || jsonb_build_object('pid', v_pid, 'name', p->>'name', 'result', v_res, 'amount', amt, 'why', why, 'new', created);
  end loop;
  return jsonb_build_object('ok', true, 'limit', lim, 'players', out);
end $$;
grant execute on function public.game_payout(text, text, jsonb) to anon, authenticated;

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

-- ═════════════════════════════════════════════════════════════
-- Absicherung (Stufe 1, Dezember 2026)
-- • Kontostände lassen sich aus dem Browser nicht mehr direkt ändern,
--   nur noch über die Funktionen hier (Gratis-1000, Mülleimer, Casino-Abrechnung, Plinko, Belohnungen, Admin).
-- • Die Casino-Abrechnung prüft Obergrenzen passend zu den Einsätzen.
-- • Jede Kontoänderung landet im Protokoll public.balance_log (lesbar im Admin-Tool).
-- Muss am Ende der Datei stehen, damit es die offenen Rechte von oben wieder einschränkt.
-- ═════════════════════════════════════════════════════════════

-- 1) Profile: Browser darf nur Name, Emoji und Bild setzen; löschen nur über das Admin-Tool
revoke insert, update, delete on public.profiles from anon, authenticated;
grant insert (id, name, flair, avatar) on public.profiles to anon, authenticated;
grant update (name, flair, avatar)     on public.profiles to anon, authenticated;
revoke insert, update, delete on public.bj_payouts from anon, authenticated;

-- 2) Protokoll
create table if not exists public.balance_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  pid         text not null,
  name        text,
  old_balance bigint,
  new_balance bigint,
  delta       bigint,
  via         text
);
create index if not exists balance_log_pid on public.balance_log (pid, at desc);
create index if not exists balance_log_at  on public.balance_log (at desc);
alter table public.balance_log enable row level security;   -- keine Policy: nur Admin-Funktion liest
revoke all on public.balance_log from anon, authenticated;

create or replace function public.balance_via() returns text language sql stable as $$
  select coalesce(
    nullif(current_setting('app.via', true), ''),
    case regexp_replace(coalesce(current_setting('request.path', true), ''), '^.*/', '')
      when 'bj_claim'          then 'Gratis-1000'
      when 'bj_trash'          then 'Mülleimer'
      when 'casino_tip'        then 'Trinkgeld'
      when 'plinko_drop'       then 'Plinko'
      when 'game_payout'       then 'Spiele-Belohnung'
      when 'game_reward'       then 'Spiele-Belohnung'
      when 'admin_set_balance' then 'Admin'
      when 'profiles'          then 'Neues Konto'
      when ''                  then 'Supabase-Dashboard / SQL'
      else regexp_replace(current_setting('request.path', true), '^.*/', '')
    end)
$$;

create or replace function public.balance_log_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.balance_log (pid, name, old_balance, new_balance, delta, via)
    values (new.id, new.name, null, new.balance, new.balance, 'Neues Konto');
  elsif new.balance is distinct from old.balance then
    insert into public.balance_log (pid, name, old_balance, new_balance, delta, via)
    values (new.id, new.name, old.balance, new.balance, new.balance::bigint - old.balance, public.balance_via());
  end if;
  return null;
end $$;
drop trigger if exists profiles_balance_log on public.profiles;
create trigger profiles_balance_log after insert or update of balance on public.profiles
  for each row execute function public.balance_log_trg();

-- 3) Casino-Abrechnung mit Plausibilitätsprüfung
--    Rundennummern: Blackjack = Zeit in ms, sonst ms*10 + Spiel (1/2 Poker, 3 Roulette, 4 Crash)
create or replace function public.bj_settle(p_round bigint, p_deltas jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_game text; ms bigint; r record; bets bigint; bal integer; lo bigint; hi bigint; d bigint;
  pos bigint := 0; neg bigint := 0;
begin
  v_game := case when p_round < 10000000000000 then 'Blackjack'
               when p_round % 10 in (1, 2) then 'Poker'
               when p_round % 10 = 3 then 'Roulette'
               when p_round % 10 = 4 then 'Crash' end;
  ms := case when v_game = 'Blackjack' then p_round else p_round / 10 end;
  if v_game is null or jsonb_typeof(p_deltas) <> 'object'
     or ms < extract(epoch from now() - interval '3 hours') * 1000
     or ms > extract(epoch from now() + interval '5 minutes') * 1000 then
    return;   -- unbekannte, uralte oder zukünftige Runde: nichts buchen
  end if;
  perform set_config('app.via', v_game, true);

  if v_game = 'Poker' then
    -- Poker ist ein Nullsummenspiel: niemand gewinnt mehr, als andere verlieren
    for r in select key, value::bigint as delta from jsonb_each_text(p_deltas) loop
      if not exists (select 1 from public.profiles where id = r.key) then continue; end if;
      if r.delta > 0 then pos := pos + r.delta; else neg := neg - r.delta; end if;
    end loop;
    if pos > neg then return; end if;
  end if;

  for r in select key, value::bigint as delta from jsonb_each_text(p_deltas) loop
    d := r.delta;
    if not exists (select 1 from public.profiles where id = r.key) then continue; end if;
    if v_game <> 'Poker' then
      select balance into bal from public.profiles where id = r.key;
      if bal is null then continue; end if;
      if v_game = 'Blackjack' then          -- Einsatz pro Platz; Split + Verdoppeln: höchstens 8-fach
        select coalesce(sum(m), 0) into bets from (select max(amount) m from public.bj_actions
          where round = p_round and pid = r.key and type = 'bet' group by seat) x;
        lo := -8; hi := 8;
      elsif v_game = 'Roulette' then        -- Chips werden addiert; Plein zahlt 35:1
        select coalesce(sum(amount), 0) into bets from public.casino_actions
          where casino_actions.game = 'roulette' and round = p_round and pid = r.key and type = 'bet';
        lo := -1; hi := 35;
      else                                -- Crash: letzter Einsatz zählt, höchstens 500x
        select coalesce(max(amount), 0) into bets from public.casino_actions
          where casino_actions.game = 'crash' and round = p_round and pid = r.key and type = 'bet';
        lo := -1; hi := 499;
      end if;
      bets := least(bets, greatest(bal, 0));
      d := greatest(lo * bets, least(hi * bets, d));
    end if;
    insert into public.bj_payouts (round, pid, delta) values (p_round, r.key, d) on conflict do nothing;
    if found then
      update public.profiles set balance = greatest(0, least(2000000000, balance::bigint + d))::integer where id = r.key;
    end if;
  end loop;
end $$;
grant execute on function public.bj_settle(bigint, jsonb) to anon, authenticated;

-- 4) Alle Funktionen, die Geld bewegen, laufen mit den Rechten der Datenbank
alter function public.bj_claim(text)                   security definer set search_path = public;
alter function public.bj_trash(text)                   security definer set search_path = public;
alter function public.casino_tip(text)                 security definer set search_path = public;
alter function public.plinko_drop(text, integer, integer) security definer set search_path = public;

-- Admin-Änderungen im Protokoll eindeutig als „Admin“ markieren
create or replace function public.admin_set_balance(p_pin text, p_id text, p_balance integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  perform set_config('app.via', 'Admin', true);
  update public.profiles set balance = greatest(0, p_balance) where id = p_id;
end $$;

-- 5) Protokoll fürs Admin-Tool
create or replace function public.admin_log(p_pin text, p_pid text default null, p_limit integer default 300)
returns setof public.balance_log
language plpgsql security definer set search_path = public stable as $$
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  return query select * from public.balance_log
    where p_pid is null or pid = p_pid
    order by at desc, id desc limit least(greatest(p_limit, 1), 2000);
end $$;
grant execute on function public.admin_log(text, text, integer) to anon, authenticated;

-- ═════════════════════════════════════════════════════════════
-- Lauftext (Marquee) im Hauptmenü (Dezember 2026)
-- Eine Zeile, von allen lesbar, änderbar nur über das Admin-Tool.
-- ═════════════════════════════════════════════════════════════
create table if not exists public.site_config (
  id         integer primary key default 1,
  banner     text not null default '',
  snow       boolean not null default true,
  updated_at timestamptz not null default now(),
  constraint site_config_single check (id = 1)
);
-- Falls die Tabelle aus einem früheren Durchlauf schon besteht: Spalte nachrüsten
alter table public.site_config add column if not exists snow boolean not null default true;
-- Starttext nur beim allerersten Mal setzen; spätere Durchläufe lassen ihn in Ruhe
insert into public.site_config (id, banner) values
  (1, 'Liebes Team 4221, 2027 steht vor der Tür! Ich wünsche euch allen ein frohes neues Jahr und dass ihr all eure Ziele für dieses Jahr erreicht. Auch 2027 ist einiges für 4221-Games geplant — falls ihr Vorschläge habt, schickt sie mir gerne privat bei Teams. Und vergesst auf keinen Fall, den DDV anzusprechen! 👆🏻 Gruß Helge')
  on conflict (id) do nothing;

grant select on public.site_config to anon, authenticated;
alter table public.site_config enable row level security;
drop policy if exists "open read" on public.site_config;
create policy "open read" on public.site_config for select to anon, authenticated using (true);

-- Ändern nur mit Admin-PIN
create or replace function public.admin_set_banner(p_pin text, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  insert into public.site_config (id, banner) values (1, left(coalesce(p_text, ''), 400))
    on conflict (id) do update set banner = excluded.banner, updated_at = now();
end $$;
grant execute on function public.admin_set_banner(text, text) to anon, authenticated;

-- Schneeflocken an/aus (nur mit Admin-PIN)
create or replace function public.admin_set_snow(p_pin text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  insert into public.site_config (id, snow) values (1, coalesce(p_on, false))
    on conflict (id) do update set snow = excluded.snow, updated_at = now();
end $$;
grant execute on function public.admin_set_snow(text, boolean) to anon, authenticated;

-- ═════════════════════════════════════════════════════════════
-- Spieler vom Tisch werfen (Admin): wenn jemand den Platz blockiert,
-- z. B. weil der PC zugeklappt wurde. Entfernt ihn von Blackjack- und Poker-Plätzen.
-- ═════════════════════════════════════════════════════════════
create or replace function public.admin_kick(p_pin text, p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n integer := 0; m integer := 0;
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  delete from public.bj_seats where pid = p_id;  get diagnostics n = row_count;
  delete from public.pk_seats where pid = p_id;  get diagnostics m = row_count;
  delete from public.casino_present where pid = p_id;
  return jsonb_build_object('ok', true, 'removed', n + m);
end $$;
grant execute on function public.admin_kick(text, text) to anon, authenticated;

-- ═════════════════════════════════════════════════════════════
-- Admin-Nachricht an einen bestimmten Spieler (Dezember 2026)
-- Erscheint beim nächsten Öffnen als Popup; nach dem Wegklicken nicht mehr.
-- Zugriff nur über Funktionen (Tabelle selbst ist für Spieler gesperrt).
-- ═════════════════════════════════════════════════════════════
create table if not exists public.player_messages (
  id         bigserial primary key,
  pid        text not null,
  body       text not null,
  seen       boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists player_messages_pid on public.player_messages (pid, seen);
alter table public.player_messages enable row level security;
revoke all on public.player_messages from anon, authenticated;
grant usage, select on sequence public.player_messages_id_seq to anon, authenticated;

-- Spieler holt seine ungelesenen Nachrichten (älteste zuerst)
create or replace function public.msg_fetch(p_id text) returns setof public.player_messages
language sql security definer set search_path = public stable as $$
  select * from public.player_messages where pid = p_id and not seen order by id;
$$;
grant execute on function public.msg_fetch(text) to anon, authenticated;

-- Spieler bestätigt (wegklicken) – gilt als gelesen
create or replace function public.msg_ack(p_id text, p_ids bigint[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.player_messages set seen = true where pid = p_id and id = any(p_ids);
end $$;
grant execute on function public.msg_ack(text, bigint[]) to anon, authenticated;

-- Admin verschickt eine Nachricht an einen Spieler
create or replace function public.admin_message(p_pin text, p_id text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  if coalesce(trim(p_body), '') = '' then return; end if;
  insert into public.player_messages (pid, body) values (p_id, left(p_body, 2000));
end $$;
grant execute on function public.admin_message(text, text, text) to anon, authenticated;

-- ═════════════════════════════════════════════════════════════
-- SHOP (Dezember 2026): Kosmetik für das verdiente Geld.
-- Flairs, Avatar-Rahmen (nur nacheinander: Bronze→Silber→Gold→Platin),
-- Kartenrücken, Schachbretter und der „Lauftext für 1 Tag".
-- Gekauft/angelegt wird nur über Funktionen; direkte Writes sind gesperrt.
-- ═════════════════════════════════════════════════════════════

-- Angelegte Kosmetik am Profil (zusätzlich zum vorhandenen flair)
alter table public.profiles add column if not exists frame        text not null default '';
alter table public.profiles add column if not exists card_back    text not null default '';
alter table public.profiles add column if not exists chess_board  text not null default '';
alter table public.profiles add column if not exists banner_until timestamptz;

-- Besitz (was jemand gekauft hat)
create table if not exists public.inventory (
  pid        text not null,
  kind       text not null,          -- 'flair' | 'frame' | 'cardback' | 'board'
  item       text not null,
  created_at timestamptz not null default now(),
  primary key (pid, kind, item)
);
alter table public.inventory enable row level security;
revoke all on public.inventory from anon, authenticated;
grant select on public.inventory to anon, authenticated;
drop policy if exists "open read" on public.inventory;
create policy "open read" on public.inventory for select to anon, authenticated using (true);

-- Katalog mit Preisen (eine Quelle für Server und Seite)
create table if not exists public.shop_items (
  kind  text not null,
  item  text not null,
  price integer not null,
  ord   integer not null default 0,
  glyph text,                      -- nur für Flairs: das Emoji, das angelegt wird
  primary key (kind, item)
);
alter table public.shop_items add column if not exists glyph text;
alter table public.shop_items enable row level security;
grant select on public.shop_items to anon, authenticated;
drop policy if exists "open read" on public.shop_items;
create policy "open read" on public.shop_items for select to anon, authenticated using (true);

insert into public.shop_items (kind, item, price, ord, glyph) values
  ('flair','krone',5000,1,'👑'),('flair','diamant',4000,2,'💎'),('flair','pokal',3000,3,'🏆'),
  ('flair','drache',4500,4,'🐉'),('flair','einhorn',3500,5,'🦄'),('flair','dreizack',2500,6,'🔱'),
  ('flair','lilie',2500,7,'⚜️'),('flair','geldsack',2000,8,'💰'),('flair','flamme',1500,9,'🔥'),
  ('flair','eis',1200,10,'🧊'),('flair','stern',1000,11,'⭐'),('flair','zylinder',1800,12,'🎩'),
  ('frame','bronze',5000,1,null),('frame','silver',10000,2,null),('frame','gold',20000,3,null),('frame','platin',50000,4,null),
  ('cardback','green',2500,1,null),('cardback','navy',2500,2,null),('cardback','red',2500,3,null),('cardback','carbon',2500,4,null),('cardback','lvm',10000,5,null),
  ('board','green',2500,1,null),('board','wood',2500,2,null),('board','blue',2500,3,null),('board','gray',2500,4,null),('board','lvm',10000,5,null),
  ('ticker','day',25000,1,null)
on conflict (kind, item) do update set price = excluded.price, ord = excluded.ord, glyph = excluded.glyph;

-- Reihenfolge der Rahmen
create or replace function public.frame_rank(f text) returns integer language sql immutable as $$
  select case f when 'bronze' then 1 when 'silver' then 2 when 'gold' then 3 when 'platin' then 4 else 0 end
$$;

-- Kaufen: prüft Preis, Rahmen-Reihenfolge, Guthaben; bucht ab und trägt Besitz ein.
create or replace function public.shop_buy(p_id text, p_kind text, p_item text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare price integer; bal integer; prev text;
begin
  select s.price into price from public.shop_items s where s.kind = p_kind and s.item = p_item;
  if price is null then return jsonb_build_object('ok', false, 'why', 'unbekannt'); end if;

  -- schon im Besitz? (ticker ist einmalig pro Kauf, nie „besessen")
  if p_kind <> 'ticker' and exists (select 1 from public.inventory where pid = p_id and kind = p_kind and item = p_item) then
    return jsonb_build_object('ok', false, 'why', 'besitz');
  end if;

  -- Rahmen nur der Reihe nach: der direkte Vorgänger muss schon gekauft sein
  if p_kind = 'frame' and public.frame_rank(p_item) > 1 then
    if not exists (select 1 from public.inventory i, public.shop_items s
                   where i.pid = p_id and i.kind = 'frame' and i.item = s.item and s.kind = 'frame'
                     and public.frame_rank(i.item) = public.frame_rank(p_item) - 1) then
      return jsonb_build_object('ok', false, 'why', 'reihenfolge');
    end if;
  end if;

  select balance into bal from public.profiles where id = p_id for update;
  if bal is null then return jsonb_build_object('ok', false, 'why', 'profil'); end if;
  if bal < price then return jsonb_build_object('ok', false, 'why', 'geld', 'fehlt', price - bal); end if;

  perform set_config('app.via', 'Shop', true);
  update public.profiles set balance = balance - price where id = p_id;

  if p_kind = 'ticker' then
    update public.profiles set banner_until = greatest(coalesce(banner_until, now()), now()) + interval '1 day' where id = p_id;
  else
    insert into public.inventory (pid, kind, item) values (p_id, p_kind, p_item) on conflict do nothing;
  end if;

  select balance into bal from public.profiles where id = p_id;
  return jsonb_build_object('ok', true, 'balance', bal);
end $$;
grant execute on function public.shop_buy(text, text, text) to anon, authenticated;

-- Anlegen/Abnehmen (nur was man besitzt; leer = abnehmen)
create or replace function public.shop_equip(p_id text, p_kind text, p_item text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if p_item <> '' and not exists (select 1 from public.inventory where pid = p_id and kind = p_kind and item = p_item) then
    return jsonb_build_object('ok', false, 'why', 'besitz');
  end if;
  if    p_kind = 'flair'    then update public.profiles set flair = (case when p_item = '' then null else (select glyph from public.shop_items where kind = 'flair' and item = p_item) end) where id = p_id;
  elsif p_kind = 'frame'    then update public.profiles set frame = p_item where id = p_id;
  elsif p_kind = 'cardback' then update public.profiles set card_back = p_item where id = p_id;
  elsif p_kind = 'board'    then update public.profiles set chess_board = p_item where id = p_id;
  else return jsonb_build_object('ok', false, 'why', 'unbekannt'); end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.shop_equip(text, text, text) to anon, authenticated;

-- Lauftext setzen, wenn man den Tagespass hat (banner_until in der Zukunft)
create or replace function public.banner_user_set(p_id text, p_text text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare until timestamptz;
begin
  select banner_until into until from public.profiles where id = p_id;
  if until is null or until < now() then return jsonb_build_object('ok', false, 'why', 'kein_pass'); end if;
  insert into public.site_config (id, banner) values (1, left(coalesce(p_text, ''), 400))
    on conflict (id) do update set banner = excluded.banner, updated_at = now();
  return jsonb_build_object('ok', true, 'until', until);
end $$;
grant execute on function public.banner_user_set(text, text) to anon, authenticated;

-- ═════════════════════════════════════════════════════════════
-- STATISTIK & ERFOLGE (Dezember 2026)
-- Pro Spieler werden Zähler geführt (gewonnenes Geld je Spiel, Siege, beste Werte).
-- Die Abrechnungs-Funktionen schreiben sie mit; Erfolge und Statistik-Seite lesen daraus.
-- ═════════════════════════════════════════════════════════════
create table if not exists public.player_stats (
  pid  text primary key,
  data jsonb not null default '{}'::jsonb
);
alter table public.player_stats enable row level security;
grant select on public.player_stats to anon, authenticated;   -- lesen ok, schreiben nur über Funktionen
drop policy if exists "open read" on public.player_stats;
create policy "open read" on public.player_stats for select to anon, authenticated using (true);

-- Zähler hochzählen bzw. Höchstwert merken (intern von den Abrechnungen genutzt)
create or replace function public.stat_bump(p_id text, p_key text, p_inc numeric) returns void
language sql security definer set search_path = public as $$
  insert into public.player_stats (pid, data) values (p_id, jsonb_build_object(p_key, to_jsonb(p_inc)))
  on conflict (pid) do update set data = jsonb_set(public.player_stats.data, array[p_key],
    to_jsonb(coalesce((public.player_stats.data->>p_key)::numeric, 0) + p_inc));
$$;
create or replace function public.stat_max(p_id text, p_key text, p_val numeric) returns void
language sql security definer set search_path = public as $$
  insert into public.player_stats (pid, data) values (p_id, jsonb_build_object(p_key, to_jsonb(p_val)))
  on conflict (pid) do update set data = jsonb_set(public.player_stats.data, array[p_key],
    to_jsonb(greatest(coalesce((public.player_stats.data->>p_key)::numeric, p_val), p_val)));
$$;

-- Beste Pokerhand meldet der Client (1=Höchste Karte … 9=Straight Flush)
create or replace function public.stat_poker_hand(p_id text, p_rank integer) returns void
language sql security definer set search_path = public as $$
  select public.stat_max(p_id, 'poker_besthand', greatest(0, least(9, p_rank)));
$$;
grant execute on function public.stat_poker_hand(text, integer) to anon, authenticated;

-- Angelegter Titel (aus Erfolgen) hinter dem Namen
alter table public.profiles add column if not exists title text not null default '';
create or replace function public.title_set(p_id text, p_title text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set title = left(coalesce(p_title, ''), 40) where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.title_set(text, text) to anon, authenticated;

-- ── Abrechnungen neu, jetzt mit Statistik (überschreiben die früheren Definitionen) ──

create or replace function public.bj_settle(p_round bigint, p_deltas jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_game text; g text; ms bigint; r record; bets bigint; bal integer; lo bigint; hi bigint; d bigint;
  pos bigint := 0; neg bigint := 0;
begin
  v_game := case when p_round < 10000000000000 then 'Blackjack'
               when p_round % 10 in (1, 2) then 'Poker'
               when p_round % 10 = 3 then 'Roulette'
               when p_round % 10 = 4 then 'Crash' end;
  ms := case when v_game = 'Blackjack' then p_round else p_round / 10 end;
  if v_game is null or jsonb_typeof(p_deltas) <> 'object'
     or ms < extract(epoch from now() - interval '3 hours') * 1000
     or ms > extract(epoch from now() + interval '5 minutes') * 1000 then
    return;
  end if;
  g := lower(v_game);
  perform set_config('app.via', v_game, true);

  if v_game = 'Poker' then
    for r in select key, value::bigint as delta from jsonb_each_text(p_deltas) loop
      if not exists (select 1 from public.profiles where id = r.key) then continue; end if;
      if r.delta > 0 then pos := pos + r.delta; else neg := neg - r.delta; end if;
    end loop;
    if pos > neg then return; end if;
  end if;

  for r in select key, value::bigint as delta from jsonb_each_text(p_deltas) loop
    d := r.delta;
    if not exists (select 1 from public.profiles where id = r.key) then continue; end if;
    if v_game <> 'Poker' then
      select balance into bal from public.profiles where id = r.key;
      if bal is null then continue; end if;
      if v_game = 'Blackjack' then
        select coalesce(sum(m), 0) into bets from (select max(amount) m from public.bj_actions
          where round = p_round and pid = r.key and type = 'bet' group by seat) x;
        lo := -8; hi := 8;
      elsif v_game = 'Roulette' then
        select coalesce(sum(amount), 0) into bets from public.casino_actions
          where casino_actions.game = 'roulette' and round = p_round and pid = r.key and type = 'bet';
        lo := -1; hi := 35;
      else
        select coalesce(max(amount), 0) into bets from public.casino_actions
          where casino_actions.game = 'crash' and round = p_round and pid = r.key and type = 'bet';
        lo := -1; hi := 499;
      end if;
      bets := least(bets, greatest(bal, 0));
      d := greatest(lo * bets, least(hi * bets, d));
    end if;
    insert into public.bj_payouts (round, pid, delta) values (p_round, r.key, d) on conflict do nothing;
    if found then
      update public.profiles set balance = greatest(0, least(2000000000, balance::bigint + d))::integer where id = r.key;
      -- Statistik
      perform public.stat_bump(r.key, g || '_rounds', 1);
      if d > 0 then
        perform public.stat_bump(r.key, g || '_won', d);
        perform public.stat_bump(r.key, g || '_winrounds', 1);
        perform public.stat_max(r.key, g || '_bestwin', d);
        if v_game = 'Crash' and bets > 0 then
          perform public.stat_max(r.key, 'crash_bestmult', round(d::numeric / bets + 1, 2));
        end if;
      end if;
    end if;
  end loop;
end $$;
grant execute on function public.bj_settle(bigint, jsonb) to anon, authenticated;

create or replace function public.plinko_drop(p_id text, p_bet integer, p_count integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  mults numeric[] := array[16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1, 0.5, 1, 1.1, 1.2, 1.4, 1.4, 2, 9, 16];
  bal integer; total integer := 0; i integer; r integer; k integer; path text; pay integer; balls jsonb := '[]'::jsonb;
  bestm numeric := 0;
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
    if mults[k + 1] > bestm then bestm := mults[k + 1]; end if;
    balls := balls || jsonb_build_object('path', path, 'bucket', k, 'mult', mults[k + 1], 'payout', pay);
  end loop;
  perform set_config('app.via', 'Plinko', true);
  update public.profiles set balance = balance - p_bet * p_count + total where id = p_id returning balance into bal;
  perform public.stat_bump(p_id, 'plinko_balls', p_count);
  perform public.stat_max(p_id, 'plinko_bestmult', bestm);
  if total > p_bet * p_count then perform public.stat_bump(p_id, 'plinko_won', total - p_bet * p_count); end if;
  return jsonb_build_object('ok', true, 'balance', bal, 'balls', balls);
end $$;

create or replace function public.game_payout(p_game text, p_ref text, p_players jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Europe/Berlin')::date;
  lim integer := case p_game when 'imposter' then 20 else 10 end;
  p jsonb; v_pid text; v_res text; amt integer; used integer; prev integer; why text; created boolean;
  out jsonb := '[]'::jsonb;
begin
  if p_game not in ('schach', 'c4', 'bs', 'imposter') or p_ref is null or length(p_ref) > 80
     or jsonb_typeof(p_players) <> 'array' or jsonb_array_length(p_players) > 16 then
    return jsonb_build_object('ok', false, 'why', 'input');
  end if;
  for p in select value from jsonb_array_elements(p_players) loop
    v_pid := p->>'pid'; v_res := p->>'result';
    amt := case v_res when 'win' then 250 when 'lose' then 100 when 'draw' then 175 else 0 end;
    if v_pid is null or amt = 0 then continue; end if;
    created := false;
    select r.amount into prev from public.game_rewards r where r.ref = p_ref and r.pid = v_pid;
    if found then
      why := 'paid'; amt := prev;
    else
      insert into public.profiles (id, name) values (v_pid, left(coalesce(nullif(trim(p->>'name'), ''), 'Spieler'), 24))
        on conflict (id) do nothing;
      created := found;
      select count(*) into used from public.game_rewards r where r.pid = v_pid and r.game = p_game and r.day = today;
      if used >= lim then
        why := 'limit'; amt := 0;
      else
        insert into public.game_rewards (ref, pid, game, amount, day) values (p_ref, v_pid, p_game, amt, today) on conflict do nothing;
        if found then
          update public.profiles set balance = balance + amt where id = v_pid;
          -- Statistik nur bei frischer Buchung → zählt pro Partie und Person genau einmal
          perform public.stat_bump(v_pid, p_game || '_games', 1);
          if v_res = 'win' then perform public.stat_bump(v_pid, p_game || '_wins', 1); end if;
        else
          select r.amount into amt from public.game_rewards r where r.ref = p_ref and r.pid = v_pid;
        end if;
        why := 'paid';
      end if;
    end if;
    out := out || jsonb_build_object('pid', v_pid, 'name', p->>'name', 'result', v_res, 'amount', amt, 'why', why, 'new', created);
  end loop;
  return jsonb_build_object('ok', true, 'limit', lim, 'players', out);
end $$;
grant execute on function public.game_payout(text, text, jsonb) to anon, authenticated;

-- ═════════════════════════════════════════════════════════════
-- Admin-Rang (Dezember 2026): ein Spieler kann zum Admin ernannt werden.
-- Er sieht dann im Menü den Admin-Tool-Knopf und trägt einen 🔑 neben dem Flair.
-- Das eigentliche Admin-Tool verlangt weiterhin die PIN.
-- ═════════════════════════════════════════════════════════════
alter table public.profiles add column if not exists is_admin boolean not null default false;

create or replace function public.admin_set_admin(p_pin text, p_id text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_ok(p_pin) then raise exception 'Falsche PIN'; end if;
  update public.profiles set is_admin = coalesce(p_on, false) where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_set_admin(text, text, boolean) to anon, authenticated;
