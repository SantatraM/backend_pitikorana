-- TET-004A. PREPARED ONLY. Apply manually after SQL19-21 and SQL36.
begin;

alter table public.tetikasa_historique
  add column donnees_avant jsonb,
  add column donnees_apres jsonb;

-- Internal journal: use the already-authorized server API, never browser SQL.
alter table public.tetikasa_historique enable row level security;
revoke all on public.tetikasa_historique from public;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.tetikasa_historique from %I', r);
    end if;
  end loop;
end $$;

-- Preserve legacy NULL dates; enforce new writes without inventing dates.
-- NOT VALID intentionally leaves old rows untouched. A legacy promise may
-- still be cancelled with a reason, but any edit requires a genuine date.
alter table public.tonona add constraint tonona_date_prevue_required
  check (date_prevue is not null or statut = 'ANNULE') not valid;

create function public.tonona_date_obligatoire() returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if new.date_prevue is null then
    if tg_op = 'INSERT' then
      raise exception 'TONONA_DATE_REQUIRED' using errcode = '23514';
    elsif not (old.date_prevue is null and old.statut = 'EN_ATTENTE' and new.statut = 'ANNULE') then
      raise exception 'TONONA_DATE_REQUIRED' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
create trigger tonona_date_obligatoire_trigger before insert or update on public.tonona
for each row execute function public.tonona_date_obligatoire();
revoke all on function public.tonona_date_obligatoire() from public;

-- Existing events and SQL36 remain unchanged. The trusted backend must own
-- the journal or have reviewed server-only privileges/RLS configuration.
commit;
