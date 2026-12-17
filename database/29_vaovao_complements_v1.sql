-- VAO-SQL-029. Requires 28_vaovao_v1.sql.
-- The backend authenticates accounts, authorizes managers and verifies the PIN.
-- Lock order for writes: article, then comment / period / notification.

begin;
set local search_path = pg_catalog, public;

create table public.vaovao_commentaire (
    id uuid primary key default gen_random_uuid(),
    id_article uuid not null references public.vaovao_article(id) on delete restrict,
    id_compte_auteur uuid not null references public.compte_membre(id) on delete restrict,
    cle_requete uuid not null,
    contenu text not null,
    etat varchar(16) not null default 'A_MODERER',
    revision integer not null default 1 check (revision > 0),
    date_publication timestamptz not null default statement_timestamp(),
    date_modification timestamptz not null default statement_timestamp(),
    unique (id_article, id),
    unique (id_compte_auteur, cle_requete),
    check (etat in ('A_MODERER', 'VALIDE', 'MASQUE')),
    check (char_length(contenu) between 1 and 2000
        and contenu = btrim(contenu,
            U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
        and contenu collate "C" !~ U&'[\0001-\0008\000B-\001F\007F]'),
    check (isfinite(date_publication) and isfinite(date_modification)
        and date_modification >= date_publication)
);

create index vaovao_commentaire_visible_idx
    on public.vaovao_commentaire (id_article, date_publication, id)
    where etat in ('A_MODERER', 'VALIDE');
create index vaovao_commentaire_moderation_idx
    on public.vaovao_commentaire (id_article, etat, date_publication, id);

create table public.vaovao_commentaire_historique (
    id uuid primary key default gen_random_uuid(),
    id_article uuid not null,
    id_commentaire uuid not null,
    id_compte_acteur uuid not null references public.compte_membre(id) on delete restrict,
    revision_commentaire integer not null check (revision_commentaire > 0),
    action varchar(16) not null,
    etat_avant varchar(16),
    etat_apres varchar(16) not null,
    motif text,
    date_action timestamptz not null check (isfinite(date_action)),
    foreign key (id_article, id_commentaire)
        references public.vaovao_commentaire (id_article, id) on delete restrict,
    unique (id_commentaire, revision_commentaire),
    check (motif is null or (char_length(motif) between 1 and 1000
        and motif = btrim(motif,
            U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
        and motif collate "C" !~ U&'[\0001-\0008\000B-\001F\007F]')),
    check ((
        (action = 'PUBLICATION' and revision_commentaire = 1
            and etat_avant is null and etat_apres = 'A_MODERER' and motif is null)
        or (action = 'VALIDATION' and revision_commentaire > 1
            and etat_avant = 'A_MODERER' and etat_apres = 'VALIDE')
        or (action = 'MASQUAGE' and revision_commentaire > 1
            and etat_avant in ('A_MODERER', 'VALIDE') and etat_apres = 'MASQUE')
    ) is true)
);

create index vaovao_commentaire_historique_date_idx
    on public.vaovao_commentaire_historique (id_article, id_commentaire, date_action, id);
create index vaovao_commentaire_historique_acteur_idx
    on public.vaovao_commentaire_historique (id_compte_acteur);

create table public.vaovao_mise_en_avant (
    id_article uuid primary key references public.vaovao_article(id) on delete restrict,
    revision integer not null default 1 check (revision > 0),
    date_debut timestamptz not null,
    date_fin timestamptz not null,
    date_arret timestamptz,
    id_compte_gestionnaire uuid not null references public.compte_membre(id) on delete restrict,
    date_modification timestamptz not null default statement_timestamp(),
    check (isfinite(date_debut) and isfinite(date_fin) and date_fin > date_debut),
    check (isfinite(date_modification) and (date_arret is null or date_arret = date_modification))
);

-- Active window: date_debut <= instant AND instant < date_fin.
-- Readers must also require PUBLIE and an article without date_suppression.
create index vaovao_mise_en_avant_periode_idx
    on public.vaovao_mise_en_avant (date_debut, date_fin, id_article) where date_arret is null;
create index vaovao_mise_en_avant_gestionnaire_idx
    on public.vaovao_mise_en_avant (id_compte_gestionnaire);

create table public.vaovao_mise_en_avant_historique (
    id uuid primary key default gen_random_uuid(),
    id_article uuid not null references public.vaovao_mise_en_avant(id_article) on delete restrict,
    revision_mise_en_avant integer not null check (revision_mise_en_avant > 0),
    revision_article integer not null check (revision_article > 0),
    action varchar(20) not null,
    id_compte_acteur uuid references public.compte_membre(id) on delete restrict,
    date_debut timestamptz not null,
    date_fin timestamptz not null,
    ancien_debut timestamptz,
    ancienne_fin timestamptz,
    date_action timestamptz not null check (isfinite(date_action)),
    unique (id_article, revision_mise_en_avant),
    check (isfinite(date_debut) and isfinite(date_fin) and date_fin > date_debut),
    check ((ancien_debut is null and ancienne_fin is null)
        or (ancien_debut is not null and ancienne_fin is not null
            and isfinite(ancien_debut) and isfinite(ancienne_fin) and ancienne_fin > ancien_debut)),
    check ((action in ('PROGRAMMATION', 'ARRET') and id_compte_acteur is not null)
        or (action in ('FIN_ARCHIVAGE', 'FIN_SUPPRESSION') and id_compte_acteur is null))
);

create index vaovao_mise_en_avant_historique_date_idx
    on public.vaovao_mise_en_avant_historique (id_article, date_action, id);
create index vaovao_mise_en_avant_historique_acteur_idx
    on public.vaovao_mise_en_avant_historique (id_compte_acteur) where id_compte_acteur is not null;

-- In the editorial transaction, use the source event's date_action as
-- date_creation if it is later than the current statement timestamp.
create table public.vaovao_notification (
    id uuid primary key default gen_random_uuid(),
    id_evenement uuid not null references public.vaovao_historique(id) on delete restrict,
    id_compte_destinataire uuid not null references public.compte_membre(id) on delete restrict,
    date_creation timestamptz not null default statement_timestamp(),
    date_lecture timestamptz,
    revision integer not null default 1 check (revision > 0),
    unique (id_evenement, id_compte_destinataire),
    check (isfinite(date_creation)
        and (date_lecture is null or (isfinite(date_lecture) and date_lecture >= date_creation)))
);

create index vaovao_notification_destinataire_date_idx
    on public.vaovao_notification (id_compte_destinataire, date_creation desc, id desc);
create index vaovao_notification_non_lue_idx
    on public.vaovao_notification (id_compte_destinataire, date_creation desc, id desc)
    where date_lecture is null;

create function public.vaovao_verifier_commentaire() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    article public.vaovao_article%rowtype;
begin
    select * into article from public.vaovao_article where id = NEW.id_article for update;
    if not found or article.date_suppression is not null
        or article.statut not in ('PUBLIE', 'ARCHIVE') then
        raise exception 'VAOVAO_COMMENTAIRE_ARTICLE_INELIGIBLE' using errcode = '23514';
    end if;
    if TG_OP = 'INSERT' then
        if article.statut <> 'PUBLIE' or NEW.etat <> 'A_MODERER' or NEW.revision <> 1
            or NEW.date_publication <> NEW.date_modification then
            raise exception 'VAOVAO_COMMENTAIRE_CREATION_INVALIDE' using errcode = '23514';
        end if;
    elsif row(NEW.id, NEW.id_article, NEW.id_compte_auteur, NEW.cle_requete,
              NEW.contenu, NEW.date_publication)
        is distinct from row(OLD.id, OLD.id_article, OLD.id_compte_auteur, OLD.cle_requete,
                             OLD.contenu, OLD.date_publication)
        or NEW.revision <> OLD.revision + 1
        or NEW.date_modification <= OLD.date_modification
        or not ((OLD.etat = 'A_MODERER' and NEW.etat in ('VALIDE', 'MASQUE'))
            or (OLD.etat = 'VALIDE' and NEW.etat = 'MASQUE')) then
        raise exception 'VAOVAO_COMMENTAIRE_TRANSITION_INVALIDE' using errcode = '23514';
    end if;
    return NEW;
end;
$$;

create function public.vaovao_verifier_evenement_commentaire() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    commentaire public.vaovao_commentaire%rowtype;
begin
    select * into commentaire from public.vaovao_commentaire
        where id = NEW.id_commentaire and id_article = NEW.id_article for update;
    if not found or NEW.revision_commentaire <> commentaire.revision
        or NEW.etat_apres <> commentaire.etat
        or NEW.date_action <> commentaire.date_modification
        or (NEW.action = 'PUBLICATION' and NEW.id_compte_acteur <> commentaire.id_compte_auteur) then
        raise exception 'VAOVAO_COMMENTAIRE_EVENEMENT_DIVERGENT' using errcode = '23514';
    end if;
    return NEW;
end;
$$;

create function public.vaovao_exiger_evenement_commentaire() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    etat_precedent varchar(16);
begin
    if TG_OP = 'UPDATE' then etat_precedent := OLD.etat; end if;
    if not exists (
        select 1 from public.vaovao_commentaire_historique h
        where h.id_article = NEW.id_article and h.id_commentaire = NEW.id
            and h.revision_commentaire = NEW.revision and h.etat_apres = NEW.etat
            and h.etat_avant is not distinct from etat_precedent
            and h.date_action = NEW.date_modification
    ) then
        raise exception 'VAOVAO_COMMENTAIRE_EVENEMENT_MANQUANT' using errcode = '23514';
    end if;
    return null;
end;
$$;

create function public.vaovao_verifier_mise_en_avant() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    article public.vaovao_article%rowtype;
begin
    select * into article from public.vaovao_article where id = NEW.id_article for update;
    if not found then
        raise exception 'VAOVAO_MISE_EN_AVANT_ARTICLE_INCONNU' using errcode = '23503';
    end if;
    if TG_OP = 'INSERT' then
        if NEW.revision <> 1 or NEW.date_arret is not null then
            raise exception 'VAOVAO_MISE_EN_AVANT_CREATION_INVALIDE' using errcode = '23514';
        end if;
    elsif NEW.id_article <> OLD.id_article or NEW.revision <> OLD.revision + 1
        or NEW.date_modification <= OLD.date_modification then
        raise exception 'VAOVAO_MISE_EN_AVANT_REVISION_INVALIDE' using errcode = '23514';
    end if;
    if NEW.date_arret is null then
        if article.statut <> 'PUBLIE' or article.date_suppression is not null
            or NEW.date_fin <= statement_timestamp() then
            raise exception 'VAOVAO_MISE_EN_AVANT_PERIODE_INVALIDE' using errcode = '23514';
        end if;
    elsif TG_OP = 'UPDATE' then
        if OLD.date_arret is not null or NEW.date_debut <> OLD.date_debut
            or NEW.date_fin <> OLD.date_fin
            or ((article.statut = 'ARCHIVE' or article.date_suppression is not null)
                and NEW.id_compte_gestionnaire <> OLD.id_compte_gestionnaire) then
            raise exception 'VAOVAO_MISE_EN_AVANT_ARRET_INVALIDE' using errcode = '23514';
        end if;
    end if;
    return NEW;
end;
$$;

create function public.vaovao_verifier_evenement_mise_en_avant() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    article public.vaovao_article%rowtype;
    periode public.vaovao_mise_en_avant%rowtype;
    action_attendue varchar(20);
begin
    select * into article from public.vaovao_article where id = NEW.id_article for update;
    select * into periode from public.vaovao_mise_en_avant where id_article = NEW.id_article for update;
    if not found or NEW.revision_mise_en_avant <> periode.revision
        or NEW.revision_article <> article.revision
        or NEW.date_debut <> periode.date_debut or NEW.date_fin <> periode.date_fin
        or NEW.date_action <> periode.date_modification then
        raise exception 'VAOVAO_MISE_EN_AVANT_EVENEMENT_DIVERGENT' using errcode = '23514';
    end if;
    action_attendue := case
        when periode.date_arret is null then 'PROGRAMMATION'
        when article.date_suppression is not null then 'FIN_SUPPRESSION'
        when article.statut = 'ARCHIVE' then 'FIN_ARCHIVAGE'
        else 'ARRET'
    end;
    if NEW.action <> action_attendue
        or (NEW.action in ('PROGRAMMATION', 'ARRET')
            and NEW.id_compte_acteur is distinct from periode.id_compte_gestionnaire) then
        raise exception 'VAOVAO_MISE_EN_AVANT_EVENEMENT_INVALIDE' using errcode = '23514';
    end if;
    return NEW;
end;
$$;

create function public.vaovao_exiger_evenement_mise_en_avant() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    debut_precedent timestamptz;
    fin_precedente timestamptz;
begin
    if TG_OP = 'UPDATE' and NEW.date_arret is null then
        debut_precedent := OLD.date_debut;
        fin_precedente := OLD.date_fin;
    end if;
    if not exists (
        select 1 from public.vaovao_mise_en_avant_historique h
        where h.id_article = NEW.id_article and h.revision_mise_en_avant = NEW.revision
            and h.date_action = NEW.date_modification
            and h.ancien_debut is not distinct from debut_precedent
            and h.ancienne_fin is not distinct from fin_precedente
            and ((NEW.date_arret is null and h.action = 'PROGRAMMATION')
                or (NEW.date_arret is not null and h.action in ('ARRET', 'FIN_ARCHIVAGE', 'FIN_SUPPRESSION')))
    ) then
        raise exception 'VAOVAO_MISE_EN_AVANT_EVENEMENT_MANQUANT' using errcode = '23514';
    end if;
    return null;
end;
$$;

create function public.vaovao_clore_mise_en_avant_article() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    periode public.vaovao_mise_en_avant%rowtype;
begin
    update public.vaovao_mise_en_avant
        set revision = revision + 1,
            date_arret = greatest(NEW.date_modification, date_modification + interval '1 microsecond'),
            date_modification = greatest(NEW.date_modification, date_modification + interval '1 microsecond')
        where id_article = NEW.id and date_arret is null
        returning * into periode;
    if found then
        insert into public.vaovao_mise_en_avant_historique (
            id_article, revision_mise_en_avant, revision_article, action, id_compte_acteur,
            date_debut, date_fin, date_action
        ) values (
            NEW.id, periode.revision, NEW.revision,
            case when NEW.date_suppression is not null then 'FIN_SUPPRESSION' else 'FIN_ARCHIVAGE' end,
            null, periode.date_debut, periode.date_fin, periode.date_modification
        );
    end if;
    return null;
end;
$$;

create function public.vaovao_verifier_notification() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
    evenement public.vaovao_historique%rowtype;
    article public.vaovao_article%rowtype;
begin
    if TG_OP = 'UPDATE' then
        if row(NEW.id, NEW.id_evenement, NEW.id_compte_destinataire, NEW.date_creation)
            is distinct from row(OLD.id, OLD.id_evenement, OLD.id_compte_destinataire, OLD.date_creation)
            or OLD.date_lecture is not null or NEW.date_lecture is null
            or NEW.revision <> OLD.revision + 1 then
            raise exception 'VAOVAO_NOTIFICATION_LECTURE_INVALIDE' using errcode = '23514';
        end if;
    elsif NEW.revision <> 1 or NEW.date_lecture is not null then
        raise exception 'VAOVAO_NOTIFICATION_CREATION_INVALIDE' using errcode = '23514';
    end if;
    select * into evenement from public.vaovao_historique where id = NEW.id_evenement;
    if not found or evenement.action not in ('SOUMISSION', 'PUBLICATION', 'REFUS', 'CORRECTION') then
        raise exception 'VAOVAO_NOTIFICATION_EVENEMENT_INVALIDE' using errcode = '23514';
    end if;
    select * into article from public.vaovao_article where id = evenement.id_article for share;
    if not found or article.date_suppression is not null or article.statut = 'BROUILLON'
        or NEW.date_creation < evenement.date_action then
        raise exception 'VAOVAO_NOTIFICATION_ARTICLE_INVALIDE' using errcode = '23514';
    end if;
    if evenement.action = 'SOUMISSION' then
        if not exists (
            select 1 from public.compte_membre c
            join public.role r on r.id = c.id_role
            join public.statut_compte_membre s on s.id = c.id_statut_compte
            where c.id = NEW.id_compte_destinataire and r.code in ('ADMIN', 'PASTEUR') and s.code = 'ACTIF'
        ) then
            raise exception 'VAOVAO_NOTIFICATION_DESTINATAIRE_INVALIDE' using errcode = '23514';
        end if;
    elsif NEW.id_compte_destinataire <> article.id_compte_auteur then
        raise exception 'VAOVAO_NOTIFICATION_DESTINATAIRE_INVALIDE' using errcode = '23514';
    end if;
    return NEW;
end;
$$;

create trigger vaovao_commentaire_verification before insert or update on public.vaovao_commentaire
    for each row execute function public.vaovao_verifier_commentaire();
create trigger vaovao_commentaire_evenement_verification before insert on public.vaovao_commentaire_historique
    for each row execute function public.vaovao_verifier_evenement_commentaire();
create constraint trigger vaovao_commentaire_evenement
    after insert or update on public.vaovao_commentaire deferrable initially deferred
    for each row execute function public.vaovao_exiger_evenement_commentaire();

create trigger vaovao_mise_en_avant_verification before insert or update on public.vaovao_mise_en_avant
    for each row execute function public.vaovao_verifier_mise_en_avant();
create trigger vaovao_mise_en_avant_evenement_verification before insert on public.vaovao_mise_en_avant_historique
    for each row execute function public.vaovao_verifier_evenement_mise_en_avant();
create constraint trigger vaovao_mise_en_avant_evenement
    after insert or update on public.vaovao_mise_en_avant deferrable initially deferred
    for each row execute function public.vaovao_exiger_evenement_mise_en_avant();
create trigger vaovao_article_cloture_mise_en_avant
    after update of statut, date_suppression on public.vaovao_article
    for each row
    when ((OLD.statut <> 'ARCHIVE' and NEW.statut = 'ARCHIVE')
        or (OLD.date_suppression is null and NEW.date_suppression is not null))
    execute function public.vaovao_clore_mise_en_avant_article();

create trigger vaovao_notification_verification before insert or update on public.vaovao_notification
    for each row execute function public.vaovao_verifier_notification();

-- SQL 28 supplies the shared invoker guard. Journals are append-only.
create trigger vaovao_commentaire_protection
    before delete on public.vaovao_commentaire
    for each row execute function public.vaovao_interdire_mutation();
create trigger vaovao_commentaire_vidage before truncate on public.vaovao_commentaire
    for each statement execute function public.vaovao_interdire_mutation();
create trigger vaovao_commentaire_historique_protection
    before update or delete on public.vaovao_commentaire_historique
    for each row execute function public.vaovao_interdire_mutation();
create trigger vaovao_commentaire_historique_vidage before truncate on public.vaovao_commentaire_historique
    for each statement execute function public.vaovao_interdire_mutation();
create trigger vaovao_mise_en_avant_protection
    before delete on public.vaovao_mise_en_avant
    for each row execute function public.vaovao_interdire_mutation();
create trigger vaovao_mise_en_avant_vidage before truncate on public.vaovao_mise_en_avant
    for each statement execute function public.vaovao_interdire_mutation();
create trigger vaovao_mise_en_avant_historique_protection
    before update or delete on public.vaovao_mise_en_avant_historique
    for each row execute function public.vaovao_interdire_mutation();
create trigger vaovao_mise_en_avant_historique_vidage before truncate on public.vaovao_mise_en_avant_historique
    for each statement execute function public.vaovao_interdire_mutation();
create trigger vaovao_notification_protection
    before delete on public.vaovao_notification
    for each row execute function public.vaovao_interdire_mutation();
create trigger vaovao_notification_vidage before truncate on public.vaovao_notification
    for each statement execute function public.vaovao_interdire_mutation();

alter table public.vaovao_commentaire enable row level security;
alter table public.vaovao_commentaire_historique enable row level security;
alter table public.vaovao_mise_en_avant enable row level security;
alter table public.vaovao_mise_en_avant_historique enable row level security;
alter table public.vaovao_notification enable row level security;
revoke all on public.vaovao_commentaire, public.vaovao_commentaire_historique,
    public.vaovao_mise_en_avant, public.vaovao_mise_en_avant_historique, public.vaovao_notification
    from public, anon, authenticated;
revoke all on function public.vaovao_verifier_commentaire(), public.vaovao_verifier_evenement_commentaire(),
    public.vaovao_exiger_evenement_commentaire(), public.vaovao_verifier_mise_en_avant(),
    public.vaovao_verifier_evenement_mise_en_avant(), public.vaovao_exiger_evenement_mise_en_avant(),
    public.vaovao_clore_mise_en_avant_article(), public.vaovao_verifier_notification()
    from public, anon, authenticated;

commit;
