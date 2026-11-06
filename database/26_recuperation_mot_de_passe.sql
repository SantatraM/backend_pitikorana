-- PREPARED ONLY. Apply manually; never executed by application startup/tests.
begin;
set local search_path = pg_catalog, public;
create table public.recuperation_demande (
 id uuid primary key default gen_random_uuid(),
 suivi_hash char(64),
 declaration jsonb not null default '{}'::jsonb check (jsonb_typeof(declaration) = 'object'),
 id_compte_cible uuid references public.compte_membre(id) on delete restrict,
 id_auth_cible uuid,
 etat text not null default 'EN_ATTENTE' check (etat in ('EN_ATTENTE','APPROUVEE','CODE_EMIS','AUTORISEE','EN_EXECUTION','UTILISEE','REFUSEE','EXPIREE','BLOQUEE','ANNULEE','A_RECONCILIER')),
 code_hash char(64),
 code_version integer not null default 0 check (code_version >= 0),
 code_expiration timestamptz,
 essais integer not null default 0 check (essais between 0 and 5),
 date_creation timestamptz not null default now(),
 date_modification timestamptz not null default now(),
 date_cloture timestamptz,
 date_purge timestamptz,
 check ((id_compte_cible is null) = (id_auth_cible is null)),
 check (code_hash is null or (code_hash ~ '^[0-9a-f]{64}$' and code_expiration is not null)),
 check (suivi_hash is null or suivi_hash ~ '^[0-9a-f]{64}$'),
 check (etat not in ('REFUSEE','UTILISEE','EXPIREE','BLOQUEE','ANNULEE') or date_cloture is not null)
);
create unique index recuperation_suivi_unique on public.recuperation_demande(suivi_hash) where suivi_hash is not null;
create index recuperation_demande_date_idx on public.recuperation_demande(date_creation desc,id desc);
create index recuperation_demande_etat_idx on public.recuperation_demande(etat,date_creation desc,id desc);
create index recuperation_demande_compte_idx on public.recuperation_demande(id_compte_cible) where id_compte_cible is not null;
create index recuperation_demande_purge_idx on public.recuperation_demande(date_cloture) where date_purge is null and date_cloture is not null;
create table public.recuperation_approbation (
 id_demande uuid not null references public.recuperation_demande(id) on delete cascade,
 id_admin uuid not null references public.compte_membre(id) on delete restrict,
 methode text not null check (methode in ('TELEPHONE_VERIFIE','EN_PERSONNE')),
 note text,
 date_verification timestamptz not null default now(),
 primary key(id_demande,id_admin),
 check (note is null or char_length(note) between 20 and 1000)
);
create index recuperation_approbation_admin_idx on public.recuperation_approbation(id_admin);
create table public.recuperation_autorisation (
 id uuid primary key default gen_random_uuid(),
 token_hash char(64) not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
 id_compte uuid not null references public.compte_membre(id) on delete restrict,
 id_auth_user uuid not null,
 id_demande uuid references public.recuperation_demande(id) on delete cascade,
 origine text not null check(origine in ('ADMIN','EMAIL')),
 code_version integer,
 session_chiffree text,
 expiration timestamptz not null,
 consommee boolean not null default false,
 date_creation timestamptz not null default now(),
 check ((origine = 'EMAIL' and session_chiffree is not null and id_demande is null) or (origine = 'ADMIN' and session_chiffree is null and id_demande is not null and code_version is not null))
);
create index recuperation_autorisation_compte_idx on public.recuperation_autorisation(id_compte);
create index recuperation_autorisation_demande_idx on public.recuperation_autorisation(id_demande) where id_demande is not null;
create index recuperation_autorisation_expiration_idx on public.recuperation_autorisation(expiration);
create table public.recuperation_operation (
 id uuid primary key,
 id_autorisation uuid not null unique references public.recuperation_autorisation(id) on delete restrict,
 id_compte uuid not null references public.compte_membre(id) on delete restrict,
 etat text not null check(etat in ('EN_EXECUTION','TERMINEE','REFUSEE','A_RECONCILIER')),
 date_creation timestamptz not null default now(),
 date_modification timestamptz not null default now()
);
create unique index recuperation_operation_active_unique on public.recuperation_operation(id_compte) where etat in ('EN_EXECUTION','A_RECONCILIER');
create table public.recuperation_evenement (
 id uuid primary key default gen_random_uuid(),
 id_demande uuid references public.recuperation_demande(id) on delete set null,
 id_admin uuid references public.compte_membre(id) on delete restrict,
 action text not null,
 date_creation timestamptz not null default now()
);
create index recuperation_evenement_demande_idx on public.recuperation_evenement(id_demande,date_creation);
create index recuperation_evenement_admin_idx on public.recuperation_evenement(id_admin) where id_admin is not null;
create table public.recuperation_code_empreinte (
 empreinte char(64) primary key check(empreinte ~ '^[0-9a-f]{64}$'),
 id_demande uuid not null references public.recuperation_demande(id) on delete cascade
);
create index recuperation_code_demande_idx on public.recuperation_code_empreinte(id_demande);
create table public.recuperation_email_envoi (
 id uuid primary key,
 adresse_chiffree text,
 etat text not null default 'EN_ATTENTE' check(etat in ('EN_ATTENTE','ENVOI','TERMINE','ECHEC','INCERTAIN')),
 date_creation timestamptz not null default now(),
 date_traitement timestamptz
);
create index recuperation_email_envoi_idx on public.recuperation_email_envoi(etat,date_creation);
create table public.recuperation_quota (
 cle char(64) not null check(cle ~ '^[0-9a-f]{64}$'),
 fenetre timestamptz not null,
 nombre integer not null check(nombre>0),
 expiration timestamptz not null check(expiration>fenetre),
 primary key(cle,fenetre)
);
create index recuperation_quota_expiration_idx on public.recuperation_quota(expiration);
alter table public.recuperation_demande enable row level security;
alter table public.recuperation_approbation enable row level security;
alter table public.recuperation_autorisation enable row level security;
alter table public.recuperation_operation enable row level security;
alter table public.recuperation_evenement enable row level security;
alter table public.recuperation_code_empreinte enable row level security;
alter table public.recuperation_email_envoi enable row level security;
alter table public.recuperation_quota enable row level security;
revoke all on public.recuperation_demande, public.recuperation_approbation, public.recuperation_autorisation,
 public.recuperation_operation, public.recuperation_evenement, public.recuperation_quota,
 public.recuperation_code_empreinte, public.recuperation_email_envoi from public, anon, authenticated;
-- No auth table or existing permission is modified. Backend uses a trusted SQL
-- owner/BYPASSRLS role; ADMIN authorization remains mandatory in the API.
commit;
