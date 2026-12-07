-- Dauerkarten-App: Tabellen und Zugriffsregeln
-- Im Supabase-Dashboard unter "SQL Editor" komplett einfügen und "Run" klicken.

create table if not exists public.matches (
  id                 text primary key,             -- 'old-<OpenLigaDB-ID>' oder 'man-<uuid>'
  season             int  not null,                -- Startjahr der Saison, z. B. 2026
  competition        text not null check (competition in ('BL','DFB','CL','SONST')),
  round              text,
  opponent           text not null,
  kickoff            timestamptz not null,         -- laut OpenLigaDB bzw. manuell
  confirmed          boolean not null default true,-- false = Spieltag noch nicht terminiert
  kickoff_manual     timestamptz,                  -- eigene Zeit, hat Vorrang
  kickoff_changed_at timestamptz,                  -- für den Hinweis "neu terminiert"
  source             text not null default 'openligadb',
  hidden             boolean not null default false,
  updated_at         timestamptz not null default now()
);

create table if not exists public.assignments (
  match_id   text not null references public.matches(id) on delete cascade,
  card       text not null check (card in ('stefan_r','stefan_w','stefan_w63','bernd','beppo','sopa','extra','zusatz1','zusatz2')),
  person     text,                                 -- leer = offen / nicht genutzt
  paid       boolean not null default false,       -- € bezahlt (nur relevant, wenn nicht der Karteninhaber geht)
  confirmed  boolean not null default false,       -- grün = abgesprochen, gelb = noch nicht abgesprochen
  payee      text,                                 -- nur Zusatzkarten: an wen das Geld geht
  updated_at timestamptz not null default now(),
  primary key (match_id, card)
);
-- falls die Tabelle schon aus einer früheren Version existiert:
alter table public.assignments add column if not exists confirmed boolean not null default false;
-- Erweiterung Nov. 2026: Karte „Stefan W. 63“, Zusatzkarten 1/2 mit eigenem Geldempfänger (löscht keine Daten)
alter table public.assignments add column if not exists payee text;
alter table public.assignments drop constraint if exists assignments_card_check;
alter table public.assignments add constraint assignments_card_check
  check (card in ('stefan_r','stefan_w','stefan_w63','bernd','beppo','sopa','extra','zusatz1','zusatz2'));

create table if not exists public.meta (
  key   text primary key,
  value text
);

-- Nur angemeldete Nutzer (das Gruppen-Login) dürfen lesen und schreiben
alter table public.matches     enable row level security;
alter table public.assignments enable row level security;
alter table public.meta        enable row level security;

drop policy if exists gruppe on public.matches;
drop policy if exists gruppe on public.assignments;
drop policy if exists gruppe on public.meta;
create policy gruppe on public.matches     for all to authenticated using (true) with check (true);
create policy gruppe on public.assignments for all to authenticated using (true) with check (true);
create policy gruppe on public.meta        for all to authenticated using (true) with check (true);

grant select, insert, update, delete on public.matches, public.assignments, public.meta to authenticated;
revoke all on public.matches, public.assignments, public.meta from anon;

-- Kleine Funktion für den automatischen "Wachhalte"-Aufruf (verrät keine Daten)
create or replace function public.ping() returns text
language sql stable as $$ select 'ok'::text $$;
grant execute on function public.ping() to anon, authenticated;

-- Erweiterung Dez. 2026: „geändert von“ und Verlauf (löscht keine Daten)

alter table public.assignments add column if not exists updated_by text;

create table if not exists public.history (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  by_name   text,          -- wer (laut Gerät), null = unbekannt
  match_id  text,
  card      text,
  field     text not null, -- 'person' | 'paid' | 'confirmed'
  old_value text,
  new_value text
);
alter table public.history enable row level security;
drop policy if exists gruppe_lesen on public.history;
create policy gruppe_lesen on public.history for select to authenticated using (true);
grant select on public.history to authenticated;
revoke all on public.history from anon;

-- Name aus der Kopfzeile x-dk-user, die die App bei jeder Anfrage mitschickt
create or replace function public.dk_who() returns text
language sql stable as $$
  select nullif(left(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-dk-user', ''), 40), '')
$$;

create or replace function public.dk_set_updated_by() returns trigger
language plpgsql as $$
begin
  new.updated_by := coalesce(public.dk_who(), new.updated_by);
  return new;
end $$;

create or replace function public.dk_log_assignment() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  who text := public.dk_who();
begin
  if tg_op = 'INSERT' then
    if new.person is not null then
      insert into history (by_name, match_id, card, field, old_value, new_value)
      values (coalesce(who, new.updated_by), new.match_id, new.card, 'person', null, new.person);
    end if;
  elsif tg_op = 'UPDATE' then
    -- Personenwechsel allein protokollieren (die App setzt dabei €/abgesprochen zurück)
    if new.person is distinct from old.person then
      insert into history (by_name, match_id, card, field, old_value, new_value)
      values (coalesce(who, new.updated_by), new.match_id, new.card, 'person', old.person, new.person);
    else
      if new.paid is distinct from old.paid then
        insert into history (by_name, match_id, card, field, old_value, new_value)
        values (coalesce(who, new.updated_by), new.match_id, new.card, 'paid', old.paid::text, new.paid::text);
      end if;
      if new.confirmed is distinct from old.confirmed then
        insert into history (by_name, match_id, card, field, old_value, new_value)
        values (coalesce(who, new.updated_by), new.match_id, new.card, 'confirmed', old.confirmed::text, new.confirmed::text);
      end if;
    end if;
  else -- DELETE
    if old.person is not null then
      insert into history (by_name, match_id, card, field, old_value, new_value)
      values (who, old.match_id, old.card, 'person', old.person, null);
    end if;
  end if;
  return null;
end $$;
revoke all on function public.dk_log_assignment() from public, anon, authenticated;

drop trigger if exists dk_updated_by on public.assignments;
create trigger dk_updated_by before insert or update on public.assignments
  for each row execute function public.dk_set_updated_by();
drop trigger if exists dk_log on public.assignments;
create trigger dk_log after insert or update or delete on public.assignments
  for each row execute function public.dk_log_assignment();

-- Erweiterung Dez. 2026: Crypto-Card (Buchungen) – löscht keine Daten

create table if not exists public.card_tx (
  id         bigint generated always as identity primary key,
  day        date not null,                                -- Buchungstag
  kind       text not null check (kind in ('in','out')),   -- in = Einzahlung/Gutschrift, out = Abbuchung
  amount     numeric(10,2) not null check (amount > 0),
  match_id   text references public.matches(id) on delete set null,  -- zugeordnetes Spiel (nur Abbuchungen)
  note       text,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.card_tx enable row level security;
drop policy if exists gruppe on public.card_tx;
create policy gruppe on public.card_tx for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.card_tx to authenticated;
revoke all on public.card_tx from anon;

-- „geändert von“ wie bei den Karten (Funktion stammt aus der Verlauf-Erweiterung)
drop trigger if exists dk_card_updated_by on public.card_tx;
create trigger dk_card_updated_by before insert or update on public.card_tx
  for each row execute function public.dk_set_updated_by();
