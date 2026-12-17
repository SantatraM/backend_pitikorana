-- TET-003. PREPARED ONLY: manual application after SQL19-21 and account schema.
-- No contribution, receipt, treasury or project-history objects are modified.
begin;

create table public.tonona (
  id uuid primary key default gen_random_uuid(),
  reference text generated always as ('TON-' || upper(replace(id::text, '-', ''))) stored unique,
  id_tetikasa uuid not null references public.tetikasa(id) on delete restrict,
  id_compte uuid not null references public.compte_membre(id) on delete restrict,
  id_personne uuid not null references public.personne(id) on delete restrict,
  nature text not null check (nature in ('LELA_VOLA','FITAOVANA_ZAVATRA','ASA_FAHAIZA_MANAO','FITATERANA','HAFA')),
  montant numeric(18,2), devise varchar(3),
  designation varchar(300), quantite numeric(12,3), unite varchar(100),
  description text check (description is null or length(description) <= 10000),
  date_prevue date,
  id_ressource uuid references public.tetikasa_ressource(id) on delete restrict,
  id_ligne_budget uuid references public.tetikasa_ligne_budget(id) on delete restrict,
  statut text not null default 'EN_ATTENTE' check (statut in ('EN_ATTENTE','ANNULE')),
  revision integer not null default 1 check (revision > 0),
  date_creation timestamptz not null default now(),
  date_modification timestamptz not null default now(),
  motif_annulation text,
  cle_idempotence uuid not null,
  empreinte_contenu varchar(64) not null check (empreinte_contenu ~ '^[0-9a-f]{64}$'),
  unique (id_compte, cle_idempotence),
  check (date_modification >= date_creation),
  check (id_ressource is null or id_ligne_budget is null),
  check ((nature = 'LELA_VOLA' and montant > 0 and montant is not null and devise ~ '^[A-Z]{3}$'
          and devise is not null and designation is null and quantite is null and unite is null)
      or (nature <> 'LELA_VOLA' and montant is null and devise is null)),
  check ((quantite is null and unite is null) or
         (quantite is not null and quantite > 0 and unite is not null and btrim(unite) <> '')),
  check ((statut = 'EN_ATTENTE' and motif_annulation is null) or
         (statut = 'ANNULE' and motif_annulation is not null and btrim(motif_annulation) <> ''))
);

create table public.tonona_historique (
  id uuid primary key default gen_random_uuid(),
  id_tonona uuid not null references public.tonona(id) on delete restrict,
  action text not null check (action in ('CREATION','MODIFICATION','ANNULATION')),
  donnees_avant jsonb, donnees_apres jsonb not null,
  id_compte_acteur uuid not null references public.compte_membre(id) on delete restrict,
  date_action timestamptz not null default now(),
  revision integer not null check (revision > 0),
  unique (id_tonona, revision)
);
create index tonona_proprietaire_date_idx on public.tonona(id_compte, date_creation desc, id desc);
create index tonona_projet_idx on public.tonona(id_tetikasa);

-- Cross-project links and owner identity are checked even for direct SQL writes.
create function public.tonona_integrite() returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.compte_membre where id = new.id_compte and id_personne = new.id_personne) then
    raise exception 'TONONA_OWNER_INVALID';
  end if;
  if new.id_ressource is not null then
    perform 1 from public.tetikasa_ressource where id = new.id_ressource and id_tetikasa = new.id_tetikasa for key share;
    if not found then raise exception 'TONONA_NEED_INVALID'; end if;
  end if;
  if new.id_ligne_budget is not null then
    perform 1 from public.tetikasa_ligne_budget where id = new.id_ligne_budget and id_tetikasa = new.id_tetikasa for key share;
    if not found then raise exception 'TONONA_NEED_INVALID'; end if;
  end if;
  if tg_op = 'UPDATE' then
    if (new.id,new.id_tetikasa,new.id_compte,new.id_personne,new.date_creation,new.cle_idempotence,new.empreinte_contenu)
       is distinct from (old.id,old.id_tetikasa,old.id_compte,old.id_personne,old.date_creation,old.cle_idempotence,old.empreinte_contenu)
       or old.statut <> 'EN_ATTENTE' or new.revision <> old.revision + 1 then
      raise exception 'TONONA_IMMUTABLE_OR_STATE_INVALID';
    end if;
  end if;
  return new;
end $$;
create trigger tonona_integrite_trigger before insert or update on public.tonona
for each row execute function public.tonona_integrite();

-- API-only access. No direct public/Supabase-client access is granted.
alter table public.tonona enable row level security;
alter table public.tonona_historique enable row level security;
revoke all on public.tonona, public.tonona_historique from public;
revoke all on function public.tonona_integrite() from public;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.tonona, public.tonona_historique from %I', r);
    end if;
  end loop;
end $$;
-- The trusted backend connection must own these objects or have a separately
-- reviewed server-only privilege/RLS configuration. Never grant browser writes.
commit;
