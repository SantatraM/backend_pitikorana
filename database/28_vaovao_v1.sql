-- VAOVAO V1 - VAO-DEV-001.2. Prepared for static review only.
-- Apply manually after explicit authorization and confirmation of the target.
-- Dependencies: public.compte_membre(id), public.langue(id), gen_random_uuid().
-- No seed, new role, SECURITY DEFINER function or change to another module.
-- The API authenticates the actor, checks ADMIN/PASTEUR and verifies the PIN.
-- All article/media mutations must lock the article first. Submission order:
-- snapshot, snapshot media, article transition, administrative event, commit.
-- One submission cycle per article and transaction. JSON block semantics,
-- depth limits and embedded media references are validated by the API.
-- Madagascar civil time uses the IANA name Indian/Antananarivo. The design's
-- Africa/Antananarivo label is not a timezone name in the local timezone data.

begin;
set local search_path = pg_catalog, public;

create table public.vaovao_categorie (
    id uuid primary key default gen_random_uuid(),
    code varchar(50) not null unique,
    ordre integer not null,
    actif boolean not null default true,
    constraint vaovao_categorie_code_check check (btrim(code) <> ''),
    constraint vaovao_categorie_ordre_check check (ordre > 0)
);
create index vaovao_categorie_active_ordre_idx
    on public.vaovao_categorie (actif, ordre, id);

create table public.vaovao_categorie_traduction (
    id uuid primary key default gen_random_uuid(),
    id_categorie uuid not null references public.vaovao_categorie(id) on delete restrict,
    id_langue uuid not null references public.langue(id) on delete restrict,
    libelle varchar(120) not null,
    constraint vaovao_categorie_traduction_unique unique (id_categorie, id_langue),
    constraint vaovao_categorie_libelle_check check (btrim(libelle) <> '')
);
create index vaovao_categorie_traduction_langue_idx
    on public.vaovao_categorie_traduction (id_langue);

create table public.vaovao_article (
    id uuid primary key default gen_random_uuid(),
    id_compte_auteur uuid not null references public.compte_membre(id) on delete restrict,
    titre varchar(200),
    resume varchar(1000),
    contenu jsonb,
    id_langue uuid references public.langue(id) on delete restrict,
    id_categorie uuid references public.vaovao_categorie(id) on delete restrict,
    statut varchar(20) not null default 'BROUILLON',
    revision integer not null default 1,
    numero_derniere_soumission integer,
    date_creation timestamptz not null default now(),
    date_modification timestamptz not null default now(),
    date_publication timestamptz,
    date_archivage_prevue timestamptz,
    date_archivage timestamptz,
    date_suppression timestamptz,
    id_compte_suppression uuid references public.compte_membre(id) on delete restrict,
    constraint vaovao_article_statut_check check (
        statut in ('BROUILLON', 'EN_ATTENTE', 'A_CORRIGER', 'REFUSE', 'PUBLIE', 'ARCHIVE')
    ),
    constraint vaovao_article_revision_check check (revision > 0),
    constraint vaovao_article_soumission_check check (
        (statut = 'BROUILLON' and numero_derniere_soumission is null)
        or (statut <> 'BROUILLON' and numero_derniere_soumission > 0
            and numero_derniere_soumission is not null)
    ),
    constraint vaovao_article_contenu_check check (
        contenu is null or coalesce(
            jsonb_typeof(contenu) = 'object'
            and contenu -> 'version' = '1'::jsonb
            and jsonb_typeof(contenu -> 'blocs') = 'array'
            and octet_length(contenu::text) <= 262144,
            false
        )
    ),
    constraint vaovao_article_modification_check check (date_modification >= date_creation),
    constraint vaovao_article_publication_check check (
        (statut in ('PUBLIE', 'ARCHIVE')
            and date_publication is not null and date_archivage_prevue is not null
            and date_publication >= date_creation
            and date_archivage_prevue > date_publication)
        or (statut not in ('PUBLIE', 'ARCHIVE')
            and date_publication is null and date_archivage_prevue is null)
    ),
    constraint vaovao_article_archivage_check check (
        (statut = 'ARCHIVE' and date_archivage is not null
            and date_archivage >= date_archivage_prevue)
        or (statut <> 'ARCHIVE' and date_archivage is null)
    ),
    constraint vaovao_article_suppression_check check (
        (date_suppression is null and id_compte_suppression is null)
        or (date_suppression is not null and id_compte_suppression is not null
            and date_suppression >= date_creation
            and (date_publication is null or date_suppression >= date_publication)
            and (date_archivage is null or date_suppression >= date_archivage))
    )
);
create index vaovao_article_auteur_modification_idx
    on public.vaovao_article (id_compte_auteur, date_modification desc, id desc)
    where date_suppression is null;
create index vaovao_article_statut_publication_idx
    on public.vaovao_article (statut, date_publication desc, id desc)
    where date_suppression is null;
create index vaovao_article_echeance_idx
    on public.vaovao_article (date_archivage_prevue, id)
    where statut = 'PUBLIE' and date_suppression is null;
-- Full FK indexes also cover retained, logically deleted articles.
create index vaovao_article_auteur_idx on public.vaovao_article (id_compte_auteur);
create index vaovao_article_langue_idx on public.vaovao_article (id_langue);
create index vaovao_article_categorie_idx on public.vaovao_article (id_categorie);
create index vaovao_article_suppression_compte_idx
    on public.vaovao_article (id_compte_suppression)
    where id_compte_suppression is not null;

create table public.vaovao_media (
    id uuid primary key default gen_random_uuid(),
    id_article uuid not null references public.vaovao_article(id) on delete restrict,
    type_media varchar(16) not null,
    type_mime varchar(40) not null,
    taille_octets bigint not null,
    cle_stockage text not null unique,
    nom_fichier varchar(255) not null,
    ordre smallint not null,
    texte_alternatif varchar(300),
    date_creation timestamptz not null default now(),
    date_retrait timestamptz,
    constraint vaovao_media_article_id_unique unique (id_article, id),
    constraint vaovao_media_format_check check (
        (type_media = 'IMAGE' and type_mime in ('image/jpeg', 'image/png', 'image/webp')
            and taille_octets between 1 and 5000000)
        or (type_media = 'PDF' and type_mime = 'application/pdf'
            and taille_octets between 1 and 10000000)
    ),
    constraint vaovao_media_cle_check check (btrim(cle_stockage) <> ''),
    constraint vaovao_media_nom_check check (btrim(nom_fichier) <> ''),
    constraint vaovao_media_ordre_check check (ordre between 1 and 10),
    constraint vaovao_media_alternatif_check check (
        type_media = 'IMAGE' or texte_alternatif is null
    ),
    constraint vaovao_media_retrait_check check (
        date_retrait is null or date_retrait >= date_creation
    )
);
-- Ten unique slots cap the ACTIVE copy. Historical files have no total cap.
create unique index vaovao_media_position_active_unique
    on public.vaovao_media (id_article, ordre) where date_retrait is null;

create table public.vaovao_soumission (
    id_article uuid not null references public.vaovao_article(id) on delete restrict,
    numero_soumission integer not null,
    revision_article integer not null,
    date_soumission timestamptz not null,
    titre varchar(200) not null,
    resume varchar(1000) not null,
    contenu jsonb not null,
    id_langue uuid not null references public.langue(id) on delete restrict,
    id_categorie uuid not null references public.vaovao_categorie(id) on delete restrict,
    primary key (id_article, numero_soumission),
    constraint vaovao_soumission_revision_unique unique (id_article, revision_article),
    constraint vaovao_soumission_numero_check check (numero_soumission > 0),
    constraint vaovao_soumission_revision_check check (revision_article > 0),
    constraint vaovao_soumission_titre_check check (btrim(titre) <> ''),
    constraint vaovao_soumission_resume_check check (btrim(resume) <> ''),
    constraint vaovao_soumission_contenu_check check (coalesce(
        jsonb_typeof(contenu) = 'object' and contenu -> 'version' = '1'::jsonb
        and case when jsonb_typeof(contenu -> 'blocs') = 'array'
            then jsonb_array_length(contenu -> 'blocs') between 1 and 200
            else false end
        and octet_length(contenu::text) <= 262144,
        false
    ))
);
create index vaovao_soumission_categorie_idx
    on public.vaovao_soumission (id_categorie, id_article, numero_soumission);
create index vaovao_soumission_langue_idx
    on public.vaovao_soumission (id_langue, id_article, numero_soumission);

alter table public.vaovao_article add constraint vaovao_article_soumission_fk
    foreign key (id, numero_derniere_soumission)
    references public.vaovao_soumission (id_article, numero_soumission) on delete restrict;

create table public.vaovao_soumission_media (
    id_article uuid not null,
    numero_soumission integer not null,
    id_media uuid not null,
    ordre smallint not null,
    texte_alternatif varchar(300),
    primary key (id_article, numero_soumission, id_media),
    constraint vaovao_soumission_media_soumission_fk
        foreign key (id_article, numero_soumission)
        references public.vaovao_soumission (id_article, numero_soumission) on delete restrict,
    constraint vaovao_soumission_media_article_fk foreign key (id_article, id_media)
        references public.vaovao_media (id_article, id) on delete restrict,
    constraint vaovao_soumission_media_position_unique
        unique (id_article, numero_soumission, ordre),
    constraint vaovao_soumission_media_ordre_check check (ordre between 1 and 10)
);
create index vaovao_soumission_media_usage_idx
    on public.vaovao_soumission_media (id_article, id_media);

create table public.vaovao_historique (
    id uuid primary key default gen_random_uuid(),
    id_article uuid not null references public.vaovao_article(id) on delete restrict,
    id_compte_acteur uuid references public.compte_membre(id) on delete restrict,
    numero_soumission integer,
    revision_article integer not null,
    action varchar(32) not null,
    statut_avant varchar(20) not null,
    statut_apres varchar(20) not null,
    motif text,
    date_action timestamptz not null,
    constraint vaovao_historique_soumission_fk
        foreign key (id_article, numero_soumission)
        references public.vaovao_soumission (id_article, numero_soumission) on delete restrict,
    constraint vaovao_historique_revision_check check (revision_article > 0),
    constraint vaovao_historique_numero_check check (
        numero_soumission is null or numero_soumission > 0
    ),
    constraint vaovao_historique_statuts_check check (
        statut_avant in ('BROUILLON', 'EN_ATTENTE', 'A_CORRIGER', 'REFUSE', 'PUBLIE', 'ARCHIVE')
        and statut_apres in ('BROUILLON', 'EN_ATTENTE', 'A_CORRIGER', 'REFUSE', 'PUBLIE', 'ARCHIVE')
    ),
    constraint vaovao_historique_action_check check (
        (action = 'SOUMISSION' and numero_soumission is not null
            and statut_avant in ('BROUILLON', 'A_CORRIGER', 'REFUSE') and statut_apres = 'EN_ATTENTE')
        or (action = 'PUBLICATION' and numero_soumission is not null
            and statut_avant = 'EN_ATTENTE' and statut_apres = 'PUBLIE')
        or (action = 'REFUS' and numero_soumission is not null
            and statut_avant = 'EN_ATTENTE' and statut_apres = 'REFUSE')
        or (action = 'CORRECTION' and numero_soumission is not null
            and statut_avant = 'EN_ATTENTE' and statut_apres = 'A_CORRIGER')
        or (action = 'SUPPRESSION' and statut_avant = statut_apres
            and ((statut_avant = 'BROUILLON' and numero_soumission is null)
                or (statut_avant <> 'BROUILLON' and numero_soumission is not null)))
        or (action = 'ARCHIVAGE' and numero_soumission is not null
            and statut_avant = 'PUBLIE' and statut_apres = 'ARCHIVE')
    ),
    constraint vaovao_historique_acteur_check check (
        (action = 'ARCHIVAGE' and id_compte_acteur is null)
        or (action <> 'ARCHIVAGE' and id_compte_acteur is not null)
    ),
    constraint vaovao_historique_motif_check check (
        action not in ('REFUS', 'CORRECTION') or (motif is not null and btrim(motif) <> '')
    )
);
-- Revision is context, not an event identity. Several events may share it.
create unique index vaovao_historique_soumission_unique
    on public.vaovao_historique (id_article, numero_soumission) where action = 'SOUMISSION';
create unique index vaovao_historique_decision_unique
    on public.vaovao_historique (id_article, numero_soumission)
    where action in ('PUBLICATION', 'REFUS', 'CORRECTION');
create unique index vaovao_historique_suppression_unique
    on public.vaovao_historique (id_article) where action = 'SUPPRESSION';
create unique index vaovao_historique_archivage_unique
    on public.vaovao_historique (id_article) where action = 'ARCHIVAGE';
create index vaovao_historique_article_date_idx
    on public.vaovao_historique (id_article, date_action, id);
create index vaovao_historique_article_soumission_idx
    on public.vaovao_historique (id_article, numero_soumission);
create index vaovao_historique_acteur_idx on public.vaovao_historique (id_compte_acteur)
    where id_compte_acteur is not null;

-- Ordinary invoker trigger functions. No privilege escalation is introduced.
create function public.vaovao_interdire_mutation() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
begin
    raise exception 'VAOVAO_IMMUTABLE: operation % interdite sur %', TG_OP, TG_TABLE_NAME
        using errcode = '23514';
end;
$$;

create function public.vaovao_verifier_soumission() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    article public.vaovao_article%rowtype;
begin
    select * into article from public.vaovao_article where id = NEW.id_article for update;
    if not found then
        raise exception 'VAOVAO_ARTICLE_INCONNU' using errcode = '23503';
    end if;
    if article.date_suppression is not null
        or article.statut not in ('BROUILLON', 'A_CORRIGER', 'REFUSE')
        or NEW.numero_soumission <> coalesce(article.numero_derniere_soumission, 0) + 1
        or NEW.revision_article <> article.revision + 1 then
        raise exception 'VAOVAO_SOUMISSION_INVALIDE' using errcode = '23514';
    end if;
    if row(NEW.titre, NEW.resume, NEW.contenu, NEW.id_langue, NEW.id_categorie)
        is distinct from row(article.titre, article.resume, article.contenu,
            article.id_langue, article.id_categorie)
        or NEW.date_soumission < article.date_modification then
        raise exception 'VAOVAO_COPIE_DIVERGENTE' using errcode = '23514';
    end if;
    perform 1 from public.langue where id = NEW.id_langue and lower(code) in ('fr', 'mg')
        for share;
    if not found then
        raise exception 'VAOVAO_LANGUE_INVALIDE' using errcode = '23514';
    end if;
    perform 1 from public.vaovao_categorie where id = NEW.id_categorie and actif for share;
    if not found then
        raise exception 'VAOVAO_CATEGORIE_INACTIVE' using errcode = '23514';
    end if;
    return NEW;
end;
$$;

create function public.vaovao_verifier_media() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    article public.vaovao_article%rowtype;
begin
    select * into article from public.vaovao_article where id = NEW.id_article for update;
    if not found then
        raise exception 'VAOVAO_ARTICLE_INCONNU' using errcode = '23503';
    end if;
    if article.date_suppression is not null
        or article.statut not in ('BROUILLON', 'A_CORRIGER', 'REFUSE')
        or exists (select 1 from public.vaovao_soumission
            where id_article = article.id
                and numero_soumission = coalesce(article.numero_derniere_soumission, 0) + 1) then
        raise exception 'VAOVAO_MEDIAS_VERROUILLES' using errcode = '23514';
    end if;
    if TG_OP = 'INSERT' then
        if NEW.date_retrait is not null or NEW.date_creation < article.date_creation then
            raise exception 'VAOVAO_MEDIA_INVALIDE' using errcode = '23514';
        end if;
    else
        if OLD.date_retrait is not null
            or row(NEW.id, NEW.id_article, NEW.type_media, NEW.type_mime,
                NEW.taille_octets, NEW.cle_stockage, NEW.nom_fichier, NEW.date_creation)
            is distinct from row(OLD.id, OLD.id_article, OLD.type_media, OLD.type_mime,
                OLD.taille_octets, OLD.cle_stockage, OLD.nom_fichier, OLD.date_creation) then
            raise exception 'VAOVAO_IDENTITE_MEDIA_IMMUABLE' using errcode = '23514';
        end if;
    end if;
    return NEW;
end;
$$;

create function public.vaovao_verifier_reference_media() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    article public.vaovao_article%rowtype;
    media public.vaovao_media%rowtype;
begin
    select * into article from public.vaovao_article where id = NEW.id_article for update;
    if not found then
        raise exception 'VAOVAO_ARTICLE_INCONNU' using errcode = '23503';
    end if;
    if article.date_suppression is not null
        or article.statut not in ('BROUILLON', 'A_CORRIGER', 'REFUSE')
        or NEW.numero_soumission <> coalesce(article.numero_derniere_soumission, 0) + 1 then
        raise exception 'VAOVAO_SOUMISSION_SCELLEE' using errcode = '23514';
    end if;
    perform 1 from public.vaovao_soumission
        where id_article = article.id and numero_soumission = NEW.numero_soumission
            and revision_article = article.revision + 1;
    if not found then
        raise exception 'VAOVAO_SOUMISSION_INVALIDE' using errcode = '23514';
    end if;
    select * into media from public.vaovao_media
        where id_article = article.id and id = NEW.id_media and date_retrait is null;
    if not found then
        raise exception 'VAOVAO_MEDIA_INVALIDE' using errcode = '23514';
    end if;
    if row(NEW.ordre, NEW.texte_alternatif)
        is distinct from row(media.ordre, media.texte_alternatif) then
        raise exception 'VAOVAO_REFERENCE_MEDIA_DIVERGENTE' using errcode = '23514';
    end if;
    return NEW;
end;
$$;

create function public.vaovao_verifier_article() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    soumission public.vaovao_soumission%rowtype;
begin
    if NEW.id_langue is not null then
        perform 1 from public.langue where id = NEW.id_langue and lower(code) in ('fr', 'mg');
        if not found then
            raise exception 'VAOVAO_LANGUE_INVALIDE' using errcode = '23514';
        end if;
    end if;
    if TG_OP = 'INSERT' then
        if NEW.statut <> 'BROUILLON' or NEW.revision <> 1
            or NEW.numero_derniere_soumission is not null or NEW.date_suppression is not null then
            raise exception 'VAOVAO_CREATION_INVALIDE' using errcode = '23514';
        end if;
        return NEW;
    end if;
    if OLD.date_suppression is not null then
        raise exception 'VAOVAO_ARTICLE_SUPPRIME' using errcode = '23514';
    end if;
    if row(NEW.id, NEW.id_compte_auteur, NEW.date_creation)
        is distinct from row(OLD.id, OLD.id_compte_auteur, OLD.date_creation)
        or NEW.revision <> OLD.revision + 1
        or NEW.date_modification < OLD.date_modification then
        raise exception 'VAOVAO_REVISION_INVALIDE' using errcode = '23514';
    end if;
    if NEW.date_suppression is not null then
        if row(NEW.titre, NEW.resume, NEW.contenu, NEW.id_langue, NEW.id_categorie,
            NEW.statut, NEW.numero_derniere_soumission, NEW.date_publication,
            NEW.date_archivage_prevue, NEW.date_archivage)
            is distinct from row(OLD.titre, OLD.resume, OLD.contenu, OLD.id_langue, OLD.id_categorie,
                OLD.statut, OLD.numero_derniere_soumission, OLD.date_publication,
                OLD.date_archivage_prevue, OLD.date_archivage)
            or NEW.date_suppression <> NEW.date_modification then
            raise exception 'VAOVAO_SUPPRESSION_INVALIDE' using errcode = '23514';
        end if;
        return NEW;
    end if;
    if OLD.statut not in ('BROUILLON', 'A_CORRIGER', 'REFUSE')
        and row(NEW.titre, NEW.resume, NEW.contenu, NEW.id_langue, NEW.id_categorie)
        is distinct from row(OLD.titre, OLD.resume, OLD.contenu, OLD.id_langue, OLD.id_categorie) then
        raise exception 'VAOVAO_CONTENU_VERROUILLE' using errcode = '23514';
    end if;
    if NEW.statut = OLD.statut then
        if OLD.statut not in ('BROUILLON', 'A_CORRIGER', 'REFUSE')
            or NEW.numero_derniere_soumission is distinct from OLD.numero_derniere_soumission
            or row(NEW.date_publication, NEW.date_archivage_prevue, NEW.date_archivage)
            is distinct from row(OLD.date_publication, OLD.date_archivage_prevue, OLD.date_archivage)
            or exists (select 1 from public.vaovao_soumission where id_article = OLD.id
                and numero_soumission = coalesce(OLD.numero_derniere_soumission, 0) + 1) then
            raise exception 'VAOVAO_CYCLE_INVALIDE' using errcode = '23514';
        end if;
        return NEW;
    end if;
    if NEW.statut = 'EN_ATTENTE' and OLD.statut in ('BROUILLON', 'A_CORRIGER', 'REFUSE') then
        if NEW.numero_derniere_soumission is distinct from
            coalesce(OLD.numero_derniere_soumission, 0) + 1 then
            raise exception 'VAOVAO_NUMERO_SOUMISSION_INVALIDE' using errcode = '23514';
        end if;
        select * into soumission from public.vaovao_soumission
            where id_article = OLD.id and numero_soumission = NEW.numero_derniere_soumission;
        if not found then
            raise exception 'VAOVAO_SOUMISSION_MANQUANTE' using errcode = '23514';
        end if;
        if row(soumission.titre, soumission.resume, soumission.contenu,
            soumission.id_langue, soumission.id_categorie, soumission.revision_article,
            soumission.date_soumission)
            is distinct from row(NEW.titre, NEW.resume, NEW.contenu,
                NEW.id_langue, NEW.id_categorie, NEW.revision, NEW.date_modification) then
            raise exception 'VAOVAO_COPIE_DIVERGENTE' using errcode = '23514';
        end if;
        -- All active files, including attachments outside the JSON, are frozen.
        if exists (
            select 1 from public.vaovao_media m
            where m.id_article = OLD.id and m.date_retrait is null
                and not exists (select 1 from public.vaovao_soumission_media sm
                    where sm.id_article = m.id_article and sm.id_media = m.id
                        and sm.numero_soumission = NEW.numero_derniere_soumission)
        ) or exists (
            select 1 from public.vaovao_soumission_media sm
            join public.vaovao_media m on m.id_article = sm.id_article and m.id = sm.id_media
            where sm.id_article = OLD.id and sm.numero_soumission = NEW.numero_derniere_soumission
                and (m.date_retrait is not null
                    or row(sm.ordre, sm.texte_alternatif)
                        is distinct from row(m.ordre, m.texte_alternatif))
        ) then
            raise exception 'VAOVAO_MEDIAS_INCOMPLETS' using errcode = '23514';
        end if;
    elsif OLD.statut = 'EN_ATTENTE' and NEW.statut in ('PUBLIE', 'REFUSE', 'A_CORRIGER') then
        if NEW.numero_derniere_soumission is distinct from OLD.numero_derniere_soumission then
            raise exception 'VAOVAO_DECISION_INVALIDE' using errcode = '23514';
        end if;
    elsif OLD.statut = 'PUBLIE' and NEW.statut = 'ARCHIVE' then
        if NEW.numero_derniere_soumission is distinct from OLD.numero_derniere_soumission
            or row(NEW.date_publication, NEW.date_archivage_prevue)
                is distinct from row(OLD.date_publication, OLD.date_archivage_prevue) then
            raise exception 'VAOVAO_ARCHIVAGE_INVALIDE' using errcode = '23514';
        end if;
    else
        raise exception 'VAOVAO_TRANSITION_INTERDITE' using errcode = '23514';
    end if;
    if NEW.statut = 'PUBLIE' and (
        NEW.date_publication is distinct from NEW.date_modification
        or NEW.date_archivage_prevue is distinct from
            (((NEW.date_publication at time zone 'Indian/Antananarivo') + interval '6 months')
                at time zone 'Indian/Antananarivo')
    ) then
        raise exception 'VAOVAO_ECHEANCE_INVALIDE' using errcode = '23514';
    end if;
    if NEW.statut = 'ARCHIVE' and NEW.date_archivage is distinct from NEW.date_modification then
        raise exception 'VAOVAO_DATE_ARCHIVAGE_INVALIDE' using errcode = '23514';
    end if;
    return NEW;
end;
$$;

create function public.vaovao_verifier_evenement() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    article public.vaovao_article%rowtype;
begin
    select * into article from public.vaovao_article where id = NEW.id_article for update;
    if not found then
        raise exception 'VAOVAO_ARTICLE_INCONNU' using errcode = '23503';
    end if;
    if NEW.revision_article <> article.revision or NEW.statut_apres <> article.statut
        or NEW.numero_soumission is distinct from article.numero_derniere_soumission
        or NEW.date_action is distinct from article.date_modification then
        raise exception 'VAOVAO_EVENEMENT_DIVERGENT' using errcode = '23514';
    end if;
    if (NEW.action = 'SUPPRESSION' and (article.date_suppression is null
            or NEW.id_compte_acteur is distinct from article.id_compte_suppression))
        or (NEW.action <> 'SUPPRESSION' and article.date_suppression is not null)
        or (NEW.action = 'SOUMISSION' and NEW.id_compte_acteur <> article.id_compte_auteur) then
        raise exception 'VAOVAO_EVENEMENT_INVALIDE' using errcode = '23514';
    end if;
    return NEW;
end;
$$;

-- Deferred checks require a completed submission and its event at commit.
-- They cannot leave an unsealed snapshot for a later transaction to populate.
create function public.vaovao_verifier_scellement() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
begin
    perform 1 from public.vaovao_article
        where id = NEW.id_article and numero_derniere_soumission = NEW.numero_soumission
            and revision >= NEW.revision_article and statut <> 'BROUILLON'
        for update;
    if not found or not exists (
        select 1 from public.vaovao_historique
        where id_article = NEW.id_article and numero_soumission = NEW.numero_soumission
            and action = 'SOUMISSION' and revision_article = NEW.revision_article
            and date_action = NEW.date_soumission
    ) then
        raise exception 'VAOVAO_SCELLEMENT_INCOMPLET' using errcode = '23514';
    end if;
    return null;
end;
$$;

create function public.vaovao_exiger_evenement() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    action_attendue text;
begin
    if OLD.date_suppression is null and NEW.date_suppression is not null then
        action_attendue := 'SUPPRESSION';
    elsif OLD.statut is distinct from NEW.statut then
        action_attendue := case NEW.statut
            when 'EN_ATTENTE' then 'SOUMISSION'
            when 'PUBLIE' then 'PUBLICATION'
            when 'REFUSE' then 'REFUS'
            when 'A_CORRIGER' then 'CORRECTION'
            when 'ARCHIVE' then 'ARCHIVAGE'
        end;
    else
        return null;
    end if;
    if not exists (select 1 from public.vaovao_historique
        where id_article = NEW.id and revision_article = NEW.revision
            and action = action_attendue and statut_avant = OLD.statut
            and statut_apres = NEW.statut
            and numero_soumission is not distinct from NEW.numero_derniere_soumission
            and date_action = NEW.date_modification) then
        raise exception 'VAOVAO_EVENEMENT_MANQUANT' using errcode = '23514';
    end if;
    return null;
end;
$$;

create trigger vaovao_article_verification before insert or update on public.vaovao_article
    for each row execute function public.vaovao_verifier_article();
create trigger vaovao_media_verification before insert or update on public.vaovao_media
    for each row execute function public.vaovao_verifier_media();
create trigger vaovao_soumission_verification before insert on public.vaovao_soumission
    for each row execute function public.vaovao_verifier_soumission();
create trigger vaovao_reference_verification before insert on public.vaovao_soumission_media
    for each row execute function public.vaovao_verifier_reference_media();
create trigger vaovao_evenement_verification before insert on public.vaovao_historique
    for each row execute function public.vaovao_verifier_evenement();

create constraint trigger vaovao_soumission_scellement
    after insert on public.vaovao_soumission deferrable initially deferred
    for each row execute function public.vaovao_verifier_scellement();
create constraint trigger vaovao_article_evenement
    after update on public.vaovao_article deferrable initially deferred
    for each row execute function public.vaovao_exiger_evenement();

create trigger vaovao_article_suppression_physique before delete on public.vaovao_article
    for each row execute function public.vaovao_interdire_mutation();
create trigger vaovao_media_suppression_physique before delete on public.vaovao_media
    for each row execute function public.vaovao_interdire_mutation();
create trigger vaovao_soumission_immuable before update or delete on public.vaovao_soumission
    for each row execute function public.vaovao_interdire_mutation();
create trigger vaovao_reference_immuable before update or delete on public.vaovao_soumission_media
    for each row execute function public.vaovao_interdire_mutation();
create trigger vaovao_historique_immuable before update or delete on public.vaovao_historique
    for each row execute function public.vaovao_interdire_mutation();
create trigger vaovao_article_vidage before truncate on public.vaovao_article
    for each statement execute function public.vaovao_interdire_mutation();
create trigger vaovao_media_vidage before truncate on public.vaovao_media
    for each statement execute function public.vaovao_interdire_mutation();
create trigger vaovao_soumission_vidage before truncate on public.vaovao_soumission
    for each statement execute function public.vaovao_interdire_mutation();
create trigger vaovao_reference_vidage before truncate on public.vaovao_soumission_media
    for each statement execute function public.vaovao_interdire_mutation();
create trigger vaovao_historique_vidage before truncate on public.vaovao_historique
    for each statement execute function public.vaovao_interdire_mutation();

-- Same trust boundary as migrations 24-26: no public/PostgREST access.
-- No policy grants article/history/media access to client roles.
-- Backend owner/BYPASSRLS access does not establish an end-user identity.
-- The API must check visibility on EVERY read, including historic media and
-- journal-only access after logical deletion; files stay private in storage.
-- Table owners/privileged SQL roles can disable protections. These triggers
-- protect ordinary DML, not a database administrator or a compromised owner.
alter table public.vaovao_categorie enable row level security;
alter table public.vaovao_categorie_traduction enable row level security;
alter table public.vaovao_article enable row level security;
alter table public.vaovao_media enable row level security;
alter table public.vaovao_soumission enable row level security;
alter table public.vaovao_soumission_media enable row level security;
alter table public.vaovao_historique enable row level security;
revoke all on public.vaovao_categorie, public.vaovao_categorie_traduction,
    public.vaovao_article, public.vaovao_media, public.vaovao_soumission,
    public.vaovao_soumission_media, public.vaovao_historique
    from public, anon, authenticated;
revoke all on function public.vaovao_interdire_mutation(),
    public.vaovao_verifier_soumission(), public.vaovao_verifier_media(),
    public.vaovao_verifier_reference_media(), public.vaovao_verifier_article(),
    public.vaovao_verifier_evenement(), public.vaovao_verifier_scellement(),
    public.vaovao_exiger_evenement() from public, anon, authenticated;

commit;
