-- ============================================================
--  FSB Inkloksysteem — databaseschema (Supabase / PostgreSQL)
--  Eenmalig uitvoeren in de SQL Editor van je Supabase-project.
-- ============================================================

create extension if not exists "pgcrypto";

-- ---------- Gebruikers ----------

create table if not exists profielen (
  id            uuid primary key references auth.users(id) on delete cascade,
  naam          text not null,
  rol           text not null default 'chauffeur' check (rol in ('chauffeur','beheerder')),
  wachtwoord_gewijzigd boolean not null default false,
  aangemaakt_op timestamptz not null default now()
);

-- Maakt automatisch een profiel aan zodra je een gebruiker toevoegt.
-- Zet bij het aanmaken in de dashboard "User Metadata" bv.: {"naam":"Edon","rol":"chauffeur"}
create or replace function public.nieuwe_gebruiker()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profielen (id, naam, rol)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'naam',''), split_part(new.email,'@',1)),
    coalesce(nullif(new.raw_user_meta_data->>'rol',''), 'chauffeur')
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists op_nieuwe_gebruiker on auth.users;
create trigger op_nieuwe_gebruiker
  after insert on auth.users
  for each row execute function public.nieuwe_gebruiker();

-- Losse functie, zodat de RLS-regels zichzelf niet oneindig aanroepen.
create or replace function public.is_beheerder()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profielen where id = auth.uid() and rol = 'beheerder');
$$;

-- ---------- Ritten ----------

create table if not exists ritten (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  datum       date not null default (now() at time zone 'Europe/Brussels')::date,
  totaal_km   numeric(7,1),
  totaal_min  integer,
  aangemaakt_op timestamptz not null default now()
);

create index if not exists ritten_user_datum_idx on ritten (user_id, datum desc);

create table if not exists stops (
  id            uuid primary key default gen_random_uuid(),
  rit_id        uuid not null references ritten(id) on delete cascade,
  volgorde      integer not null,
  naam          text,
  adres         text not null,
  lat           double precision,
  lon           double precision,
  km_vanaf_vorige  numeric(7,1),
  min_vanaf_vorige integer,
  afgewerkt_op  timestamptz
);

create index if not exists stops_rit_idx on stops (rit_id, volgorde);

-- ---------- Prikklok ----------
--  bron = 'automatisch' (binnen de zone van Q-Food, groen)
--         'handmatig'   (zelf ingevuld, oranje)
--  geen tijd            => rood in het overzicht

create table if not exists prikken (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users(id) on delete cascade,
  datum               date not null,
  start_tijd          timestamptz,
  start_bron          text check (start_bron in ('automatisch','handmatig')),
  start_ingevoerd_op  timestamptz,
  eind_tijd           timestamptz,
  eind_ingevoerd_op   timestamptz,
  opmerking           text,
  bevestigd_door      uuid references auth.users(id),
  bevestigd_op        timestamptz,
  unique (user_id, datum)
);

create index if not exists prikken_datum_idx on prikken (datum desc);

-- ---------- Rechten ----------

alter table profielen enable row level security;
alter table ritten    enable row level security;
alter table stops     enable row level security;
alter table prikken   enable row level security;

drop policy if exists profiel_lezen    on profielen;
drop policy if exists profiel_wijzigen on profielen;
create policy profiel_lezen    on profielen for select using (id = auth.uid() or public.is_beheerder());
-- Iedereen mag zijn eigen profiel bijwerken (de vlag hieronder), de beheerder mag alles.
create policy profiel_wijzigen on profielen for update using (id = auth.uid() or public.is_beheerder());

drop policy if exists rit_lezen on ritten;
drop policy if exists rit_schrijven on ritten;
drop policy if exists rit_wijzigen on ritten;
drop policy if exists rit_wissen on ritten;
create policy rit_lezen     on ritten for select using (user_id = auth.uid() or public.is_beheerder());
create policy rit_schrijven  on ritten for insert with check (user_id = auth.uid());
create policy rit_wijzigen   on ritten for update using (user_id = auth.uid() or public.is_beheerder());
create policy rit_wissen     on ritten for delete using (user_id = auth.uid() or public.is_beheerder());

drop policy if exists stop_lezen on stops;
drop policy if exists stop_schrijven on stops;
drop policy if exists stop_wijzigen on stops;
drop policy if exists stop_wissen on stops;
create policy stop_lezen     on stops for select using (
  exists (select 1 from ritten r where r.id = stops.rit_id and (r.user_id = auth.uid() or public.is_beheerder())));
create policy stop_schrijven on stops for insert with check (
  exists (select 1 from ritten r where r.id = stops.rit_id and r.user_id = auth.uid()));
create policy stop_wijzigen  on stops for update using (
  exists (select 1 from ritten r where r.id = stops.rit_id and (r.user_id = auth.uid() or public.is_beheerder())));
create policy stop_wissen    on stops for delete using (
  exists (select 1 from ritten r where r.id = stops.rit_id and (r.user_id = auth.uid() or public.is_beheerder())));

drop policy if exists prik_lezen on prikken;
drop policy if exists prik_schrijven on prikken;
drop policy if exists prik_wijzigen on prikken;
create policy prik_lezen     on prikken for select using (user_id = auth.uid() or public.is_beheerder());
create policy prik_schrijven on prikken for insert with check (user_id = auth.uid());
-- Een chauffeur mag zijn eigen dag aanvullen; de beheerder mag alles corrigeren.
create policy prik_wijzigen  on prikken for update using (user_id = auth.uid() or public.is_beheerder());
