-- VAO-SQL-030. Apply after SQL 28 and SQL 29.
-- The backend authorizes the read and locks the article before recording it.

begin;
set local search_path = pg_catalog, public;

create table public.vaovao_consultation (
    id_article uuid not null references public.vaovao_article(id) on delete restrict,
    id_compte uuid not null references public.compte_membre(id) on delete restrict,
    jour_local date not null,
    date_consultation timestamptz not null,
    constraint vaovao_consultation_pkey
        primary key (id_article, id_compte, jour_local) not deferrable,
    constraint vaovao_consultation_jour_check
        check (isfinite(date_consultation) and
            jour_local = (date_consultation at time zone 'Indian/Antananarivo')::date)
);

create index vaovao_consultation_compte_idx
    on public.vaovao_consultation (id_compte);

create trigger vaovao_consultation_immuable
    before update or delete on public.vaovao_consultation
    for each row execute function public.vaovao_interdire_mutation();

create trigger vaovao_consultation_vidage
    before truncate on public.vaovao_consultation
    for each statement execute function public.vaovao_interdire_mutation();

alter table public.vaovao_consultation enable row level security;
revoke all on public.vaovao_consultation from public, anon, authenticated;

commit;
