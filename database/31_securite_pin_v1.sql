-- SEC-PIN-SQL-001 | SEC-PIN-001 | Prepared for manual application.
-- Requires public.compte_membre (SQL 03). No VAOVAO dependency.
-- Backend direct PostgreSQL access is required. Confirm the effective role
-- can use the public schema and SELECT/lock compte_membre, SELECT/INSERT/UPDATE
-- securite_pin_compte, and INSERT securite_pin_evenement under the target RLS.

begin;
set local search_path = pg_catalog, public;

create table public.securite_pin_compte (
    id_compte uuid primary key
        references public.compte_membre(id) on delete restrict on update restrict,
    empreinte bytea not null,
    sel bytea not null,
    version_cle text not null,
    essais integer not null default 0,
    verrouille_jusqua timestamptz,
    date_creation timestamptz not null default statement_timestamp(),
    date_modification timestamptz not null default statement_timestamp(),
    constraint securite_pin_compte_empreinte_check check (octet_length(empreinte) = 32),
    constraint securite_pin_compte_sel_check check (octet_length(sel) = 16),
    constraint securite_pin_compte_version_check check (version_cle ~ '^[A-Za-z0-9_-]{1,32}$'),
    constraint securite_pin_compte_verrouillage_check check (
        (essais between 0 and 4 and verrouille_jusqua is null)
        or (essais = 5 and verrouille_jusqua is not null and isfinite(verrouille_jusqua))
    ),
    constraint securite_pin_compte_dates_check check (
        isfinite(date_creation) and isfinite(date_modification)
        and date_modification >= date_creation
    )
);

create table public.securite_pin_evenement (
    id uuid primary key default gen_random_uuid(),
    id_compte uuid not null
        references public.compte_membre(id) on delete restrict on update restrict,
    type_evenement text not null,
    date_evenement timestamptz not null default statement_timestamp(),
    constraint securite_pin_evenement_type_check check (
        type_evenement in ('CREATION', 'VERIFICATION_ACCEPTEE', 'VERIFICATION_REFUSEE', 'VERROUILLAGE')
    ),
    constraint securite_pin_evenement_date_check check (isfinite(date_evenement))
);

create index securite_pin_evenement_compte_date_idx
    on public.securite_pin_evenement (id_compte, date_evenement desc, id);

create function public.securite_pin_horodater_modification()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
    new.date_modification := greatest(old.date_modification, statement_timestamp());
    return new;
end;
$$;

create trigger securite_pin_compte_horodatage
    before update on public.securite_pin_compte
    for each row execute function public.securite_pin_horodater_modification();

create function public.securite_pin_interdire_mutation_evenement()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
    raise exception 'Le journal PIN est en ajout seul.' using errcode = '55000';
end;
$$;

create trigger securite_pin_evenement_immuable
    before update or delete on public.securite_pin_evenement
    for each row execute function public.securite_pin_interdire_mutation_evenement();

create trigger securite_pin_evenement_vidage
    before truncate on public.securite_pin_evenement
    for each statement execute function public.securite_pin_interdire_mutation_evenement();

alter table public.securite_pin_compte enable row level security;
alter table public.securite_pin_evenement enable row level security;
revoke all on public.securite_pin_compte, public.securite_pin_evenement from public, anon, authenticated;
revoke all on function public.securite_pin_horodater_modification(),
    public.securite_pin_interdire_mutation_evenement() from public, anon, authenticated;

commit;
