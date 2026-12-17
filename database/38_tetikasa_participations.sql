-- TET-004-IMP A+B. PREPARED ONLY, never executed by the application.
-- Prerequisites: SQL19-21, SQL31, SQL36, SQL37. SEC-DB-001 unchanged.
begin;
alter table public.tetikasa add column perimetre_financier text
  check(perimetre_financier in ('EGLISE','ZA'));
-- NULL is intentional: ADMIN/PASTEUR must assign existing projects explicitly.

create table public.tetikasa_habilitation (
 id uuid primary key default gen_random_uuid(),
 id_compte uuid not null references public.compte_membre on delete restrict,
 fonction text not null default 'TRESORIER' check(fonction='TRESORIER'),
 perimetre text not null check(perimetre in ('EGLISE','ZA')),
 etat text not null default 'ACTIF' check(etat in ('ACTIF','REVOQUE')),
 date_attribution timestamptz not null default clock_timestamp(),
 id_attribution uuid not null references public.compte_membre on delete restrict,
 date_revocation timestamptz, id_revocation uuid references public.compte_membre on delete restrict,
 motif_revocation text, revision integer not null default 1 check(revision>0),
 check((etat='ACTIF' and date_revocation is null and id_revocation is null and motif_revocation is null)
    or (etat='REVOQUE' and date_revocation is not null and id_revocation is not null and btrim(motif_revocation)<>''))
);
create unique index tetikasa_habilitation_active_unique on public.tetikasa_habilitation(id_compte,perimetre) where etat='ACTIF';

-- Authorized receiving coordinates are entered manually by the owner, never invented.
create table public.tetikasa_compte_reception (
 id uuid primary key default gen_random_uuid(), libelle text not null,
 perimetre text not null check(perimetre in ('EGLISE','ZA')),
 identifiant_prive text not null unique, actif boolean not null default true
);

create table public.tetikasa_participation (
 id uuid primary key default gen_random_uuid(),
 reference text generated always as ('PAR-'||upper(replace(id::text,'-',''))) stored unique,
 id_projet uuid references public.tetikasa on delete restrict,
 id_compte_auteur uuid not null references public.compte_membre on delete restrict,
 id_contributeur uuid references public.personne on delete restrict,
 donateur_externe text, intermediaire text,
 nature text not null check(nature in ('LELA_VOLA','FITAOVANA_ZAVATRA','ASA_FAHAIZA_MANAO','FITATERANA','HAFA')),
 devise varchar(3) not null check(devise ~ '^[A-Z]{3}$'),
 designation text, description text,
 montant_declare numeric(18,2), quantite_declaree numeric(12,3), unite text,
 mode text check(mode in ('MVOLA','ESPECES')),
 reference_externe_declaree text, date_declaree date not null,
 id_compte_reception uuid references public.tetikasa_compte_reception on delete restrict,
 id_ressource uuid references public.tetikasa_ressource on delete restrict,
 id_ligne_budget uuid references public.tetikasa_ligne_budget on delete restrict,
 id_tonona uuid references public.tonona on delete restrict,
 statut text not null default 'DECLAREE' check(statut in ('DECLAREE','ANNULEE')),
 revision integer not null default 1 check(revision>0), date_creation timestamptz not null default clock_timestamp(),
 check(num_nonnulls(id_contributeur,donateur_externe)=1),
 check(donateur_externe is null or btrim(donateur_externe)<>''),
 check(id_ressource is null or id_ligne_budget is null),
 check(id_projet is not null or (nature='LELA_VOLA' and id_tonona is null and id_ressource is null and id_ligne_budget is null)),
 check((nature='LELA_VOLA' and montant_declare>0 and montant_declare is not null and mode is not null and quantite_declaree is null and unite is null)
    or (nature<>'LELA_VOLA' and montant_declare is null and mode is null and id_compte_reception is null)),
 check(quantite_declaree is null or quantite_declaree>0),
 check((quantite_declaree is null and unite is null) or (quantite_declaree is not null and btrim(unite)<>''))
);
create index tetikasa_participation_personnelle on public.tetikasa_participation(id_contributeur,date_creation desc);
create index tetikasa_participation_projet on public.tetikasa_participation(id_projet);
create index tetikasa_participation_tonona on public.tetikasa_participation(id_tonona);

create table public.tetikasa_participation_reception (
 id uuid primary key default gen_random_uuid(),
 reference text generated always as ('REC-'||upper(replace(id::text,'-',''))) stored unique,
 id_participation uuid not null references public.tetikasa_participation on delete restrict,
 id_corrigee uuid references public.tetikasa_participation_reception on delete restrict,
 motif_correction text,
 annulation_rectificative boolean not null default false,
 montant numeric(18,2), quantite numeric(12,3), unite text,
 prix_unitaire numeric(18,2), valeur_non_monetaire numeric(30,5),
 source_valeur text check(source_valeur in ('BUDGET','MARCHE','INCONNUE')),
 justification_valeur text, date_valeur date,
 mode text check(mode in ('MVOLA','ESPECES')),
 id_compte_reception uuid references public.tetikasa_compte_reception on delete restrict,
 reference_externe text, date_reception date not null,
 id_confirmateur uuid not null references public.personne on delete restrict,
 id_compte_confirmateur uuid not null references public.compte_membre on delete restrict,
 date_confirmation timestamptz not null default clock_timestamp(),
 statut text not null default 'A_VALIDER' check(statut in ('A_VALIDER','A_CORRIGER','REFUSEE','VALIDEE')),
 motif_decision text, id_validateur uuid references public.personne on delete restrict,
 id_compte_validateur uuid references public.compte_membre on delete restrict,
 date_validation timestamptz,
 revision integer not null default 1 check(revision>0),
 reference_recu text unique, recu_snapshot jsonb,
 check(id_confirmateur is distinct from id_validateur),
 check(montant is null or montant>0 or (id_corrigee is not null and montant=0)), check(quantite is null or quantite>0 or (id_corrigee is not null and quantite=0)),
 check(not annulation_rectificative or (id_corrigee is not null and (montant=0 or (montant is null and coalesce(quantite,0)=0)))),
 check((montant is distinct from 0 and quantite is distinct from 0) or annulation_rectificative),
 check(prix_unitaire is null or prix_unitaire>=0),
 check((montant is not null and quantite is null and unite is null and prix_unitaire is null and valeur_non_monetaire is null and mode is not null and btrim(reference_externe)<>'')
    or (montant is null and mode is null and id_compte_reception is null and reference_externe is null)),
 check((quantite is null and unite is null) or (quantite is not null and btrim(unite)<>'')),
 check((source_valeur='INCONNUE' and prix_unitaire is null and valeur_non_monetaire is null)
    or (source_valeur in ('BUDGET','MARCHE') and quantite is not null and prix_unitaire is not null and valeur_non_monetaire=quantite*prix_unitaire)
    or (source_valeur is null and montant is not null)),
 check(statut<>'VALIDEE' or (id_validateur is not null and id_compte_validateur is not null and date_validation is not null and reference_recu is not null and recu_snapshot is not null)),
 check(statut not in ('REFUSEE','A_CORRIGER') or btrim(motif_decision)<>''),
 check(id_corrigee is null or (id_corrigee<>id and btrim(motif_correction)<>''))
);
create unique index tetikasa_mv_reference_unique on public.tetikasa_participation_reception(id_compte_reception,upper(regexp_replace(reference_externe,'[[:space:]]','','g'))) where mode='MVOLA' and id_corrigee is null;
create unique index tetikasa_especes_reference_unique on public.tetikasa_participation_reception(upper(regexp_replace(reference_externe,'[[:space:]]','','g'))) where mode='ESPECES' and id_corrigee is null;
create unique index tetikasa_correction_unique on public.tetikasa_participation_reception(id_corrigee) where id_corrigee is not null;
create index tetikasa_reception_dossier on public.tetikasa_participation_reception(id_participation);
alter table public.tetikasa_participation_reception
 add constraint tetikasa_reception_finite check(montant is distinct from 'NaN'::numeric and quantite is distinct from 'NaN'::numeric and prix_unitaire is distinct from 'NaN'::numeric and valeur_non_monetaire is distinct from 'NaN'::numeric),
 add constraint tetikasa_reception_source_required check((montant is not null and source_valeur is null) or (montant is null and source_valeur is not null)),
 add constraint tetikasa_reception_reference_required check(montant is null or (reference_externe is not null and btrim(reference_externe)<>'')),
 add constraint tetikasa_reception_market_proof check(source_valeur<>'MARCHE' or (justification_valeur is not null and btrim(justification_valeur)<>''));
alter table public.tetikasa_participation add constraint tetikasa_declaration_finite check(montant_declare is distinct from 'NaN'::numeric and quantite_declaree is distinct from 'NaN'::numeric);
alter table public.tetikasa_habilitation add constraint tetikasa_revocation_motif_required check(etat<>'REVOQUE' or motif_revocation is not null);

create table public.tetikasa_participation_affectation (
 id uuid primary key default gen_random_uuid(),
 id_reception uuid not null unique references public.tetikasa_participation_reception on delete restrict,
 id_projet uuid not null references public.tetikasa on delete restrict,
 id_ressource uuid references public.tetikasa_ressource on delete restrict,
 id_ligne_budget uuid references public.tetikasa_ligne_budget on delete restrict,
 montant numeric(18,2), quantite numeric(12,3), unite text, valeur_non_monetaire numeric(30,5),
 id_acteur uuid not null references public.compte_membre on delete restrict,
 date_affectation timestamptz not null default clock_timestamp(),
 check(id_ressource is null or id_ligne_budget is null)
);

create table public.tetikasa_participation_historique (
 id uuid primary key default gen_random_uuid(),
 id_participation uuid references public.tetikasa_participation on delete restrict,
 id_reception uuid references public.tetikasa_participation_reception on delete restrict,
 id_habilitation uuid references public.tetikasa_habilitation on delete restrict,
 id_projet uuid references public.tetikasa on delete restrict,
 action text not null, id_acteur uuid not null references public.compte_membre on delete restrict,
 date_action timestamptz not null default clock_timestamp(),
 donnees_avant jsonb, donnees_apres jsonb, revision integer,
 check(num_nonnulls(id_participation,id_habilitation,id_projet)=1)
);
create table public.tetikasa_participation_commande (
 id_compte uuid not null references public.compte_membre on delete restrict,
 cle uuid not null, action text not null, empreinte text not null,
 reponse jsonb, date_creation timestamptz not null default clock_timestamp(),
 primary key(id_compte,cle)
);
create table public.tetikasa_participation_piece (
 id uuid primary key default gen_random_uuid(),
 id_participation uuid not null references public.tetikasa_participation on delete restrict,
 id_auteur uuid not null references public.compte_membre on delete restrict,
 nom text not null, mime text not null check(mime in ('image/jpeg','image/png','application/pdf')),
 taille integer not null check(taille between 1 and 10485760), empreinte text not null,
 chemin text not null unique, etat text not null default 'PREPARATION' check(etat in ('PREPARATION','DISPONIBLE','ECHEC')),
 date_creation timestamptz not null default clock_timestamp()
);
create table public.tetikasa_reception_piece (
 id_reception uuid not null references public.tetikasa_participation_reception on delete restrict,
 id_piece uuid not null references public.tetikasa_participation_piece on delete restrict,
 primary key(id_reception,id_piece)
);
create table public.tetikasa_participation_notification (
 id uuid primary key default gen_random_uuid(),
 id_evenement uuid not null references public.tetikasa_participation_historique on delete restrict,
 id_compte uuid not null references public.compte_membre on delete restrict,
 date_lecture timestamptz, unique(id_evenement,id_compte)
);
create index tetikasa_participation_notification_compte on public.tetikasa_participation_notification(id_compte);
create index tetikasa_participation_evenements_dossier on public.tetikasa_participation_historique(id_participation,date_action);
create index tetikasa_participation_pieces_dossier on public.tetikasa_participation_piece(id_participation);

-- E: derived realization, never a second received contribution.
alter table public.tonona add column realise_montant numeric not null default 0,
 add column realise_quantite numeric default 0,
 add column reliquat_annule boolean not null default false,
 add column engagement_verrouille boolean not null default false,
 add column completion_explicitement_confirmee boolean not null default false;
alter table public.tonona drop constraint tonona_statut_check;
alter table public.tonona add constraint tonona_statut_check check(statut in ('EN_ATTENTE','PARTIELLEMENT_REALISE','REALISE','ANNULE'));
-- Replace the original cancellation CHECK without relying on its generated name.
do $$ declare n text; begin
 for n in select conname from pg_constraint where conrelid='public.tonona'::regclass and contype='c'
 and pg_get_constraintdef(oid) like '%motif_annulation%' loop
 execute format('alter table public.tonona drop constraint %I',n);
 end loop;
end $$;
alter table public.tonona add constraint tonona_annulation_motif check(
 (statut<>'ANNULE' and not reliquat_annule and motif_annulation is null)
 or ((statut='ANNULE' or reliquat_annule) and motif_annulation is not null and btrim(motif_annulation)<>''));
alter table public.tonona add constraint tonona_realise_positif check(realise_montant>=0 and realise_quantite>=0);
alter table public.tonona_historique drop constraint tonona_historique_action_check;
alter table public.tonona_historique add constraint tonona_historique_action_check check(action in ('CREATION','MODIFICATION','ANNULATION','REALISATION'));

create or replace function public.tonona_integrite() returns trigger language plpgsql
set search_path=public,pg_temp as $$ begin
 if not exists(select 1 from public.compte_membre where id=new.id_compte and id_personne=new.id_personne) then raise exception 'TONONA_OWNER_INVALID'; end if;
 if new.id_ressource is not null and not exists(select 1 from public.tetikasa_ressource where id=new.id_ressource and id_tetikasa=new.id_tetikasa) then raise exception 'TONONA_NEED_INVALID'; end if;
 if new.id_ligne_budget is not null and not exists(select 1 from public.tetikasa_ligne_budget where id=new.id_ligne_budget and id_tetikasa=new.id_tetikasa) then raise exception 'TONONA_NEED_INVALID'; end if;
 if tg_op='UPDATE' then
  if (new.id,new.id_tetikasa,new.id_compte,new.id_personne,new.date_creation,new.cle_idempotence,new.empreinte_contenu) is distinct from
     (old.id,old.id_tetikasa,old.id_compte,old.id_personne,old.date_creation,old.cle_idempotence,old.empreinte_contenu) or new.revision<>old.revision+1 then raise exception 'TONONA_IMMUTABLE'; end if;
  if (old.engagement_verrouille or old.realise_montant>0 or old.realise_quantite>0 or old.statut<>'EN_ATTENTE') and
     (new.nature,new.montant,new.designation,new.quantite,new.unite,new.description,new.date_prevue,new.id_ressource,new.id_ligne_budget) is distinct from
     (old.nature,old.montant,old.designation,old.quantite,old.unite,old.description,old.date_prevue,old.id_ressource,old.id_ligne_budget) then raise exception 'TONONA_ENGAGEMENT_FROZEN'; end if;
 end if;
 return new;
end $$;

create function public.tetikasa_participation_integrite() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare p public.tetikasa_participation; t public.tonona; parent public.tetikasa_participation_reception;
begin
 if tg_table_name='tetikasa_participation' then
  p:=new;
  if tg_op='UPDATE' and exists(select 1 from public.tetikasa_participation_reception where id_participation=old.id) and
   (new.id_projet,new.id_contributeur,new.donateur_externe,new.nature,new.devise,new.id_tonona,new.id_ressource,new.id_ligne_budget) is distinct from
   (old.id_projet,old.id_contributeur,old.donateur_externe,old.nature,old.devise,old.id_tonona,old.id_ressource,old.id_ligne_budget) then raise exception 'PART_DECLARATION_FROZEN'; end if;
  if p.id_ressource is not null and not exists(select 1 from public.tetikasa_ressource where id=p.id_ressource and id_tetikasa=p.id_projet) then raise exception 'PART_NEED_INVALID'; end if;
  if p.id_ligne_budget is not null and not exists(select 1 from public.tetikasa_ligne_budget where id=p.id_ligne_budget and id_tetikasa=p.id_projet) then raise exception 'PART_NEED_INVALID'; end if;
  if p.id_tonona is not null then
   select * into t from public.tonona where id=p.id_tonona;
   if not found or t.id_tetikasa<>p.id_projet or t.id_personne is distinct from p.id_contributeur or t.nature<>p.nature or
    (t.unite is not null and t.unite is distinct from p.unite) or (t.id_ressource is not null and t.id_ressource is distinct from p.id_ressource) or (t.id_ligne_budget is not null and t.id_ligne_budget is distinct from p.id_ligne_budget) then raise exception 'PART_TONONA_INVALID'; end if;
  end if;
 elsif tg_table_name='tetikasa_participation_reception' then
  if tg_op='UPDATE' and old.statut='VALIDEE' then raise exception 'PART_RECEIPT_FROZEN'; end if;
  select * into p from public.tetikasa_participation where id=new.id_participation;
  if not exists(select 1 from public.compte_membre where id=new.id_compte_confirmateur and id_personne=new.id_confirmateur) or
    (new.id_validateur is not null and not exists(select 1 from public.compte_membre where id=new.id_compte_validateur and id_personne=new.id_validateur)) then raise exception 'PART_ACTOR_INVALID'; end if;
  if (p.nature='LELA_VOLA') is distinct from (new.montant is not null) then raise exception 'PART_NATURE_INVALID'; end if;
  if new.id_corrigee is not null then
   select * into parent from public.tetikasa_participation_reception where id=new.id_corrigee;
   if not found or parent.statut<>'VALIDEE' or parent.id_participation<>new.id_participation or
    (new.mode,new.id_compte_reception,new.reference_externe) is distinct from (parent.mode,parent.id_compte_reception,parent.reference_externe) then raise exception 'PART_CORRECTION_INVALID'; end if;
  end if;
  if new.mode='MVOLA' and (new.id_compte_reception is null or not exists(select 1 from public.tetikasa_compte_reception c join public.tetikasa t on t.id=p.id_projet where c.id=new.id_compte_reception and c.actif and c.perimetre=t.perimetre_financier)) then raise exception 'PART_DESTINATION_INVALID'; end if;
 elsif tg_table_name='tetikasa_participation_affectation' then
  select * into parent from public.tetikasa_participation_reception where id=new.id_reception;
  select * into p from public.tetikasa_participation where id=parent.id_participation;
  if parent.statut<>'VALIDEE' or p.id_projet<>new.id_projet or (p.id_ressource,p.id_ligne_budget) is distinct from (new.id_ressource,new.id_ligne_budget) or
   (parent.montant,parent.quantite,parent.unite,parent.valeur_non_monetaire) is distinct from (new.montant,new.quantite,new.unite,new.valeur_non_monetaire) then raise exception 'PART_ASSIGNMENT_INVALID'; end if;
 end if;
 return new;
end $$;
create trigger tetikasa_participation_integrite before insert or update on public.tetikasa_participation for each row execute function public.tetikasa_participation_integrite();
create trigger tetikasa_reception_integrite before insert or update on public.tetikasa_participation_reception for each row execute function public.tetikasa_participation_integrite();
create trigger tetikasa_affectation_integrite before insert or update on public.tetikasa_participation_affectation for each row execute function public.tetikasa_participation_integrite();

-- New objects API-only; no change to old role grants/connection or existing RLS.
do $$ declare n text; r text; begin
 foreach n in array array['tetikasa_habilitation','tetikasa_compte_reception','tetikasa_participation','tetikasa_participation_reception','tetikasa_participation_affectation','tetikasa_participation_historique','tetikasa_participation_commande','tetikasa_participation_piece','tetikasa_reception_piece','tetikasa_participation_notification'] loop
 execute format('alter table public.%I enable row level security',n);
 execute format('revoke all on public.%I from public',n);
 foreach r in array array['anon','authenticated'] loop
 if exists(select 1 from pg_roles where rolname=r) then execute format('revoke all on public.%I from %I',n,r); end if;
 end loop; end loop;
end $$;
revoke all on function public.tetikasa_participation_integrite() from public;
revoke all on function public.tetikasa_participation_integrite() from anon,authenticated;
-- Original documents: private bucket, no browser policy or public URL.
do $$ begin
 if exists(select 1 from storage.buckets where id='tetikasa-participations-prive' and public) then raise exception 'TETIKASA_BUCKET_MUST_BE_PRIVATE'; end if;
end $$;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('tetikasa-participations-prive','tetikasa-participations-prive',false,10485760,array['image/jpeg','image/png','application/pdf']) on conflict(id) do nothing;
-- Restrictive fence for this bucket only, including against pre-existing broad
-- permissive storage policies. Other buckets retain exactly their old checks.
create policy tetikasa_pieces_privees on storage.objects as restrictive for all
 to anon,authenticated using(bucket_id<>'tetikasa-participations-prive')
 with check(bucket_id<>'tetikasa-participations-prive');
commit;
