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
